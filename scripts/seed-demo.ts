import "dotenv/config";
import { readFileSync } from "fs";
import path from "path";
import { prisma } from "../lib/db";
import { scoreNiche } from "../lib/ai/scorer";
import { analyzeChannelVideos, computeUploadCadence } from "../lib/analytics/channel-stats";
import { buildLocalSeoPackage } from "../lib/generator/seo";
import { buildKeywordAnalysis } from "../lib/keywords/explorer";
import { ensureStarterChannels } from "../lib/portfolio/channels";
import { parseRumbleChannelPage } from "../lib/scrapers/channel-parse";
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
    url: `https://rumble.com/vseed${input.position}-${encodeURIComponent(input.keyword.replace(/\s+/g, "-"))}.html`,
    thumbnail: null,
    durationText: `${12 + (input.position % 15)}:40`,
    views: input.views,
    viewsText: String(input.views),
    uploadText: input.hoursAgo < 24 ? `${input.hoursAgo} hours ago` : `${Math.round(input.hoursAgo / 24)} days ago`,
    uploadedAt,
    channelName: input.channelName,
    channelUrl: `https://rumble.com/c/${input.channelName.replace(/\s+/g, "")}`,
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
    return applySubscribers(item, 18500);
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
      video({ title: "What the Fed just changed for mortgages and treasury yields", keyword: "federal reserve rate cut", views: 92000, hoursAgo: 9, channelName: "Field Note", subscribers: 18000, position: 2 }),
      video({ title: "Federal Reserve rate decision recap and bond market warning", keyword: "federal reserve rate cut", views: 40000, hoursAgo: 70, channelName: "Civic Minute", subscribers: 120000, position: 3 }),
    ],
  },
  {
    keyword: "senate election",
    categoryHint: "Politics",
    velocity: 76,
    note: "Illustrative supply: one fresh video, the rest are older.",
    videos: [
      video({ title: "The senate map moved overnight in three battleground states", keyword: "senate election", views: 64000, hoursAgo: 6, channelName: "Precinct Desk", subscribers: 9000, position: 1 }),
      video({ title: "County-level senate election turnout explained", keyword: "senate election", views: 21000, hoursAgo: 50, channelName: "Civic Minute", subscribers: 80000, position: 2 }),
    ],
  },
  {
    keyword: "nvidia earnings",
    categoryHint: "Tech",
    velocity: 71,
    note: "Illustrative supply: a large channel already owns the shelf.",
    videos: [
      video({ title: "Nvidia earnings in twelve minutes: data center guidance", keyword: "nvidia earnings", views: 540000, hoursAgo: 5, channelName: "Chip Desk", subscribers: 890000, position: 1 }),
      video({ title: "The Nvidia guidance line that mattered for AI chips", keyword: "nvidia earnings", views: 120000, hoursAgo: 18, channelName: "Harbor Ledger", subscribers: 15000, position: 2 }),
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

async function seedKeywordsAndGenerator(board: Supply[]) {
  await prisma.keywordWatch.deleteMany();
  await prisma.keywordSnapshot.deleteMany();
  await prisma.generatorHistory.deleteMany();

  const watchedKeywords = [
    { keyword: "federal reserve rate cut", category: "Finance" },
    { keyword: "bitcoin", category: "Crypto" },
    { keyword: "senate election", category: "Politics" },
    { keyword: "nvidia earnings", category: "Tech" },
  ];

  for (const item of watchedKeywords) {
    await prisma.keywordWatch.create({
      data: {
        keyword: item.keyword,
        category: item.category,
      },
    });
  }

  for (const supply of board) {
    const analysis = buildKeywordAnalysis({
      keyword: supply.keyword,
      videos: supply.videos,
      velocity: supply.velocity,
      categoryHint: supply.categoryHint,
      rawResultCount: supply.videos.length * 42,
      supplyMode: "seed",
    });

    const daysBack = [12, 9, 6, 3, 1, 0];
    for (let i = 0; i < daysBack.length; i += 1) {
      const days = daysBack[i];
      const factor = 0.78 + i * 0.044;
      const createdAt = new Date(Date.now() - days * 86_400_000);
      await prisma.keywordSnapshot.create({
        data: {
          keyword: analysis.keyword,
          category: analysis.category,
          cpmTier: analysis.cpmTier,
          cpmMultiplier: analysis.cpmMultiplier,
          resultCount: Math.round(analysis.resultCount * factor),
          competitionScore: Math.max(15, Math.round(analysis.competitionScore * (1.08 - i * 0.02))),
          competitionLevel: analysis.competitionLevel,
          velocity: Math.min(99, Math.round(analysis.velocity * factor)),
          saturation24h: Math.max(1, analysis.saturation24h + (i % 2 === 0 ? -1 : 0)),
          avgViews: Math.round(analysis.avgViews * factor),
          medianViews: Math.round(analysis.medianViews * factor),
          avgOutlierRatio: analysis.avgOutlierRatio,
          maxOutlierRatio: analysis.maxOutlierRatio,
          smallChannelWins: analysis.smallChannelWins,
          opportunityScore: Math.min(99, Math.max(10, Math.round(analysis.opportunityScore * factor))),
          scoreBreakdown: JSON.stringify(analysis.scoreBreakdown),
          relatedKeywords: JSON.stringify(analysis.relatedKeywords),
          topVideos: JSON.stringify(analysis.topVideos),
          recentVideos: JSON.stringify(analysis.recentVideos),
          supplyMode: "seed",
          createdAt,
        },
      });
    }
  }

  for (const supply of board.slice(0, 3)) {
    const pkg = buildLocalSeoPackage({
      rawInput: supply.keyword,
      resolvedKeyword: supply.keyword,
      categoryHint: supply.categoryHint,
      videos: supply.videos,
    });
    await prisma.generatorHistory.create({
      data: {
        input: pkg.input,
        inputType: pkg.inputType,
        resolvedKeyword: pkg.resolvedKeyword,
        category: pkg.category,
        cpmTier: pkg.cpmTier,
        provider: pkg.provider,
        titles: JSON.stringify(pkg.titles),
        description: pkg.description,
        tags: JSON.stringify(pkg.tags),
        contextTitles: JSON.stringify(pkg.contextTitles),
        saved: true,
      },
    });
  }
}

async function seedCompetitorsAndAlerts() {
  await prisma.competitorChannel.deleteMany();
  await prisma.alertItem.deleteMany();

  const channelHtml = readFileSync(path.join(process.cwd(), "fixtures", "rumble-channel.html"), "utf8");
  const parsedSimply = parseRumbleChannelPage(channelHtml, {
    channelUrl: "https://rumble.com/c/SimplyBitcoin",
    now: new Date(),
  });

  const competitors = [
    {
      name: parsedSimply.name,
      handle: parsedSimply.handle,
      channelUrl: parsedSimply.channelUrl,
      description: parsedSimply.description,
      category: "Crypto",
      followers: parsedSimply.followers,
      totalViews: 1_480_000,
      videos: [
        {
          url: "https://rumble.com/v7f9abc-federal-reserve-emergency-liquidity-shift-bitcoin-reacts.html",
          title: "Federal Reserve Emergency Liquidity Shift - Bitcoin Reacts",
          durationText: "24:15",
          views: 42500,
          hoursAgo: 8,
        },
        {
          url: "https://rumble.com/v7f3fd0-bitcoins-82k-breakout-just-got-rekt-by-the-fed.html",
          title: "Bitcoin's $82K Breakout Just Got REKT by the Fed!",
          durationText: "14:57",
          views: 18400,
          hoursAgo: 44,
        },
        {
          url: "https://rumble.com/v7f2sas-breaking-the-clarity-act-is-cancelled-heres-what-it-means-for-bitcoins-rall.html",
          title: "BREAKING: The Clarity Act CANCELLED - Here's What it Means For Bitcoins Rally",
          durationText: "1:03:54",
          views: 12800,
          hoursAgo: 96,
        },
        {
          url: "https://rumble.com/v7f1001-treasury-bond-auction-warning-for-savers.html",
          title: "Treasury Bond Auction Warning For Savers",
          durationText: "19:10",
          views: 11200,
          hoursAgo: 210,
        },
        {
          url: "https://rumble.com/v7f0900-global-liquidity-cycle-turning-up.html",
          title: "Global Liquidity Cycle Is Turning Up Faster Than 2020",
          durationText: "28:05",
          views: 14900,
          hoursAgo: 340,
        },
      ],
    },
    {
      name: "X22 Report",
      handle: "/c/X22Report",
      channelUrl: "https://rumble.com/c/X22Report",
      description: "Daily economic and political commentary briefings.",
      category: "Finance",
      followers: 412000,
      totalViews: 9_850_000,
      videos: [
        {
          url: "https://rumble.com/v7f5wd2-ep-3986a-economist-wrong-again-the-economy-is-transitioning-now-watch-gas-g.html",
          title: "Ep 3986a - Economist Wrong Again, The Economy Is Transitioning, Now Watch, Gas, Gold & Bitcoin",
          durationText: "32:56",
          views: 148000,
          hoursAgo: 7,
        },
        {
          url: "https://rumble.com/v7f5abc-ep-3985a-central-bank-rate-trap.html",
          title: "Ep 3985a - Central Bank Rate Trap Exposed As Yields Spike",
          durationText: "29:14",
          views: 48200,
          hoursAgo: 31,
        },
        {
          url: "https://rumble.com/v7f4xyz-ep-3984a-manufacturing-numbers-signal-shift.html",
          title: "Ep 3984a - Manufacturing Numbers Signal Major Q4 Shift",
          durationText: "31:02",
          views: 44100,
          hoursAgo: 79,
        },
        {
          url: "https://rumble.com/v7f3xyz-ep-3983a-bond-yield-curve-steepens.html",
          title: "Ep 3983a - Bond Yield Curve Steepens Ahead Of FOMC",
          durationText: "28:40",
          views: 36500,
          hoursAgo: 128,
        },
      ],
    },
    {
      name: "Harbor Ledger",
      handle: "/c/HarborLedger",
      channelUrl: "https://rumble.com/c/HarborLedger",
      description: "Macro research, Federal Reserve policy, and semiconductor supply chains.",
      category: "Finance",
      followers: 15400,
      totalViews: 620_000,
      videos: [
        {
          url: "https://rumble.com/v7harbor1-rate-cut-nobody-on-cable-is-pricing-in.html",
          title: "The Rate Cut Nobody on Cable Is Pricing In",
          durationText: "16:40",
          views: 186000,
          hoursAgo: 5,
        },
        {
          url: "https://rumble.com/v7harbor2-nvidia-guidance-line-that-mattered.html",
          title: "The Nvidia Guidance Line That Mattered",
          durationText: "14:12",
          views: 68000,
          hoursAgo: 62,
        },
        {
          url: "https://rumble.com/v7harbor3-commercial-real-estate-refinancing-wall.html",
          title: "The Commercial Real Estate Refinancing Wall in Plain English",
          durationText: "18:55",
          views: 31000,
          hoursAgo: 160,
        },
      ],
    },
    {
      name: "Bitcoin News Alerts",
      handle: "/c/BitcoinNewsAlerts",
      channelUrl: "https://rumble.com/c/BitcoinNewsAlerts",
      description: "Daily crypto market alerts, on-chain flows, and treasury buybacks.",
      category: "Crypto",
      followers: 24800,
      totalViews: 410_000,
      videos: [
        {
          url: "https://rumble.com/v7f5onm-2.5-million-bitcoin-warning-treasury-buyback-program-just-doubled.html",
          title: "$2.5 Million Bitcoin Warning - Treasury Buyback Program Just Doubled",
          durationText: "47:10",
          views: 19400,
          hoursAgo: 10,
        },
        {
          url: "https://rumble.com/v7f48zw-500000-bitcoin-setup-this-looks-exactly-like-the-last-breakout.html",
          title: "$500,000 Bitcoin Setup - This Looks Exactly Like The Last Breakout",
          durationText: "48:27",
          views: 6800,
          hoursAgo: 36,
        },
        {
          url: "https://rumble.com/v7f16py-840000-bitcoin-model-river-just-ran-the-numbers.html",
          title: "$840,000 Bitcoin Model - River Just Ran The Numbers",
          durationText: "48:15",
          views: 7400,
          hoursAgo: 90,
        },
      ],
    },
  ];

  for (const comp of competitors) {
    const datedVideos = comp.videos.map((v) => ({
      ...v,
      uploadedAt: new Date(Date.now() - v.hoursAgo * 3_600_000),
      uploadText: v.hoursAgo < 24 ? `${v.hoursAgo} hours ago` : `${Math.round(v.hoursAgo / 24)} days ago`,
      viewsText: String(v.views),
      thumbnail: null,
    }));

    const cadence = computeUploadCadence(datedVideos);
    const analyzed = analyzeChannelVideos(datedVideos);

    const created = await prisma.competitorChannel.create({
      data: {
        name: comp.name,
        handle: comp.handle,
        channelUrl: comp.channelUrl,
        description: comp.description,
        category: comp.category,
        followers: comp.followers,
        totalViews: comp.totalViews,
        videoCount: datedVideos.length,
        avgViews: analyzed.avgViews,
        cadencePerWeek: cadence.cadencePerWeek,
        bestDay: cadence.bestDay,
        bestHour: cadence.bestHour,
        lastScannedAt: new Date(),
      },
    });

    const snapDays = [28, 21, 14, 10, 7, 4, 2, 0];
    for (let i = 0; i < snapDays.length; i += 1) {
      const d = snapDays[i];
      const progress = (i + 1) / snapDays.length;
      await prisma.competitorSnapshot.create({
        data: {
          competitorId: created.id,
          followers: Math.round(comp.followers * (0.91 + 0.09 * progress)),
          totalViews: Math.round(comp.totalViews * (0.86 + 0.14 * progress)),
          videoCount: Math.max(1, datedVideos.length - (snapDays.length - 1 - i)),
          avgViews: Math.round(analyzed.avgViews * (0.92 + 0.08 * progress)),
          createdAt: new Date(Date.now() - d * 86_400_000),
        },
      });
    }

    for (const v of analyzed.videos) {
      await prisma.competitorVideo.create({
        data: {
          competitorId: created.id,
          url: v.url,
          title: v.title,
          durationText: v.durationText,
          views: v.views,
          previousViews: Math.round(v.views * 0.7),
          viewsText: v.viewsText,
          uploadText: v.uploadText,
          uploadedAt: v.uploadedAt ? new Date(v.uploadedAt) : null,
          outlierScore: v.outlierScore,
        },
      });
    }
  }

  await prisma.alertItem.createMany({
    data: [
      {
        type: "competitor_spike",
        severity: "success",
        title: "View spike on Harbor Ledger (2.60x)",
        message: `"The Rate Cut Nobody on Cable Is Pricing In" reached 186,000 views (2.60x channel average).`,
        url: "https://rumble.com/v7harbor1-rate-cut-nobody-on-cable-is-pricing-in.html",
        channelName: "Harbor Ledger",
        read: false,
      },
      {
        type: "competitor_upload",
        severity: "info",
        title: "New upload from Simply Bitcoin",
        message: `"Federal Reserve Emergency Liquidity Shift - Bitcoin Reacts" went live (42,500 views in 8h).`,
        url: "https://rumble.com/v7f9abc-federal-reserve-emergency-liquidity-shift-bitcoin-reacts.html",
        channelName: "Simply Bitcoin",
        read: false,
      },
      {
        type: "niche_hot",
        severity: "success",
        title: "Hot niche (89): federal reserve rate cut",
        message: "Finance · High CPM (1.5x) · 2 uploads in 24h · 44.3x peak outlier",
        url: "https://rumble.com/search/video?q=federal%20reserve%20rate%20cut",
        channelName: "Rumble Radar",
        read: false,
      },
    ],
  });
}

async function seedMyChannel() {
  const channels = await ensureStarterChannels();
  const rateDesk = channels.find((c) => c.slug === "rate-desk") ?? channels[0];

  await prisma.myChannelProfile.deleteMany();

  const myVideos = [
    {
      url: "https://rumble.com/v7ratedesk1-fed-rate-cut-bond-market-warning.html",
      title: "Federal Reserve Rate Cut: The Bond Market Warning Nobody Expected",
      durationText: "16:24",
      views: 94200,
      hoursAgo: 18,
    },
    {
      url: "https://rumble.com/v7ratedesk2-treasury-buyback-liquidity-explained.html",
      title: "Federal Reserve Liquidity & Treasury Buybacks Explained in 12 Minutes",
      durationText: "12:18",
      views: 61500,
      hoursAgo: 74,
    },
    {
      url: "https://rumble.com/v7ratedesk3-mortgage-rates-after-the-fed-pivot.html",
      title: "Why Mortgage Rates Went Up After the Federal Reserve Cut",
      durationText: "15:05",
      views: 52800,
      hoursAgo: 146,
    },
    {
      url: "https://rumble.com/v7ratedesk4-cpi-inflation-shelter-numbers.html",
      title: "Inflation Report Breakdown: The Shelter Number Wall Street Ignored",
      durationText: "13:42",
      views: 28400,
      hoursAgo: 218,
    },
    {
      url: "https://rumble.com/v7ratedesk5-regional-bank-balance-sheet-update.html",
      title: "Regional Bank Balance Sheets: What Changed This Month",
      durationText: "19:11",
      views: 24100,
      hoursAgo: 314,
    },
    {
      url: "https://rumble.com/v7ratedesk6-weekend-macro-mailbag.html",
      title: "Weekend Market Q&A and Viewer Mailbag",
      durationText: "22:30",
      views: 11900,
      hoursAgo: 420,
    },
  ];

  const dated = myVideos.map((v) => {
    const d = new Date(Date.now() - v.hoursAgo * 3_600_000);
    d.setUTCHours(14, 0, 0, 0);
    return {
      ...v,
      uploadedAt: d,
      uploadText: v.hoursAgo < 24 ? `${v.hoursAgo} hours ago` : `${Math.round(v.hoursAgo / 24)} days ago`,
      viewsText: String(v.views),
      thumbnail: null,
    };
  });

  const analyzed = analyzeChannelVideos(dated);
  const totalViews = 418_500;
  const followers = 18_450;

  const profile = await prisma.myChannelProfile.create({
    data: {
      channelUrl: "https://rumble.com/c/RateDesk",
      name: "Rate Desk",
      handle: "/c/RateDesk",
      description: "Independent commentary on Federal Reserve policy, bond yields, mortgages, and macro markets.",
      followers,
      totalViews,
      videoCount: analyzed.videos.length,
      avgViews: analyzed.avgViews,
      portfolioChannelId: rateDesk?.id ?? null,
      manualRevenue: 1480.5,
      manualCtr: 6.8,
      manualWatchHours: 19400,
      manualRpm: 12,
      manualUpdatedAt: new Date(),
      studioSyncStatus: "manual",
      lastSyncedAt: new Date(),
    },
  });

  await prisma.setting.upsert({
    where: { key: "my_channel_url" },
    create: { key: "my_channel_url", value: "https://rumble.com/c/RateDesk" },
    update: { value: "https://rumble.com/c/RateDesk" },
  });

  const snapDays = [30, 24, 18, 14, 10, 7, 3, 0];
  for (let i = 0; i < snapDays.length; i += 1) {
    const d = snapDays[i];
    const progress = (i + 1) / snapDays.length;
    await prisma.myChannelSnapshot.create({
      data: {
        profileId: profile.id,
        followers: Math.round(followers * (0.84 + 0.16 * progress)),
        totalViews: Math.round(totalViews * (0.76 + 0.24 * progress)),
        videoCount: Math.max(2, analyzed.videos.length - (snapDays.length - 1 - i)),
        avgViews: Math.round(analyzed.avgViews * (0.88 + 0.12 * progress)),
        createdAt: new Date(Date.now() - d * 86_400_000),
      },
    });
  }

  for (const v of analyzed.videos) {
    await prisma.myChannelVideo.create({
      data: {
        profileId: profile.id,
        url: v.url,
        title: v.title,
        durationText: v.durationText,
        views: v.views,
        viewsText: v.viewsText,
        uploadText: v.uploadText,
        uploadedAt: v.uploadedAt ? new Date(v.uploadedAt) : null,
        viewsPerDay: v.viewsPerDay,
        outlierScore: v.outlierScore,
        topic: v.topic,
      },
    });
  }

  if (rateDesk) {
    await prisma.trackedVideo.deleteMany({ where: { channelId: rateDesk.id } });
    for (const v of analyzed.videos.slice(0, 3)) {
      await prisma.trackedVideo.create({
        data: {
          channelId: rateDesk.id,
          url: v.url,
          title: v.title,
          views: v.views,
          viewThreshold: 500,
          windowHours: 2,
          status: "passed",
          publishedAt: v.uploadedAt ? new Date(v.uploadedAt) : new Date(),
          variantBTitle: `${v.title.slice(0, 68)} (Variant B)`,
        },
      });
    }
  }
}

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

  const fallbackTrends = [
    { keyword: "federal reserve rate cut", source: "google-trends,cnbc", category: "Finance", traffic: 50000, velocity: 88, mentions: 6, publishedAt: new Date(), fromGoogle: true },
    { keyword: "bitcoin treasury buyback", source: "google-trends,coindesk", category: "Crypto", traffic: 25000, velocity: 82, mentions: 5, publishedAt: new Date(), fromGoogle: true },
    { keyword: "senate election map", source: "google-trends,politico", category: "Politics", traffic: 20000, velocity: 79, mentions: 4, publishedAt: new Date(), fromGoogle: true },
    { keyword: "nvidia earnings guidance", source: "google-trends,reuters", category: "Tech", traffic: 35000, velocity: 75, mentions: 5, publishedAt: new Date(), fromGoogle: true },
    { keyword: "10 year treasury yield", source: "marketwatch,cnbc", category: "Finance", traffic: 10000, velocity: 71, mentions: 3, publishedAt: new Date(), fromGoogle: false },
    { keyword: "mortgage rate forecast", source: "google-trends", category: "Finance", traffic: 15000, velocity: 68, mentions: 3, publishedAt: new Date(), fromGoogle: true },
  ];

  const trendsToInsert = drafts.length > 0 ? drafts.slice(0, 40) : fallbackTrends;
  await prisma.trend.createMany({
    data: trendsToInsert.map((trend) => ({
      runId: run.id,
      keyword: trend.keyword,
      source: trend.source,
      category: trend.category,
      traffic: trend.traffic,
      velocity: trend.velocity,
      mentions: trend.mentions,
      geo: process.env.TREND_GEO || "US",
      publishedAt: trend.publishedAt ?? new Date(),
    })),
  });

  const bitcoin: Supply = {
    keyword: "bitcoin",
    categoryHint: "Crypto",
    velocity: drafts.find((trend) => trend.keyword.includes("bitcoin"))?.velocity ?? 74,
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

  await seedKeywordsAndGenerator(board);
  await log("info", "Seeded Keyword Explorer snapshots, watchlist, and SEO Generator history.");

  await seedCompetitorsAndAlerts();
  await log("info", "Seeded 4 Competitor channels, 30-day growth snapshots, and alerts feed.");

  await seedMyChannel();
  await log("info", "Seeded My Channel profile (Rate Desk), videos, snapshots, and recommendations.");

  await prisma.pipelineRun.update({
    where: { id: run.id },
    data: {
      status: "completed",
      finishedAt: new Date(),
      trendCount: trendsToInsert.length,
      nicheCount: board.length,
      videoCount,
      alertCount: 3,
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
