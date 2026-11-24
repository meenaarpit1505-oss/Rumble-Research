import { createAndDispatchAlert } from "@/lib/alerts/notify";
import {
  analyzeChannelVideos,
  computeUploadCadence,
  detectCompetitorAlerts,
} from "@/lib/analytics/channel-stats";
import { prisma } from "@/lib/db";
import { getConfig } from "@/lib/env";
import { buildKeywordAnalysis, type KeywordAnalysis } from "@/lib/keywords/explorer";
import { classifyKeyword } from "@/lib/scoring/classifier";
import { ScraperBlockError } from "@/lib/scrapers/block";
import type { Page } from "playwright";
import {
  normalizeRumbleChannelUrl,
  pagedRumbleChannelUrl,
  parseRumbleChannelPage,
  parseRumbleSearchMeta,
  parseRumbleStudioMetrics,
  parseRumbleVideoPage,
  rumbleChannelListingUrls,
  type ParsedChannelPage,
  type ParsedVideoPage,
} from "@/lib/scrapers/channel-parse";
import { normalizeKeyword } from "@/lib/scrapers/keywords";
import {
  launchScraperBrowser,
  lookupAudience,
  openScraperPage,
  readScraperHtml,
} from "@/lib/scrapers/rumble";
import { applySubscribers, parseRumbleSearchHtml, type ScrapedVideo } from "@/lib/scrapers/rumble-parse";
import { fallbackSupply, storageStatePath } from "@/lib/scrapers/session-fetch";
import { recordViewSnapshots } from "@/lib/timing/snapshots";

export async function scanSingleKeywordOnWorker(
  rawKeyword: string,
  options?: { velocity?: number; categoryHint?: string },
): Promise<{
  snapshotId: string;
  analysis: KeywordAnalysis;
  blocked: string | null;
}> {
  const keyword = normalizeKeyword(rawKeyword) || rawKeyword.trim().toLowerCase();
  const config = getConfig();
  const browser = await launchScraperBrowser();
  const state = { requests: 0 };
  let videos: ScrapedVideo[] = [];
  let rawResultCount = 0;
  let supplyMode = "live";
  let blocked: string | null = null;

  try {
    const { context, page } = await openScraperPage(browser, 0);
    try {
      const searchUrl = `https://rumble.com/search/video?q=${encodeURIComponent(keyword)}`;
      const { html } = await readScraperHtml(page, searchUrl, state);
      const parsed = parseRumbleSearchHtml(html, { limit: config.rumbleResults });
      const meta = parseRumbleSearchMeta(html, parsed.length);
      rawResultCount = meta.estimatedResultCount;

      const audienceMap = new Map<string, { subscribers: number | null; name: string | null }>();
      for (const video of parsed.slice(0, 10)) {
        if (!video.channelUrl || audienceMap.has(video.channelUrl)) continue;
        try {
          const aud = await lookupAudience(page, video.channelUrl, state);
          audienceMap.set(video.channelUrl, aud);
        } catch (err) {
          if (err instanceof ScraperBlockError) throw err;
          audienceMap.set(video.channelUrl, { subscribers: null, name: null });
        }
      }

      videos = parsed.map((video) => {
        if (!video.channelUrl) return video;
        const aud = audienceMap.get(video.channelUrl);
        return aud ? applySubscribers(video, aud.subscribers, aud.name) : video;
      });
    } finally {
      await context.close().catch(() => undefined);
    }
  } catch (error) {
    if (error instanceof ScraperBlockError) {
      blocked = error.message;
      const fallback = await fallbackSupply(keyword);
      videos = fallback.videos;
      supplyMode = fallback.videos.length > 0 ? fallback.mode : "blocked";
    } else {
      throw error;
    }
  } finally {
    await browser.close().catch(() => undefined);
  }

  if (videos.length === 0) {
    const existingNiche = await prisma.niche.findFirst({
      where: { keyword: { contains: keyword, mode: "insensitive" } },
      orderBy: { createdAt: "desc" },
      include: { videos: { orderBy: { position: "asc" } } },
    });
    if (existingNiche && existingNiche.videos.length > 0) {
      videos = existingNiche.videos.map((v) => ({
        title: v.title,
        url: v.url,
        thumbnail: v.thumbnail,
        views: v.views,
        viewsText: v.viewsText,
        uploadText: v.uploadText,
        uploadedAt: v.uploadedAt,
        channelName: v.channelName,
        channelUrl: v.channelUrl,
        subscribers: v.subscribers,
        outlierRatio: v.outlierRatio,
        isLast24h: v.isLast24h,
        position: v.position,
      }));
      supplyMode = blocked ? "cached-after-block" : "cached";
    }
  }

  const latestTrend = await prisma.trend.findFirst({
    where: { keyword: { contains: keyword, mode: "insensitive" } },
    orderBy: { fetchedAt: "desc" },
  });

  const analysis = buildKeywordAnalysis({
    keyword,
    videos,
    velocity: options?.velocity ?? latestTrend?.velocity,
    categoryHint: options?.categoryHint ?? latestTrend?.category,
    rawResultCount: rawResultCount || videos.length,
    supplyMode,
  });

  const snapshot = await prisma.keywordSnapshot.create({
    data: {
      keyword: analysis.keyword,
      category: analysis.category,
      cpmTier: analysis.cpmTier,
      cpmMultiplier: analysis.cpmMultiplier,
      resultCount: analysis.resultCount,
      competitionScore: analysis.competitionScore,
      competitionLevel: analysis.competitionLevel,
      velocity: analysis.velocity,
      saturation24h: analysis.saturation24h,
      avgViews: analysis.avgViews,
      medianViews: analysis.medianViews,
      avgOutlierRatio: analysis.avgOutlierRatio,
      maxOutlierRatio: analysis.maxOutlierRatio,
      smallChannelWins: analysis.smallChannelWins,
      opportunityScore: analysis.opportunityScore,
      scoreBreakdown: JSON.stringify(analysis.scoreBreakdown),
      relatedKeywords: JSON.stringify(analysis.relatedKeywords),
      topVideos: JSON.stringify(analysis.topVideos),
      recentVideos: JSON.stringify(analysis.recentVideos),
      supplyMode: analysis.supplyMode,
    },
  });
  if (supplyMode === "live" || supplyMode === "session-fetch") {
    await recordViewSnapshots(videos, { source: "keyword", niche: analysis.keyword });
  }

  return {
    snapshotId: snapshot.id,
    analysis,
    blocked,
  };
}

