import { classifyKeyword } from "@/lib/scoring/classifier";
import { primaryKeyword } from "@/lib/scrapers/keywords";
import { clamp, formatRatio, titleCase } from "@/lib/utils";

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

export type DayUploadBucket = {
  day: string;
  shortDay: string;
  uploads: number;
  avgViews: number;
  totalViews: number;
};

export type HourUploadBucket = {
  hour: number;
  label: string;
  uploads: number;
  avgViews: number;
};

export type UploadCadenceSummary = {
  cadencePerWeek: number;
  bestDay: string | null;
  bestHour: number | null;
  bestHourLabel: string | null;
  dayBreakdown: DayUploadBucket[];
  hourBreakdown: HourUploadBucket[];
};

export type AnalyzedChannelVideo = {
  url: string;
  title: string;
  thumbnail: string | null;
  durationText: string | null;
  views: number;
  viewsText: string | null;
  uploadText: string | null;
  uploadedAt: string | null;
  ageDays: number;
  viewsPerDay: number;
  outlierScore: number;
  topic: string;
  isLast7d: boolean;
  isLast30d: boolean;
};

export type TopicPerformance = {
  topic: string;
  videoCount: number;
  avgViews: number;
  totalViews: number;
  multiplier: number;
};

export type GrowthDelta = {
  followers7d: number;
  followers7dPct: number;
  followers30d: number;
  followers30dPct: number;
  views7d: number;
  views7dPct: number;
  views30d: number;
  views30dPct: number;
};

export type DetectedAlert = {
  type: "competitor_upload" | "competitor_spike";
  severity: "info" | "success" | "warning";
  title: string;
  message: string;
  url: string;
  channelName: string;
};

function hourLabel(hour: number): string {
  const normalized = ((hour % 24) + 24) % 24;
  return `${String(normalized).padStart(2, "0")}:00 UTC`;
}

export function computeUploadCadence(
  videos: Array<{ uploadedAt: Date | string | null; views: number }>,
  now = new Date(),
): UploadCadenceSummary {
  const dated = videos
    .map((video) => {
      const date =
        video.uploadedAt instanceof Date
          ? video.uploadedAt
          : video.uploadedAt
            ? new Date(video.uploadedAt)
            : null;
      return date && !Number.isNaN(date.getTime()) ? { date, views: video.views } : null;
    })
    .filter((item): item is { date: Date; views: number } => item !== null);

  const dayMap = DAY_NAMES.map((day) => ({
    day,
    shortDay: day.slice(0, 3),
    uploads: 0,
    totalViews: 0,
    avgViews: 0,
  }));

  const hourMap: HourUploadBucket[] = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    label: hourLabel(hour),
    uploads: 0,
    avgViews: 0,
  }));
  const hourTotals = new Array<number>(24).fill(0);

  for (const item of dated) {
    const dayIndex = item.date.getUTCDay();
    const hourIndex = item.date.getUTCHours();
    dayMap[dayIndex].uploads += 1;
    dayMap[dayIndex].totalViews += item.views;
    hourMap[hourIndex].uploads += 1;
    hourTotals[hourIndex] += item.views;
  }

  for (const bucket of dayMap) {
    bucket.avgViews = bucket.uploads > 0 ? Math.round(bucket.totalViews / bucket.uploads) : 0;
  }
  for (let h = 0; h < 24; h += 1) {
    hourMap[h].avgViews = hourMap[h].uploads > 0 ? Math.round(hourTotals[h] / hourMap[h].uploads) : 0;
  }

  const last30dCount = dated.filter(
    (item) => (now.getTime() - item.date.getTime()) / 86_400_000 <= 30,
  ).length;

  let cadencePerWeek = 0;
  if (last30dCount > 0) {
    cadencePerWeek = Math.round(((last30dCount / 30) * 7) * 10) / 10;
  } else if (dated.length >= 2) {
    const timestamps = dated.map((d) => d.date.getTime());
    const spanWeeks = Math.max(1, (Math.max(...timestamps) - Math.min(...timestamps)) / (7 * 86_400_000));
    cadencePerWeek = Math.round((dated.length / spanWeeks) * 10) / 10;
  } else if (dated.length === 1) {
    cadencePerWeek = 1;
  }

  const activeDays = dayMap.filter((d) => d.uploads > 0);
  const bestDayBucket =
    activeDays.sort((a, b) => b.avgViews - a.avgViews || b.uploads - a.uploads)[0] ?? null;

  const activeHours = hourMap.filter((h) => h.uploads > 0);
  const bestHourBucket =
    activeHours.sort((a, b) => b.avgViews - a.avgViews || b.uploads - a.uploads)[0] ?? null;

  return {
    cadencePerWeek,
    bestDay: bestDayBucket?.day ?? null,
    bestHour: bestHourBucket?.hour ?? null,
    bestHourLabel: bestHourBucket ? bestHourBucket.label : null,
    dayBreakdown: dayMap,
    hourBreakdown: hourMap,
  };
}

