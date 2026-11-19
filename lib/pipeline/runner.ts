import { prisma } from "@/lib/db";
import { getConfig } from "@/lib/env";
import { scoreNiche } from "@/lib/ai/scorer";
import { alertsConfigured, notifyNiche } from "@/lib/alerts/notify";
import { rememberPid, releaseLock } from "@/lib/pipeline/control";
import { selectKeywords } from "@/lib/scrapers/keywords";
import { summarizeVideos, type ScrapedVideo } from "@/lib/scrapers/rumble-parse";
import { scanRumbleKeywords } from "@/lib/scrapers/rumble";
import { ingestTrends } from "@/lib/scrapers/trends";
import { latestPatternNotes, scanHomepage } from "@/lib/scrapers/homepage";
import { enqueueRender, processNextJob } from "@/lib/media/assembler";
import { channelForKeyword } from "@/lib/portfolio/channels";
import { fallbackSupply } from "@/lib/scrapers/session-fetch";
import { sleep } from "@/lib/utils";

async function writeLog(runId: string, level: "info" | "warn" | "error", message: string) {
  const line = message.length > 2_000 ? `${message.slice(0, 1_999)}…` : message;
  console.log(`[${level}] ${line}`);
  await prisma.runLog.create({ data: { runId, level, message: line } });
}