export async function scanVideoUrlOnWorker(url: string): Promise<{
  video: ParsedVideoPage;
  blocked: string | null;
}> {
  const browser = await launchScraperBrowser();
  const state = { requests: 0 };
  try {
    const { context, page } = await openScraperPage(browser, 0);
    try {
      const { html } = await readScraperHtml(page, url, state);
      const video = parseRumbleVideoPage(html, { url });
      return { video, blocked: null };
    } finally {
      await context.close().catch(() => undefined);
    }
  } catch (error) {
    if (error instanceof ScraperBlockError) {
      return {
        video: {
          url,
          title: "",
          description: "",
          channelName: null,
          channelUrl: null,
          subscribers: null,
          views: 0,
          uploadedAt: null,
          tags: [],
        },
        blocked: error.message,
      };
    }
    throw error;
  } finally {
    await browser.close().catch(() => undefined);
  }
}


const CHANNEL_SCAN_LIMIT = 50;
const CHANNEL_LIST_SELECTOR = "rum-card-video, li.video-listing-entry, article.video-item, .videostream";

async function collectChannelListing(
  page: Page,
  state: { requests: number },
  channelUrl: string,
  limit = CHANNEL_SCAN_LIMIT,
): Promise<{ parsed: ParsedChannelPage; blocked: string | null }> {
  const listings = rumbleChannelListingUrls(channelUrl);
  const canonicalUrl = listings?.all ?? channelUrl;
  const urls: string[] = [canonicalUrl];
  if (limit > 24 && listings) {
    urls.push(pagedRumbleChannelUrl(canonicalUrl, 2));
  }

  let blocked: string | null = null;
  let firstPage: ParsedChannelPage | undefined;
  const seen = new Set<string>();
  const videos: ScrapedVideo[] = [];

  const consume = async (url: string): Promise<ParsedChannelPage> => {
    const { html } = await readScraperHtml(page, url, state, {
      waitSelector: CHANNEL_LIST_SELECTOR,
      waitTimeoutMs: 8_000,
    });
    return parseRumbleChannelPage(html, { channelUrl: canonicalUrl, limit });
  };

  const takeVideos = (pageParsed: ParsedChannelPage) => {
    for (const video of pageParsed.videos) {
      if (seen.has(video.url) || videos.length >= limit) continue;
      seen.add(video.url);
      videos.push({ ...video, position: videos.length + 1 });
    }
  };

  for (const url of urls) {
    try {
      const pageParsed = await consume(url);
      firstPage ??= pageParsed;
      takeVideos(pageParsed);
      if (videos.length >= limit) break;
    } catch (error) {
      if (error instanceof ScraperBlockError) {
        blocked = error.message;
        break;
      }
      throw error;
    }
  }

  if (videos.length < Math.min(8, limit) && listings) {
    for (const url of [listings.videos, listings.livestreams]) {
      if (videos.length >= limit) break;
      try {
        const pageParsed = await consume(url);
        firstPage ??= pageParsed;
        takeVideos(pageParsed);
      } catch (error) {
        if (error instanceof ScraperBlockError) {
          blocked = blocked ?? error.message;
          continue;
        }
        throw error;
      }
    }
  }

  if (!firstPage) {
    throw blocked ? new ScraperBlockError(blocked) : new Error("Channel scan failed.");
  }

  if (videos.length > 0) blocked = null;

  const sumViews = videos.reduce((sum, item) => sum + item.views, 0);
  return {
    parsed: {
      ...firstPage,
      videos,
      videoCount: videos.length,
      totalViews: Math.max(sumViews, firstPage.totalViews),
    },
    blocked,
  };
}