export function inferVideoTopic(title: string): string {
  const classification = classifyKeyword(title);
  if (classification.category !== "Other") {
    const kw = primaryKeyword(title);
    if (kw && kw.split(" ").length <= 3) return titleCase(kw);
    return classification.category;
  }
  const kw = primaryKeyword(title);
  return kw ? titleCase(kw.split(" ").slice(0, 2).join(" ")) : "General";
}

export function analyzeChannelVideos(
  videos: Array<{
    url: string;
    title: string;
    thumbnail?: string | null;
    durationText?: string | null;
    views: number;
    viewsText?: string | null;
    uploadText?: string | null;
    uploadedAt: Date | string | null;
  }>,
  now = new Date(),
): {
  avgViews: number;
  videos: AnalyzedChannelVideo[];
  top7d: AnalyzedChannelVideo[];
  top30d: AnalyzedChannelVideo[];
  outliers: AnalyzedChannelVideo[];
} {
  const avgViews =
    videos.length > 0
      ? Math.max(1, Math.round(videos.reduce((sum, item) => sum + item.views, 0) / videos.length))
      : 0;

  const analyzed: AnalyzedChannelVideo[] = videos.map((video) => {
    const date =
      video.uploadedAt instanceof Date
        ? video.uploadedAt
        : video.uploadedAt
          ? new Date(video.uploadedAt)
          : null;
    const validDate = date && !Number.isNaN(date.getTime()) ? date : null;
    const ageDays = validDate
      ? Math.max(0.25, Math.round(((now.getTime() - validDate.getTime()) / 86_400_000) * 10) / 10)
      : 14;
    const viewsPerDay = Math.round((video.views / Math.max(ageDays, 0.5)) * 10) / 10;
    const outlierScore =
      avgViews > 0 ? Math.round((video.views / avgViews) * 100) / 100 : 1;

    return {
      url: video.url,
      title: video.title,
      thumbnail: video.thumbnail ?? null,
      durationText: video.durationText ?? null,
      views: video.views,
      viewsText: video.viewsText ?? null,
      uploadText: video.uploadText ?? null,
      uploadedAt: validDate ? validDate.toISOString() : null,
      ageDays,
      viewsPerDay,
      outlierScore,
      topic: inferVideoTopic(video.title),
      isLast7d: validDate ? ageDays <= 7.5 : false,
      isLast30d: validDate ? ageDays <= 30.5 : true,
    };
  });

  const top7d = analyzed
    .filter((video) => video.isLast7d)
    .sort((a, b) => b.views - a.views)
    .slice(0, 10);

  const top30d = analyzed
    .filter((video) => video.isLast30d)
    .sort((a, b) => b.views - a.views)
    .slice(0, 10);

  const outliers = analyzed
    .filter((video) => video.outlierScore >= 1.6)
    .sort((a, b) => b.outlierScore - a.outlierScore || b.views - a.views);

  return {
    avgViews,
    videos: analyzed,
    top7d,
    top30d,
    outliers,
  };
}

export function extractTopicPerformance(videos: AnalyzedChannelVideo[], channelAvgViews: number): TopicPerformance[] {
  const baseline = Math.max(1, channelAvgViews);
  const buckets = new Map<string, { count: number; totalViews: number }>();

  for (const video of videos) {
    const topic = video.topic || "General";
    const current = buckets.get(topic) ?? { count: 0, totalViews: 0 };
    current.count += 1;
    current.totalViews += video.views;
    buckets.set(topic, current);
  }

  return [...buckets.entries()]
    .map(([topic, stat]) => {
      const avgViews = Math.round(stat.totalViews / Math.max(1, stat.count));
      const multiplier = Math.round((avgViews / baseline) * 100) / 100;
      return {
        topic,
        videoCount: stat.count,
        avgViews,
        totalViews: stat.totalViews,
        multiplier,
      };
    })
    .sort((a, b) => b.avgViews - a.avgViews || b.videoCount - a.videoCount)
    .slice(0, 8);
}

export function computeGrowthDeltas(
  snapshots: Array<{ followers: number; totalViews: number; createdAt: Date | string }>,
  now = new Date(),
): GrowthDelta {
  if (snapshots.length === 0) {
    return {
      followers7d: 0,
      followers7dPct: 0,
      followers30d: 0,
      followers30dPct: 0,
      views7d: 0,
      views7dPct: 0,
      views30d: 0,
      views30dPct: 0,
    };
  }

  const sorted = [...snapshots]
    .map((s) => ({
      followers: s.followers,
      totalViews: s.totalViews,
      time: s.createdAt instanceof Date ? s.createdAt.getTime() : new Date(s.createdAt).getTime(),
    }))
    .sort((a, b) => a.time - b.time);

  const latest = sorted[sorted.length - 1];
  const target7d = now.getTime() - 7 * 86_400_000;
  const target30d = now.getTime() - 30 * 86_400_000;

  const findBaseline = (cutoff: number) => {
    const before = sorted.filter((s) => s.time <= cutoff);
    if (before.length > 0) return before[before.length - 1];
    return sorted[0];
  };

  const base7d = findBaseline(target7d);
  const base30d = findBaseline(target30d);

  const pct = (delta: number, base: number) =>
    base > 0 ? Math.round((delta / base) * 1000) / 10 : 0;

  const followers7d = latest.followers - base7d.followers;
  const followers30d = latest.followers - base30d.followers;
  const views7d = latest.totalViews - base7d.totalViews;
  const views30d = latest.totalViews - base30d.totalViews;

  return {
    followers7d,
    followers7dPct: pct(followers7d, base7d.followers),
    followers30d,
    followers30dPct: pct(followers30d, base30d.followers),
    views7d,
    views7dPct: pct(views7d, base7d.totalViews),
    views30d,
    views30dPct: pct(views30d, base30d.totalViews),
  };
}

