import { classifyKeyword } from "@/lib/scoring/classifier";
import { computeOpportunityScore, type ScoreBreakdown } from "@/lib/scoring/opportunity";
import { normalizeKeyword } from "@/lib/scrapers/keywords";
import { summarizeVideos, type ScrapedVideo } from "@/lib/scrapers/rumble-parse";
import { clamp } from "@/lib/utils";

const STOPWORDS = new Set(
  `a an the and or of for to in on with from by at as is are was were be been being it this that these those after before over into about than then so if but not no yes you your we our they their he she his her its will would can could should just more most some any new amid says said say report reports live update updates breaking exclusive opinion analysis watch why how what when where who vs versus via per has have had did does ep episode part full video rumble clip clips show`.split(
    /\s+/,
  ),
);

export type RelatedKeywordItem = {
  keyword: string;
  count: number;
  avgViews: number;
  score: number;
};

export type CompetitionLevel = "Low" | "Medium" | "High" | "Very High";

export type KeywordVideoSummary = {
  title: string;
  url: string;
  thumbnail: string | null;
  durationText: string | null;
  views: number;
  viewsText: string | null;
  uploadText: string | null;
  uploadedAt: string | null;
  ageHours: number | null;
  channelName: string | null;
  channelUrl: string | null;
  subscribers: number | null;
  outlierRatio: number | null;
  isLast24h: boolean;
  position: number;
};

export type KeywordAnalysis = {
  keyword: string;
  category: string;
  cpmTier: string;
  cpmMultiplier: number;
  resultCount: number;
  competitionScore: number;
  competitionLevel: CompetitionLevel;
  velocity: number;
  saturation24h: number;
  avgViews: number;
  medianViews: number;
  avgOutlierRatio: number;
  maxOutlierRatio: number;
  smallChannelWins: number;
  opportunityScore: number;
  scoreBreakdown: ScoreBreakdown;
  relatedKeywords: RelatedKeywordItem[];
  topVideos: KeywordVideoSummary[];
  recentVideos: KeywordVideoSummary[];
  supplyMode: string;
};

export function mineRelatedKeywords(
  seedKeyword: string,
  videos: Array<{ title: string; views: number; outlierRatio?: number | null }>,
  limit = 14,
): RelatedKeywordItem[] {
  const normalizedSeed = normalizeKeyword(seedKeyword);
  const seedTokens = new Set(normalizedSeed.split(" ").filter(Boolean));
  const baselineViews =
    videos.length > 0
      ? Math.max(1, videos.reduce((sum, item) => sum + item.views, 0) / videos.length)
      : 1000;

  type PhraseStat = {
    phrase: string;
    videoIndices: Set<number>;
    totalViews: number;
    maxOutlier: number;
  };
  const stats = new Map<string, PhraseStat>();

  videos.forEach((video, index) => {
    const tokens = normalizeKeyword(video.title)
      .split(" ")
      .filter((token) => token.length >= 3 && !STOPWORDS.has(token) && !/^\d+$/.test(token));

    const seenInTitle = new Set<string>();
    for (let size = 1; size <= 3; size += 1) {
      for (let i = 0; i <= tokens.length - size; i += 1) {
        const gram = tokens.slice(i, i + size);
        const phrase = gram.join(" ");
        if (phrase === normalizedSeed) continue;
        if (size === 1 && seedTokens.has(gram[0])) continue;
        if (phrase.length < 4) continue;
        seenInTitle.add(phrase);
      }
    }

    for (const phrase of seenInTitle) {
      let entry = stats.get(phrase);
      if (!entry) {
        entry = { phrase, videoIndices: new Set(), totalViews: 0, maxOutlier: 0 };
        stats.set(phrase, entry);
      }
      entry.videoIndices.add(index);
      entry.totalViews += video.views;
      if (video.outlierRatio && Number.isFinite(video.outlierRatio)) {
        entry.maxOutlier = Math.max(entry.maxOutlier, video.outlierRatio);
      }
    }
  });

  const candidates: RelatedKeywordItem[] = [];
  for (const entry of stats.values()) {
    const count = entry.videoIndices.size;
    const avgViews = Math.round(entry.totalViews / Math.max(1, count));
    const wordBonus = entry.phrase.includes(" ") ? 14 : 0;
    const freqPart = Math.min(46, count * 14);
    const perfRatio = avgViews / baselineViews;
    const perfPart = clamp(Math.log2(perfRatio + 0.5) * 20 + 18, 4, 40);
    const score = Math.round(clamp(freqPart + perfPart + wordBonus, 12, 99));
    candidates.push({
      keyword: entry.phrase,
      count,
      avgViews,
      score,
    });
  }

  candidates.sort((a, b) => b.count - a.count || b.score - a.score || b.avgViews - a.avgViews);

  const deduped: RelatedKeywordItem[] = [];
  for (const item of candidates) {
    if (deduped.length >= limit) break;
    const redundant = deduped.some(
      (existing) =>
        existing.count === item.count &&
        (` ${existing.keyword} `.includes(` ${item.keyword} `) ||
          ` ${item.keyword} `.includes(` ${existing.keyword} `)),
    );
    if (!redundant) deduped.push(item);
  }
  return deduped;
}

