// Collects the video data the tool already stores and turns it into TimingVideo records.
// Read-only. Sources:
//   - VideoViewSnapshot (new, append-only, recorded by worker scrapes)
//   - CompetitorVideo (latest views at lastSeenAt)
//   - MyChannelVideo (latest views at updatedAt)
//   - KeywordSnapshot top/recent videos (views at snapshot time)
//   - RumbleVideo rows attached to pipeline niches (views at niche time)
import { prisma } from "@/lib/db";
import { isPrecisePublishTime, type TimingSource, type TimingVideo } from "@/lib/timing/analyze";

const DAY_MS = 24 * 60 * 60 * 1000;

// `npm run seed:demo` creates this fictional "my channel" with invented views. Never let it into the estimate.
const DEMO_MY_CHANNEL_URLS = new Set(["https://rumble.com/c/RateDesk"]);

type Obs = {
  url: string;
  source: TimingSource;
  channelKey: string | null;
  channelName: string | null;
  niche: string | null;
  publishedAt: Date | null;
  precise: boolean;
  views: number;
  capturedAt: Date;
};

export type TimingFilterOptions = {
  niches: string[];
  competitors: Array<{ key: string; name: string }>;
  myChannel: { key: string; name: string } | null;
};

export type TimingDataset = {
  videos: TimingVideo[];
  options: TimingFilterOptions;
  counts: { snapshots: number; competitorVideos: number; myVideos: number; keywordScans: number; nicheVideos: number };
};

function safeJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function mergeObservations(observations: Obs[]): TimingVideo[] {
  const byUrl = new Map<string, Obs[]>();
  for (const o of observations) {
    if (!o.url || !o.publishedAt) continue;
    const list = byUrl.get(o.url) ?? [];
    list.push(o);
    byUrl.set(o.url, list);
  }
  const out: TimingVideo[] = [];
  for (const [url, list] of byUrl) {
    const precise = list.find((o) => o.precise && o.publishedAt);
    const publishedAt = (precise ?? list[0]).publishedAt as Date;
    const channel = list.find((o) => o.source === "mine" && o.channelKey) ?? list.find((o) => o.source === "competitor" && o.channelKey) ?? list.find((o) => o.channelKey);
    const seen = new Set<string>();
    const obs = list
      .filter((o) => {
        const key = `${Math.round(o.capturedAt.getTime() / 60000)}:${o.views}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map((o) => ({ capturedAt: o.capturedAt, views: o.views }));
    out.push({
      url,
      channelKey: channel?.channelKey ?? "unknown",
      channelName: channel?.channelName ?? null,
      sources: [...new Set(list.map((o) => o.source))],
      niches: [...new Set(list.map((o) => o.niche).filter((n): n is string => Boolean(n)))],
      publishedAt,
      precise: Boolean(precise),
      observations: obs,
    });
  }
  return out;
}

export async function loadTimingDataset(options: { maxAgeDays?: number } = {}): Promise<TimingDataset> {
  const since = new Date(Date.now() - (options.maxAgeDays ?? 365) * DAY_MS);
  const [snapshots, competitorVideos, profile, keywordScans, nicheVideos, watches] = await Promise.all([
    prisma.videoViewSnapshot.findMany({
      where: { capturedAt: { gte: since }, publishedAt: { not: null } },
      orderBy: { capturedAt: "desc" },
      take: 30000,
    }),
    prisma.competitorVideo.findMany({
      where: { uploadedAt: { not: null, gte: since } },
      include: { competitor: { select: { name: true, channelUrl: true, category: true } } },
      take: 10000,
    }),
    prisma.myChannelProfile.findFirst({
      orderBy: { updatedAt: "desc" },
      include: { videos: { where: { uploadedAt: { not: null } }, take: 2000 } },
    }),
    prisma.keywordSnapshot.findMany({
      where: { createdAt: { gte: since } },
      orderBy: { createdAt: "desc" },
      take: 400,
      select: { keyword: true, topVideos: true, recentVideos: true, createdAt: true, supplyMode: true },
    }),
    prisma.rumbleVideo.findMany({
      where: { uploadedAt: { not: null, gte: since } },
      include: { niche: { select: { keyword: true, createdAt: true, supplyMode: true } } },
      take: 8000,
    }),
    prisma.keywordWatch.findMany({ select: { keyword: true } }),
  ]);

  const competitorUrls = new Map<string, string>();
  const obs: Obs[] = [];
  for (const s of snapshots) {
    obs.push({
      url: s.videoUrl,
      source: (["competitor", "keyword", "mine"].includes(s.source) ? s.source : "keyword") as TimingSource,
      channelKey: s.channelUrl ?? s.channelName,
      channelName: s.channelName,
      niche: s.niche,
      publishedAt: s.publishedAt,
      precise: s.publishTimePrecise,
      views: s.views,
      capturedAt: s.capturedAt,
    });
  }
  for (const v of competitorVideos) {
    competitorUrls.set(v.competitor.channelUrl, v.competitor.name);
    obs.push({
      url: v.url,
      source: "competitor",
      channelKey: v.competitor.channelUrl,
      channelName: v.competitor.name,
      niche: v.competitor.category,
      publishedAt: v.uploadedAt,
      precise: isPrecisePublishTime(v.uploadedAt, v.uploadText),
      views: v.views,
      capturedAt: v.lastSeenAt,
    });
  }
  const realProfile = profile && !DEMO_MY_CHANNEL_URLS.has(profile.channelUrl) ? profile : null;
  if (realProfile) {
    const profile = realProfile;
    for (const v of profile.videos) {
      obs.push({
        url: v.url,
        source: "mine",
        channelKey: profile.channelUrl,
        channelName: profile.name,
        niche: v.topic,
        publishedAt: v.uploadedAt,
        precise: isPrecisePublishTime(v.uploadedAt, v.uploadText),
        views: v.views,
        capturedAt: v.updatedAt,
      });
    }
  }
  type KwVideo = { url: string; views: number; uploadedAt: string | null; uploadText: string | null; channelName: string | null; channelUrl: string | null };
  for (const scan of keywordScans) {
    // Rows rebuilt from an older cache carry stale views, so only fresh scrapes count.
    // Demo seed rows ("seed") are skipped too: never mix sample data into the estimate.
    if (scan.supplyMode !== "live" && scan.supplyMode !== "session-fetch") continue;
    const list = [...safeJson<KwVideo[]>(scan.topVideos, []), ...safeJson<KwVideo[]>(scan.recentVideos, [])];
    for (const v of list) {
      const publishedAt = toDate(v.uploadedAt);
      obs.push({
        url: v.url,
        source: "keyword",
        channelKey: v.channelUrl ?? v.channelName,
        channelName: v.channelName,
        niche: scan.keyword,
        publishedAt,
        precise: isPrecisePublishTime(publishedAt, v.uploadText),
        views: v.views,
        capturedAt: scan.createdAt,
      });
    }
  }
  for (const v of nicheVideos) {
    // Pipeline niches built from demo seeds or caches carry no fresh view counts.
    if (v.niche.supplyMode !== "live" && v.niche.supplyMode !== "session-fetch") continue;
    obs.push({
      url: v.url,
      source: "keyword",
      channelKey: v.channelUrl ?? v.channelName,
      channelName: v.channelName,
      niche: v.niche.keyword,
      publishedAt: v.uploadedAt,
      precise: isPrecisePublishTime(v.uploadedAt, v.uploadText),
      views: v.views,
      capturedAt: v.niche.createdAt,
    });
  }

  const nicheSet = new Set<string>();
  for (const w of watches) nicheSet.add(w.keyword);
  for (const k of keywordScans) nicheSet.add(k.keyword);
  for (const v of competitorVideos) if (v.competitor.category) nicheSet.add(v.competitor.category);

  return {
    videos: mergeObservations(obs),
    options: {
      niches: [...nicheSet].filter(Boolean).sort((a, b) => a.localeCompare(b)).slice(0, 200),
      competitors: [...competitorUrls].map(([key, name]) => ({ key, name })).sort((a, b) => a.name.localeCompare(b.name)),
      myChannel: realProfile ? { key: realProfile.channelUrl, name: realProfile.name } : null,
    },
    counts: {
      snapshots: snapshots.length,
      competitorVideos: competitorVideos.length,
      myVideos: realProfile?.videos.length ?? 0,
      keywordScans: keywordScans.length,
      nicheVideos: nicheVideos.length,
    },
  };
}