export function buildMyChannelRecommendations(input: {
  channelName: string;
  avgViews: number;
  cadencePerWeek: number;
  bestDay: string | null;
  bestHourLabel: string | null;
  topTopics: TopicPerformance[];
  outliers: AnalyzedChannelVideo[];
  growth: GrowthDelta;
}): string[] {
  const recs: string[] = [];

  const winningTopic = input.topTopics.find((t) => t.multiplier >= 1.15) ?? input.topTopics[0];
  if (winningTopic) {
    recs.push(
      `Post more about "${winningTopic.topic}" — your ${winningTopic.videoCount} video${winningTopic.videoCount === 1 ? "" : "s"} on this topic average ${winningTopic.avgViews.toLocaleString("en-US")} views (${formatRatio(winningTopic.multiplier)} your channel baseline).`,
    );
  }

  if (input.bestDay && input.bestHourLabel) {
    recs.push(
      `Best time to upload: ${input.bestDay} around ${input.bestHourLabel}. Uploads in that window averaged the highest views per video on your channel.`,
    );
  } else if (input.bestDay) {
    recs.push(`Best day to upload: ${input.bestDay}, which outperforms your other publishing days.`);
  }

  if (input.outliers.length > 0) {
    const topOutlier = input.outliers[0];
    recs.push(
      `Replicate your top outlier "${topOutlier.title}" (${formatRatio(topOutlier.outlierScore)} channel average, ${topOutlier.views.toLocaleString("en-US")} views) with a part-two follow-up or a fresh angle on ${topOutlier.topic}.`,
    );
  }

  if (input.cadencePerWeek < 2.5) {
    recs.push(
      `Raise upload cadence from ${input.cadencePerWeek} to at least 3–4 videos/week. Rumble's category shelves reward channels with fresh uploads inside the last 24–48 hours.`,
    );
  } else {
    recs.push(
      `Your upload cadence (${input.cadencePerWeek}/week) is healthy. Focus on packaging the top 2 weekly uploads with Variant B backup titles in the A/B watchdog.`,
    );
  }

  const laggingTopic = [...input.topTopics].reverse().find((t) => t.multiplier < 0.75 && t.videoCount >= 1);
  if (laggingTopic && laggingTopic.topic !== winningTopic?.topic) {
    recs.push(
      `Trim or re-angle "${laggingTopic.topic}" uploads — they average ${laggingTopic.avgViews.toLocaleString("en-US")} views (${formatRatio(laggingTopic.multiplier)} baseline). Pair them with a stronger macro or high-CPM hook.`,
    );
  }

  return recs.slice(0, 5);
}

export function detectCompetitorAlerts(input: {
  channelName: string;
  channelUrl: string;
  avgViews: number;
  existingVideos: Map<string, { views: number; title: string }>;
  incomingVideos: Array<{ url: string; title: string; views: number; uploadedAt: Date | string | null }>;
  spikeMultiplier?: number;
}): DetectedAlert[] {
  const alerts: DetectedAlert[] = [];
  const spikeThreshold = clamp(input.spikeMultiplier ?? 2.2, 1.5, 10);
  const baseline = Math.max(500, input.avgViews);
  const hadPriorCatalog = input.existingVideos.size > 0;

  for (const video of input.incomingVideos) {
    const previous = input.existingVideos.get(video.url);
    const ratio = video.views / baseline;

    if (!previous && hadPriorCatalog) {
      alerts.push({
        type: "competitor_upload",
        severity: ratio >= spikeThreshold ? "warning" : "info",
        title: `New upload from ${input.channelName}`,
        message: `"${video.title}" just went live (${video.views.toLocaleString("en-US")} views).`,
        url: video.url,
        channelName: input.channelName,
      });
    }

    const wasBelowSpike = !previous || previous.views < baseline * spikeThreshold;
    if (video.views >= baseline * spikeThreshold && wasBelowSpike) {
      alerts.push({
        type: "competitor_spike",
        severity: "success",
        title: `View spike on ${input.channelName} (${formatRatio(ratio)})`,
        message: `"${video.title}" reached ${video.views.toLocaleString("en-US")} views (${formatRatio(ratio)} channel average).`,
        url: video.url,
        channelName: input.channelName,
      });
    }
  }

  return alerts;
}