export async function scanCompetitorChannelOnWorker(competitorId: string): Promise<{
  competitorId: string;
  videoCount: number;
  alertsCreated: number;
  blocked: string | null;
}> {
  const competitor = await prisma.competitorChannel.findUniqueOrThrow({
    where: { id: competitorId },
    include: { videos: true },
  });

  const browser = await launchScraperBrowser();
  const state = { requests: 0 };
  let blocked: string | null = null;
  let alertsCreated = 0;

  try {
    const { context, page } = await openScraperPage(browser, 0);
    try {
      const { parsed, blocked: scrapeBlocked } = await collectChannelListing(
        page,
        state,
        competitor.channelUrl,
      );
      if (scrapeBlocked && parsed.videos.length === 0) {
        throw new ScraperBlockError(scrapeBlocked);
      }

      const cadence = computeUploadCadence(parsed.videos);
      const analyzed = analyzeChannelVideos(parsed.videos);
      const existingMap = new Map(
        competitor.videos.map((v) => [v.url, { views: v.views, title: v.title }]),
      );

      const detectedAlerts = detectCompetitorAlerts({
        channelName: parsed.name || competitor.name,
        channelUrl: competitor.channelUrl,
        avgViews: analyzed.avgViews || competitor.avgViews || 1000,
        existingVideos: existingMap,
        incomingVideos: parsed.videos,
        spikeMultiplier: getConfig().competitorSpikeMultiplier,
      });

      const sampleText = `${parsed.name} ${parsed.description ?? ""} ${parsed.videos.map((v) => v.title).join(" ")}`;
      const category = classifyKeyword(sampleText).category;

      await prisma.competitorChannel.update({
        where: { id: competitor.id },
        data: {
          name: parsed.name || competitor.name,
          handle: parsed.handle || competitor.handle,
          avatarUrl: parsed.avatarUrl ?? competitor.avatarUrl,
          description: parsed.description ?? competitor.description,
          category,
          followers: parsed.followers || competitor.followers,
          totalViews: parsed.totalViews || competitor.totalViews,
          videoCount: parsed.videoCount || competitor.videoCount,
          avgViews: analyzed.avgViews,
          cadencePerWeek: cadence.cadencePerWeek,
          bestDay: cadence.bestDay,
          bestHour: cadence.bestHour,
          lastScannedAt: new Date(),
          lastError: null,
        },
      });

      await prisma.competitorSnapshot.create({
        data: {
          competitorId: competitor.id,
          followers: parsed.followers || competitor.followers,
          totalViews: parsed.totalViews || competitor.totalViews,
          videoCount: parsed.videoCount || competitor.videoCount,
          avgViews: analyzed.avgViews,
        },
      });

      for (const video of analyzed.videos) {
        const prev = existingMap.get(video.url);
        await prisma.competitorVideo.upsert({
          where: {
            competitorId_url: {
              competitorId: competitor.id,
              url: video.url,
            },
          },
          create: {
            competitorId: competitor.id,
            url: video.url,
            title: video.title,
            thumbnail: video.thumbnail,
            durationText: video.durationText,
            views: video.views,
            previousViews: video.views,
            viewsText: video.viewsText,
            uploadText: video.uploadText,
            uploadedAt: video.uploadedAt ? new Date(video.uploadedAt) : null,
            outlierScore: video.outlierScore,
          },
          update: {
            title: video.title,
            thumbnail: video.thumbnail,
            durationText: video.durationText,
            previousViews: prev ? prev.views : video.views,
            views: video.views,
            viewsText: video.viewsText,
            uploadText: video.uploadText,
            uploadedAt: video.uploadedAt ? new Date(video.uploadedAt) : undefined,
            outlierScore: video.outlierScore,
            lastSeenAt: new Date(),
          },
        });
      }

      await recordViewSnapshots(analyzed.videos, {
        source: "competitor",
        niche: category,
        channelName: parsed.name || competitor.name,
        channelUrl: competitor.channelUrl,
      });

      for (const alert of detectedAlerts) {
        await createAndDispatchAlert(alert);
        alertsCreated += 1;
      }

      return {
        competitorId: competitor.id,
        videoCount: parsed.videos.length,
        alertsCreated,
        blocked: null,
      };
    } finally {
      await context.close().catch(() => undefined);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Channel scan failed.";
    if (error instanceof ScraperBlockError) {
      blocked = error.message;
    }
    await prisma.competitorChannel.update({
      where: { id: competitor.id },
      data: { lastError: message, lastScannedAt: new Date() },
    });
    return {
      competitorId: competitor.id,
      videoCount: competitor.videoCount,
      alertsCreated: 0,
      blocked: blocked ?? message,
    };
  } finally {
    await browser.close().catch(() => undefined);
  }
}

export async function scanAllCompetitorsOnWorker(): Promise<{
  scanned: number;
  alertsCreated: number;
  blocked: string | null;
}> {
  const competitors = await prisma.competitorChannel.findMany({
    orderBy: { createdAt: "asc" },
  });
  let scanned = 0;
  let alertsCreated = 0;
  let blocked: string | null = null;

  for (const competitor of competitors) {
    const res = await scanCompetitorChannelOnWorker(competitor.id);
    scanned += 1;
    alertsCreated += res.alertsCreated;
    if (res.blocked) {
      blocked = res.blocked;
      break;
    }
  }

  return { scanned, alertsCreated, blocked };
}

export async function syncMyChannelOnWorker(
  channelUrlInput?: string,
  options?: { tryStudioSession?: boolean },
): Promise<{
  profileId: string;
  videoCount: number;
  studioSyncStatus: string;
  blocked: string | null;
}> {
  const existingProfile = await prisma.myChannelProfile.findFirst({
    orderBy: { updatedAt: "desc" },
  });
  const settingRow = await prisma.setting.findUnique({ where: { key: "my_channel_url" } });
  const rawUrl =
    channelUrlInput?.trim() ||
    existingProfile?.channelUrl ||
    settingRow?.value ||
    getConfig().myChannelUrl;

  if (!rawUrl) {
    throw new Error("Configure your Rumble channel URL first.");
  }

  const normalized = normalizeRumbleChannelUrl(rawUrl);
  if (!normalized) {
    throw new Error("Enter a valid Rumble channel URL such as https://rumble.com/c/YourChannel or /user/YourHandle.");
  }

  await prisma.setting.upsert({
    where: { key: "my_channel_url" },
    create: { key: "my_channel_url", value: normalized.channelUrl },
    update: { value: normalized.channelUrl },
  });

  const browser = await launchScraperBrowser();
  const state = { requests: 0 };
  let blocked: string | null = null;
  let studioSyncStatus = existingProfile?.studioSyncStatus ?? "unavailable";
  let studioMetrics: {
    revenue: number | null;
    ctr: number | null;
    watchHours: number | null;
    rpm: number | null;
  } = { revenue: null, ctr: null, watchHours: null, rpm: null };

  try {
    const { context, page } = await openScraperPage(browser, 0);
    try {
      const { parsed, blocked: scrapeBlocked } = await collectChannelListing(
        page,
        state,
        normalized.channelUrl,
      );
      if (scrapeBlocked && parsed.videos.length === 0) {
        throw new ScraperBlockError(scrapeBlocked);
      }
      const analyzed = analyzeChannelVideos(parsed.videos);

      if (options?.tryStudioSession) {
        const sessionFile = storageStatePath();
        if (!sessionFile) {
          studioSyncStatus = "no-session-file";
        } else {
          try {
            const studioResp = await readScraperHtml(page, "https://rumble.com/account/content", state);
            studioMetrics = parseRumbleStudioMetrics(studioResp.html);
            const hasAny =
              studioMetrics.revenue !== null ||
              studioMetrics.ctr !== null ||
              studioMetrics.watchHours !== null ||
              studioMetrics.rpm !== null;
            studioSyncStatus = hasAny ? "session-synced" : "session-no-metrics";
          } catch {
            studioSyncStatus = "session-unreachable";
          }
        }
      }

      let portfolioChannel = await prisma.portfolioChannel.findFirst({
        where: { rumbleUrl: normalized.channelUrl },
      });
      if (!portfolioChannel) {
        const count = await prisma.portfolioChannel.count();
        if (count < getConfig().maxChannels) {
          const baseSlug = normalized.handle
            .replace(/^\/(c|user)\//i, "")
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-|-$/g, "");
          portfolioChannel = await prisma.portfolioChannel
            .create({
              data: {
                name: parsed.name,
                slug: baseSlug || `my-channel-${Date.now()}`,
                nicheKeywords: JSON.stringify(
                  analyzed.videos
                    .map((v) => v.topic.toLowerCase())
                    .filter(Boolean)
                    .slice(0, 4),
                ),
                rumbleUrl: normalized.channelUrl,
                estimatedRpm: studioMetrics.rpm ?? existingProfile?.manualRpm ?? 8,
              },
            })
            .catch(() => null);
        } else {
          portfolioChannel = await prisma.portfolioChannel.findFirst({
            orderBy: { createdAt: "asc" },
          });
        }
      }

      const profile = await prisma.myChannelProfile.upsert({
        where: { channelUrl: normalized.channelUrl },
        create: {
          channelUrl: normalized.channelUrl,
          name: parsed.name,
          handle: normalized.handle,
          avatarUrl: parsed.avatarUrl,
          description: parsed.description,
          followers: parsed.followers,
          totalViews: parsed.totalViews,
          videoCount: parsed.videoCount,
          avgViews: analyzed.avgViews,
          portfolioChannelId: portfolioChannel?.id ?? null,
          manualRevenue: studioMetrics.revenue,
          manualCtr: studioMetrics.ctr,
          manualWatchHours: studioMetrics.watchHours,
          manualRpm: studioMetrics.rpm,
          studioSyncStatus,
          lastSyncedAt: new Date(),
          lastError: null,
        },
        update: {
          name: parsed.name || undefined,
          handle: normalized.handle,
          avatarUrl: parsed.avatarUrl ?? undefined,
          description: parsed.description ?? undefined,
          followers: parsed.followers,
          totalViews: parsed.totalViews,
          videoCount: parsed.videoCount,
          avgViews: analyzed.avgViews,
          portfolioChannelId: portfolioChannel?.id ?? undefined,
          ...(studioMetrics.revenue !== null ? { manualRevenue: studioMetrics.revenue } : {}),
          ...(studioMetrics.ctr !== null ? { manualCtr: studioMetrics.ctr } : {}),
          ...(studioMetrics.watchHours !== null ? { manualWatchHours: studioMetrics.watchHours } : {}),
          ...(studioMetrics.rpm !== null ? { manualRpm: studioMetrics.rpm } : {}),
          studioSyncStatus,
          lastSyncedAt: new Date(),
          lastError: null,
        },
      });

      await prisma.myChannelSnapshot.create({
        data: {
          profileId: profile.id,
          followers: parsed.followers,
          totalViews: parsed.totalViews,
          videoCount: parsed.videoCount,
          avgViews: analyzed.avgViews,
        },
      });

      for (const video of analyzed.videos) {
        await prisma.myChannelVideo.upsert({
          where: {
            profileId_url: {
              profileId: profile.id,
              url: video.url,
            },
          },
          create: {
            profileId: profile.id,
            url: video.url,
            title: video.title,
            thumbnail: video.thumbnail,
            durationText: video.durationText,
            views: video.views,
            viewsText: video.viewsText,
            uploadText: video.uploadText,
            uploadedAt: video.uploadedAt ? new Date(video.uploadedAt) : null,
            viewsPerDay: video.viewsPerDay,
            outlierScore: video.outlierScore,
            topic: video.topic,
          },
          update: {
            title: video.title,
            thumbnail: video.thumbnail,
            durationText: video.durationText,
            views: video.views,
            viewsText: video.viewsText,
            uploadText: video.uploadText,
            uploadedAt: video.uploadedAt ? new Date(video.uploadedAt) : undefined,
            viewsPerDay: video.viewsPerDay,
            outlierScore: video.outlierScore,
            topic: video.topic,
          },
        });
      }

      await recordViewSnapshots(analyzed.videos, {
        source: "mine",
        channelName: profile.name,
        channelUrl: profile.channelUrl,
      });

      if (portfolioChannel) {
        for (const video of analyzed.videos.slice(0, 5)) {
          const existingTracked = await prisma.trackedVideo.findFirst({
            where: { channelId: portfolioChannel.id, url: video.url },
          });
          if (!existingTracked) {
            await prisma.trackedVideo.create({
              data: {
                channelId: portfolioChannel.id,
                url: video.url,
                title: video.title,
                views: video.views,
                publishedAt: video.uploadedAt ? new Date(video.uploadedAt) : new Date(),
                status: video.ageDays > 1 ? "passed" : "watching",
                variantBTitle: `${video.title.slice(0, 72)} (Variant B)`,
              },
            });
          } else {
            await prisma.trackedVideo.update({
              where: { id: existingTracked.id },
              data: { views: video.views, lastCheckedAt: new Date() },
            });
          }
        }
      }

      return {
        profileId: profile.id,
        videoCount: analyzed.videos.length,
        studioSyncStatus,
        blocked: null,
      };
    } finally {
      await context.close().catch(() => undefined);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "My Channel sync failed.";
    if (error instanceof ScraperBlockError) {
      blocked = error.message;
    }
    const fallbackProfile = await prisma.myChannelProfile.upsert({
      where: { channelUrl: normalized.channelUrl },
      create: {
        channelUrl: normalized.channelUrl,
        name: normalized.handle.split("/").pop() ?? "My Channel",
        handle: normalized.handle,
        lastError: message,
        lastSyncedAt: new Date(),
      },
      update: {
        lastError: message,
        lastSyncedAt: new Date(),
      },
    });
    return {
      profileId: fallbackProfile.id,
      videoCount: fallbackProfile.videoCount,
      studioSyncStatus,
      blocked: blocked ?? message,
    };
  } finally {
    await browser.close().catch(() => undefined);
  }
}
