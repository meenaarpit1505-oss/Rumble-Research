import "dotenv/config";
import { readFileSync } from "fs";
import path from "path";
import { prisma } from "../lib/db";
import { scoreNiche } from "../lib/ai/scorer";
import { ingestTrends } from "../lib/scrapers/trends";
import {
  applySubscribers,
  parseRumbleSearchHtml,
  summarizeVideos,
  type ScrapedVideo,
} from "../lib/scrapers/rumble-parse";

type Supply = {
  keyword: string;
  categoryHint: string;
  velocity: number;
  videos: ScrapedVideo[];
  note: string;
};

function video(input: {
  title: string;
  keyword: string;
  views: number;
  hoursAgo: number;
  channelName: string;
  subscribers: number | null;
  position: number;
}): ScrapedVideo {
  const uploadedAt = new Date(Date.now() - input.hoursAgo * 3_600_000);
  const outlierRatio = input.subscribers === null ? null : input.views / Math.max(input.subscribers, 1);
  return {
    title: input.title,
    url: `https://rumble.com/search/video?q=${encodeURIComponent(input.keyword)}`,
    thumbnail: null,
    views: input.views,
    viewsText: String(input.views),
    uploadText: input.hoursAgo < 24 ? `${input.hoursAgo} hours ago` : `${Math.round(input.hoursAgo / 24)} days ago`,
    uploadedAt,
    channelName: input.channelName,
    channelUrl: null,
    subscribers: input.subscribers,
    outlierRatio,
    isLast24h: input.hoursAgo <= 24,
    position: input.position,
  };
}

function bitcoinFromFixture(): ScrapedVideo[] {
  const html = readFileSync(path.join(process.cwd(), "fixtures", "rumble-search.html"), "utf8");
  return parseRumbleSearchHtml(html, { now: new Date("2026-09-07T02:24:42Z"), limit: 12 }).map((item) => {
    if (item.channelUrl === "https://rumble.com/c/SimplyBitcoin") {
      return applySubscribers(item, 53469, "Simply Bitcoin");
    }
    return item;
  });
}

const supplies: Supply[] = [
  {
    keyword: "federal reserve rate cut",
    categoryHint: "Finance",
    velocity: 84,
    note: "Illustrative supply: a small channel outrunning its audience, two uploads in a day.",
    videos: [
      video({ title: "The rate cut nobody on cable is pricing in", keyword: "federal reserve rate cut", views: 186000, hoursAgo: 3, channelName: "Harbor Ledger", subscribers: 4200, position: 1 }),
      video({ title: "What the Fed just changed for mortgages", keyword: "federal reserve rate cut", views: 92000, hoursAgo: 9, channelName: "Field Note", subscribers: 18000, position: 2 }),
      video({ title: "Rate decision recap", keyword: "federal reserve rate cut", views: 40000, hoursAgo: 70, channelName: "Civic Minute", subscribers: 120000, position: 3 }),
    ],
  },
  {
    keyword: "senate election",
    categoryHint: "Politics",
    velocity: 76,
    note: "Illustrative supply: one fresh video, the rest are older.",
    videos: [
      video({ title: "The senate map moved overnight", keyword: "senate election", views: 64000, hoursAgo: 6, channelName: "Precinct Desk", subscribers: 9000, position: 1 }),
      video({ title: "County-level turnout, explained", keyword: "senate election", views: 21000, hoursAgo: 50, channelName: "Civic Minute", subscribers: 80000, position: 2 }),
    ],
  },
  {
    keyword: "nvidia earnings",
    categoryHint: "Tech",
    velocity: 71,
    note: "Illustrative supply: a large channel already owns the shelf.",
    videos: [
      video({ title: "Nvidia earnings in twelve minutes", keyword: "nvidia earnings", views: 540000, hoursAgo: 5, channelName: "Chip Desk", subscribers: 890000, position: 1 }),
      video({ title: "The guidance line that mattered", keyword: "nvidia earnings", views: 120000, hoursAgo: 18, channelName: "Harbor Ledger", subscribers: 15000, position: 2 }),
    ],
  },
  {
    keyword: "minecraft funny moments",
    categoryHint: "Gaming",
    velocity: 48,
    note: "Illustrative supply: the shelf is already full of uploads from the last day.",
    videos: Array.from({ length: 8 }, (_, index) =>
      video({
        title: `Minecraft funny moments clip ${index + 1}`,
        keyword: "minecraft funny moments",
        views: 8000 + index * 1200,
        hoursAgo: 2 + index,
        channelName: "Clip Rack",
        subscribers: 250000,
        position: index + 1,
      }),
    ),
  },
];