export function computeCompetitionMetrics(
  videos: ScrapedVideo[],
  rawResultCount?: number,
): {
  resultCount: number;
  competitionScore: number;
  competitionLevel: CompetitionLevel;
} {
  const resultCount = Math.max(videos.length, rawResultCount ?? videos.length);
  const saturation24h = videos.filter((video) => video.isLast24h).length;
  const knownSubs = videos
    .map((video) => video.subscribers)
    .filter((subs): subs is number => subs !== null && subs !== undefined && subs > 0);
  const avgSubs = knownSubs.length
    ? knownSubs.reduce((sum, value) => sum + value, 0) / knownSubs.length
    : 20_000;
  const smallWins = videos.filter(
    (video) => video.subscribers !== null && video.subscribers < 25_000 && (video.outlierRatio ?? 0) >= 2.5,
  ).length;

  const saturationPart = clamp(saturation24h * 9, 0, 52);
  const incumbentPart = clamp(Math.log10(Math.max(avgSubs, 100)) * 10 - 15, 5, 35);
  const densityPart = clamp(Math.log10(Math.max(resultCount, 1)) * 6, 0, 18);
  const smallChannelRelief = Math.min(18, smallWins * 6);

  const competitionScore = Math.round(
    clamp(saturationPart + incumbentPart + densityPart - smallChannelRelief, 5, 98),
  );
  const competitionLevel: CompetitionLevel =
    competitionScore >= 75
      ? "Very High"
      : competitionScore >= 52
        ? "High"
        : competitionScore >= 30
          ? "Medium"
          : "Low";

  return { resultCount, competitionScore, competitionLevel };
}

function serializeVideo(video: ScrapedVideo, now: Date): KeywordVideoSummary {
  const uploadedAt = video.uploadedAt ? new Date(video.uploadedAt) : null;
  const ageHours = uploadedAt
    ? Math.max(0, Math.round(((now.getTime() - uploadedAt.getTime()) / 3_600_000) * 10) / 10)
    : null;
  return {
    title: video.title,
    url: video.url,
    thumbnail: video.thumbnail ?? null,
    durationText: video.durationText ?? null,
    views: video.views,
    viewsText: video.viewsText ?? null,
    uploadText: video.uploadText ?? null,
    uploadedAt: uploadedAt ? uploadedAt.toISOString() : null,
    ageHours,
    channelName: video.channelName ?? null,
    channelUrl: video.channelUrl ?? null,
    subscribers: video.subscribers ?? null,
    outlierRatio: video.outlierRatio ?? null,
    isLast24h: video.isLast24h,
    position: video.position,
  };
}

export function buildKeywordAnalysis(input: {
  keyword: string;
  videos: ScrapedVideo[];
  velocity?: number;
  categoryHint?: string;
  rawResultCount?: number;
  supplyMode?: string;
  now?: Date;
}): KeywordAnalysis {
  const now = input.now ?? new Date();
  const cleanKeyword = normalizeKeyword(input.keyword) || input.keyword.trim().toLowerCase();
  const metrics = summarizeVideos(input.videos);
  const classification = classifyKeyword(cleanKeyword, input.categoryHint);

  const inferredVelocity =
    input.velocity !== undefined && input.velocity > 0
      ? input.velocity
      : clamp(
          38 +
            metrics.saturation24h * 6 +
            Math.min(28, Math.log10(Math.max(metrics.avgViews, 10) + 1) * 8),
          20,
          95,
        );

  const opportunity = computeOpportunityScore({
    velocity: inferredVelocity,
    avgOutlier: metrics.avgOutlierRatio,
    maxOutlier: metrics.maxOutlierRatio,
    saturation24h: metrics.saturation24h,
    cpmMultiplier: classification.cpmMultiplier,
    smallChannelWins: metrics.smallChannelWins,
    appliedTier: classification.cpmTier,
  });

  const competition = computeCompetitionMetrics(input.videos, input.rawResultCount);
  const relatedKeywords = mineRelatedKeywords(cleanKeyword, input.videos, 15);
  const serialized = input.videos.map((video) => serializeVideo(video, now));

  const topVideos = [...serialized].sort((a, b) => b.views - a.views).slice(0, 12);
  const recentVideos = [...serialized]
    .sort((a, b) => {
      if (a.ageHours !== null && b.ageHours !== null) return a.ageHours - b.ageHours;
      if (a.ageHours !== null) return -1;
      if (b.ageHours !== null) return 1;
      return a.position - b.position;
    })
    .slice(0, 12);

  return {
    keyword: cleanKeyword,
    category: classification.category,
    cpmTier: classification.cpmTier,
    cpmMultiplier: classification.cpmMultiplier,
    resultCount: competition.resultCount,
    competitionScore: competition.competitionScore,
    competitionLevel: competition.competitionLevel,
    velocity: Math.round(inferredVelocity),
    saturation24h: metrics.saturation24h,
    avgViews: Math.round(metrics.avgViews),
    medianViews: Math.round(metrics.medianViews),
    avgOutlierRatio: Math.round(metrics.avgOutlierRatio * 100) / 100,
    maxOutlierRatio: Math.round(metrics.maxOutlierRatio * 100) / 100,
    smallChannelWins: metrics.smallChannelWins,
    opportunityScore: opportunity.score,
    scoreBreakdown: opportunity.breakdown,
    relatedKeywords,
    topVideos,
    recentVideos,
    supplyMode: input.supplyMode ?? "live",
  };
}