export async function executeRun(runId: string): Promise<void> {
  const config = getConfig();
  await rememberPid(runId, process.pid);
  await prisma.pipelineRun.update({
    where: { id: runId },
    data: { status: "running", startedAt: new Date(), error: null },
  });
    await writeLog(runId, "info", `Pipeline started for ${config.trendGeo}. Trigger is recorded on the run.`);
    try {
      const homepage = await scanHomepage((level, message) => writeLog(runId, level, message));
      await writeLog(runId, homepage.blocked ? "warn" : "info", `Homepage patterns stored: ${homepage.stored}.`);
    } catch (error) {
      await writeLog(runId, "warn", `Homepage scan skipped: ${error instanceof Error ? error.message : "unknown error"}.`);
    }
    const patternNotes = await latestPatternNotes();

  try {
    const drafts = await ingestTrends({
      geo: config.trendGeo,
      log: (level, message) => writeLog(runId, level, message),
    });
    const stored = drafts.slice(0, 80);
    if (stored.length > 0) {
      await prisma.trend.createMany({
        data: stored.map((trend) => ({
          runId,
          keyword: trend.keyword,
          source: trend.source,
          category: trend.category,
          traffic: trend.traffic,
          velocity: trend.velocity,
          mentions: trend.mentions,
          geo: config.trendGeo,
          publishedAt: trend.publishedAt,
        })),
      });
    }
    await prisma.pipelineRun.update({
      where: { id: runId },
      data: { trendCount: stored.length },
    });

    const selected = selectKeywords(drafts, config.minVelocity, config.rumbleMaxKeywords);
    if (selected.length === 0) {
      await writeLog(runId, "warn", "No keywords survived ingestion. Nothing was sent to Rumble.");
      await prisma.pipelineRun.update({
        where: { id: runId },
        data: { status: "completed", finishedAt: new Date() },
      });
      return;
    }
    const relaxed = selected.some((trend) => trend.velocity < config.minVelocity);
    await writeLog(
      runId,
      "info",
      relaxed
        ? `Fewer than 3 keywords cleared velocity ${config.minVelocity}. Scanning the top ${selected.length} anyway.`
        : `Scanning ${selected.length} keywords on Rumble (concurrency ${config.rumbleConcurrency}).`,
    );

    const scan = await scanRumbleKeywords(
      selected.map((trend) => trend.keyword),
      (level, message) => writeLog(runId, level, message),
    );

    let videoCount = 0;
    let nicheCount = 0;
    let alertCount = 0;
    let skippedAlerts = 0;
    const canAlert = alertsConfigured();
    const supplyMode = new Map<string, string>();

    for (const trend of selected) {
      if (!scan.videos.has(trend.keyword)) {
        const fallback = await fallbackSupply(trend.keyword);
        scan.videos.set(trend.keyword, fallback.videos);
        supplyMode.set(trend.keyword, fallback.mode);
        await writeLog(
          runId,
          "warn",
          fallback.mode === "session-fetch"
            ? `"${trend.keyword}" used the saved Rumble session because the browser was blocked.`
            : `"${trend.keyword}" has no Rumble supply. The score uses trend velocity only.`,
        );
      } else {
        supplyMode.set(trend.keyword, "live");
      }
      const videos = scan.videos.get(trend.keyword) ?? [];
      const metrics = summarizeVideos(videos);
      await writeLog(runId, "info", `Scoring "${trend.keyword}" (${videos.length} videos, saturation ${metrics.saturation24h}).`);
      const scored = await scoreNiche({
        keyword: trend.keyword,
        categoryHint: trend.category,
        velocity: trend.velocity,
        saturation24h: metrics.saturation24h,
        avgViews: metrics.avgViews,
        medianViews: metrics.medianViews,
        avgOutlierRatio: metrics.avgOutlierRatio,
        maxOutlierRatio: metrics.maxOutlierRatio,
        smallChannelWins: metrics.smallChannelWins,
        sampleTitles: videos.map((video) => video.title),
        patternNotes,
      });
      const niche = await prisma.niche.create({
        data: {
          runId,
          keyword: trend.keyword,
          category: scored.category,
          velocity: trend.velocity,
          saturation24h: metrics.saturation24h,
          avgViews: metrics.avgViews,
          medianViews: metrics.medianViews,
          avgOutlierRatio: metrics.avgOutlierRatio,
          maxOutlierRatio: metrics.maxOutlierRatio,
          smallChannelWins: metrics.smallChannelWins,
          cpmTier: scored.cpmTier,
          cpmMultiplier: scored.cpmMultiplier,
          opportunityScore: scored.opportunityScore,
          scoreBreakdown: JSON.stringify(scored.scoreBreakdown),
          titles: JSON.stringify(scored.titles),
          thumbnailBrief: scored.thumbnailBrief,
          variants: JSON.stringify(scored.variants),
          supplyMode: supplyMode.get(trend.keyword) ?? "live",
          reasoning: supplyNote(supplyMode.get(trend.keyword) ?? "live") + scored.reasoning,
          videos: { create: videos.map((video) => toVideoRow(video)) },
        },
      });
      nicheCount += 1;
      videoCount += videos.length;
      await writeLog(runId, "info", `"${trend.keyword}" scored ${scored.opportunityScore} (${scored.cpmTier} ${scored.cpmMultiplier.toFixed(1)}x).`);

      if (scored.opportunityScore >= config.renderScoreThreshold) {
        const channel = await channelForKeyword(trend.keyword);
        if (channel) {
          const renderId = await enqueueRender({ channelId: channel.id, keyword: trend.keyword });
          await writeLog(runId, "info", `Queued render ${renderId} for "${trend.keyword}" on ${channel.name}.`);
        } else {
          await writeLog(runId, "info", `Score is high enough to render, but no channel exists yet. Create one on Start here.`);
        }
      }

      if (scored.opportunityScore >= config.alertScoreThreshold) {
        if (!canAlert) {
          skippedAlerts += 1;
        } else {
          const sent = await notifyNiche(
            {
              keyword: trend.keyword,
              category: scored.category,
              cpmTier: scored.cpmTier,
              cpmMultiplier: scored.cpmMultiplier,
              opportunityScore: scored.opportunityScore,
              velocity: trend.velocity,
              saturation24h: metrics.saturation24h,
              maxOutlierRatio: metrics.maxOutlierRatio,
              reasoning: scored.reasoning,
              titles: scored.titles,
              thumbnailBrief: scored.thumbnailBrief,
            },
            (level, message) => writeLog(runId, level, message),
          );
          if (sent) {
            alertCount += 1;
            await prisma.niche.update({ where: { id: niche.id }, data: { alertSent: true } });
          }
          await sleep(400);
        }
      }
    }

    const rendered = await processNextJob();
    if (rendered) await writeLog(runId, "info", `Lead render ${rendered} finished.`);

    if (skippedAlerts > 0) {
      await writeLog(
        runId,
        "info",
        `${skippedAlerts} niche${skippedAlerts === 1 ? "" : "s"} cleared ${config.alertScoreThreshold}, but no Discord webhook or Telegram chat is configured.`,
      );
    }

    await prisma.pipelineRun.update({
      where: { id: runId },
      data: {
        status: scan.blocked ? "blocked" : "completed",
        finishedAt: new Date(),
        nicheCount,
        videoCount,
        alertCount,
        error: scan.blocked,
      },
    });
    await writeLog(
      runId,
      scan.blocked ? "warn" : "info",
      scan.blocked
        ? `Pipeline stopped cleanly: ${scan.blocked} Saved ${nicheCount} niches from the keywords scanned before the block.`
        : `Pipeline completed. ${nicheCount} niches, ${videoCount} videos, ${alertCount} alerts.`,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown pipeline error";
    await writeLog(runId, "error", message).catch(() => undefined);
    await prisma.pipelineRun.update({
      where: { id: runId },
      data: { status: "failed", finishedAt: new Date(), error: message },
    }).catch(() => undefined);
  } finally {
    await releaseLock(runId);
  }
}

function supplyNote(mode: string): string {
  if (mode === "trend-only") return "Supply label: trend only. Rumble did not return videos, so outlier and saturation are empty. ";
  if (mode === "session-fetch") return "Supply label: saved session. These videos were read with your Rumble login cookies, not a fresh browser. ";
  return "";
}

function toVideoRow(video: ScrapedVideo) {
  return {
    title: video.title,
    url: video.url,
    thumbnail: video.thumbnail,
    views: video.views,
    viewsText: video.viewsText,
    uploadText: video.uploadText,
    uploadedAt: video.uploadedAt,
    channelName: video.channelName,
    channelUrl: video.channelUrl,
    subscribers: video.subscribers,
    outlierRatio: video.outlierRatio,
    isLast24h: video.isLast24h,
    position: video.position,
  };
}