async function main() {
  await prisma.pipelineRun.deleteMany({ where: { trigger: "seed" } });
  const run = await prisma.pipelineRun.create({
    data: {
      status: "running",
      trigger: "seed",
      startedAt: new Date(),
    },
  });
  const log = async (level: "info" | "warn", message: string) => {
    console.log(`[${level}] ${message}`);
    await prisma.runLog.create({ data: { runId: run.id, level, message } });
  };

  await log("info", "Sample desk started. Live trend feeds are fetched for real. Supply rows marked sample are not a live Rumble scan.");
  let drafts: Awaited<ReturnType<typeof ingestTrends>> = [];
  try {
    drafts = await ingestTrends({ log: (level, message) => log(level === "error" ? "warn" : level, message) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "trend ingest failed";
    await log("warn", `Live trend ingest failed (${message}). The sample board still uses the built-in keywords.`);
  }
  if (drafts.length > 0) {
    await prisma.trend.createMany({
      data: drafts.slice(0, 40).map((trend) => ({
        runId: run.id,
        keyword: trend.keyword,
        source: trend.source,
        category: trend.category,
        traffic: trend.traffic,
        velocity: trend.velocity,
        mentions: trend.mentions,
        geo: process.env.TREND_GEO || "US",
        publishedAt: trend.publishedAt,
      })),
    });
  }

  const bitcoin: Supply = {
    keyword: "bitcoin",
    categoryHint: "Crypto",
    velocity: drafts.find((trend) => trend.keyword.includes("bitcoin"))?.velocity ?? 62,
    note: "Videos parsed from the public Rumble search markup captured on 2026-09-07. Simply Bitcoin audience is the follower count from that channel page.",
    videos: bitcoinFromFixture(),
  };

  const board = [...supplies, bitcoin];
  let videoCount = 0;
  for (const supply of board) {
    const metrics = summarizeVideos(supply.videos);
    const scored = await scoreNiche({
      keyword: supply.keyword,
      categoryHint: supply.categoryHint,
      velocity: supply.velocity,
      saturation24h: metrics.saturation24h,
      avgViews: metrics.avgViews,
      medianViews: metrics.medianViews,
      avgOutlierRatio: metrics.avgOutlierRatio,
      maxOutlierRatio: metrics.maxOutlierRatio,
      smallChannelWins: metrics.smallChannelWins,
      sampleTitles: supply.videos.map((item) => item.title),
    });
    await prisma.niche.create({
      data: {
        runId: run.id,
        keyword: supply.keyword,
        category: scored.category,
        velocity: supply.velocity,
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
        reasoning: `${scored.reasoning} ${supply.note}`,
        titles: JSON.stringify(scored.titles),
        thumbnailBrief: scored.thumbnailBrief,
        variants: JSON.stringify(scored.variants),
        videos: {
          create: supply.videos.map((item) => ({
            title: item.title,
            url: item.url,
            thumbnail: item.thumbnail,
            views: item.views,
            viewsText: item.viewsText,
            uploadText: item.uploadText,
            uploadedAt: item.uploadedAt,
            channelName: item.channelName,
            channelUrl: item.channelUrl,
            subscribers: item.subscribers,
            outlierRatio: item.outlierRatio,
            isLast24h: item.isLast24h,
            position: item.position,
          })),
        },
      },
    });
    videoCount += supply.videos.length;
    await log("info", `${supply.keyword} scored ${scored.opportunityScore}.`);
  }

  await prisma.pipelineRun.update({
    where: { id: run.id },
    data: {
      status: "completed",
      finishedAt: new Date(),
      trendCount: Math.min(drafts.length, 40),
      nicheCount: board.length,
      videoCount,
    },
  });
  await log("info", "Sample desk ready.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
