// Best Upload Time analysis. Pure: no network, no database, no clock unless `now` is omitted.
//
// Rumble does not publish audience-activity data, so this estimates good upload
// slots from how public videos performed relative to their own channel's norm,
// grouped by the UTC day-of-week and hour they were published.
import { slotOf } from "@/lib/timing/zones";

export type TimingSource = "competitor" | "keyword" | "mine";
export type TimingScope = "all" | "competitors" | "keywords" | "mine";
export type Confidence = "insufficient" | "low" | "medium" | "high";
export type ScoreMethod = "early-velocity" | "outlier-age";

export type ViewObservation = { capturedAt: Date; views: number };

export type TimingVideo = {
  url: string;
  channelKey: string;
  channelName: string | null;
  sources: TimingSource[];
  niches: string[];
  publishedAt: Date;
  /** false when only a "3 days ago" style label was available, so the hour is unknown. */
  precise: boolean;
  observations: ViewObservation[];
};

export type AnalyzeOptions = {
  now?: Date;
  scope?: TimingScope;
  niche?: string | null;
  channelKeys?: string[] | null;
  /** Minimum videos in a slot before it can be recommended. */
  minSample?: number;
  /** Videos younger than this (and without an early snapshot) are skipped. */
  minAgeHours?: number;
  /** Ignore videos published longer ago than this. */
  maxAgeDays?: number;
  /** My-channel uploads needed before they get extra weight. */
  myWeightThreshold?: number;
  myWeight?: number;
  topN?: number;
};

export type SlotCell = {
  slot: number; // UTC hour-of-week, utcDay * 24 + utcHour
  n: number; // videos in the slot
  weight: number;
  channels: number;
  median: number | null; // weighted median performance index (1 = channel-typical)
  score: number | null; // median shrunk toward 1 for small samples
  liftPct: number | null; // (score - 1) * 100
  confidence: Confidence;
  earlyCount: number;
  fallbackCount: number;
  method: ScoreMethod | "mixed" | null;
};

export type TimingTotals = {
  videos: number;
  analyzed: number;
  skippedImprecise: number;
  skippedTooYoung: number;
  skippedNoBaseline: number;
  channels: number;
  bySource: Record<TimingSource, number>;
  myUploads: number;
  earlyVelocity: number;
  outlierAge: number;
};

export type TimingAnalysis = {
  enough: boolean;
  cells: SlotCell[]; // always 168 entries
  topSlots: SlotCell[];
  totals: TimingTotals;
  myWeightApplied: boolean;
  minSample: number;
  guidance: string[];
};

export const EARLY_MIN_HOURS = 2;
export const EARLY_MAX_HOURS = 48;
const CHANNEL_BASELINE_MIN = 3;
const SHRINK_K = 2;

const HOUR_MS = 60 * 60 * 1000;

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function weightedMedian(items: Array<{ value: number; weight: number }>): number | null {
  const list = items.filter((i) => Number.isFinite(i.value) && i.weight > 0).sort((a, b) => a.value - b.value);
  if (list.length === 0) return null;
  const total = list.reduce((sum, i) => sum + i.weight, 0);
  let acc = 0;
  for (let i = 0; i < list.length; i += 1) {
    acc += list[i].weight;
    if (acc > total / 2) return list[i].value;
    if (acc === total / 2) return (list[i].value + list[i + 1].value) / 2;
  }
  return list[list.length - 1].value;
}

export function confidenceFor(n: number, channels: number, minSample: number, scope: TimingScope): Confidence {
  if (n < minSample) return "insufficient";
  let level: Confidence = n >= 12 ? "high" : n >= 6 ? "medium" : "low";
  // One channel dominating a slot is a weaker signal unless we are only looking at my channel.
  if (scope !== "mine" && channels < 2 && level !== "low") level = level === "high" ? "medium" : "low";
  return level;
}

/**
 * Decide whether a scraped publish time carries a real hour.
 * - "2 hours ago" / "35 minutes ago": precise to about an hour.
 * - Rumble's `time[datetime]` attribute is an ISO string with whole seconds, so it parses with 0 ms.
 * - A "3 days ago" label alone is turned into scrape-time minus 3 days, which carries the scrape's
 *   milliseconds and says nothing about the real hour, so it is imprecise.
 * - A bare date ("Nov 3, 2026") parses to midnight, which is also imprecise.
 */
export function isPrecisePublishTime(publishedAt: Date | null | undefined, uploadText?: string | null): boolean {
  if (!publishedAt || Number.isNaN(publishedAt.getTime())) return false;
  const text = (uploadText ?? "").toLowerCase();
  if (/\b(second|minute|hour)s?\s+ago\b|just now|moments ago|an? (hour|minute) ago/.test(text)) return true;
  if (publishedAt.getUTCMilliseconds() !== 0) return false;
  const midnight =
    publishedAt.getUTCHours() === 0 && publishedAt.getUTCMinutes() === 0 && publishedAt.getUTCSeconds() === 0;
  return !midnight;
}

type Scored = {
  video: TimingVideo;
  slot: number;
  method: ScoreMethod;
  raw: number;
  weight: number;
  index: number;
};

function inScope(video: TimingVideo, scope: TimingScope): boolean {
  if (scope === "all") return true;
  if (scope === "mine") return video.sources.includes("mine");
  if (scope === "competitors") return video.sources.includes("competitor");
  return video.sources.includes("keyword");
}

function matchesNiche(video: TimingVideo, niche: string): boolean {
  const needle = niche.trim().toLowerCase();
  if (!needle) return true;
  return video.niches.some((n) => n.toLowerCase().includes(needle) || needle.includes(n.toLowerCase()));
}

export function emptyCells(): SlotCell[] {
  return Array.from({ length: 168 }, (_, slot) => ({
    slot,
    n: 0,
    weight: 0,
    channels: 0,
    median: null,
    score: null,
    liftPct: null,
    confidence: "insufficient" as Confidence,
    earlyCount: 0,
    fallbackCount: 0,
    method: null,
  }));
}

export function analyzeUploadTiming(videos: TimingVideo[], options: AnalyzeOptions = {}): TimingAnalysis {
  const now = options.now ?? new Date();
  const scope = options.scope ?? "all";
  const minSample = Math.max(1, options.minSample ?? 3);
  const minAgeHours = options.minAgeHours ?? 24;
  const maxAgeDays = options.maxAgeDays ?? 365;
  const myWeightThreshold = options.myWeightThreshold ?? 10;
  const myWeight = options.myWeight ?? 2;
  const topN = Math.min(5, Math.max(3, options.topN ?? 5));
  const channelFilter = options.channelKeys && options.channelKeys.length > 0 ? new Set(options.channelKeys) : null;

  const totals: TimingTotals = {
    videos: 0,
    analyzed: 0,
    skippedImprecise: 0,
    skippedTooYoung: 0,
    skippedNoBaseline: 0,
    channels: 0,
    bySource: { competitor: 0, keyword: 0, mine: 0 },
    myUploads: 0,
    earlyVelocity: 0,
    outlierAge: 0,
  };

  // 1. Filter.
  const filtered = videos.filter((video) => {
    if (!video.publishedAt || Number.isNaN(video.publishedAt.getTime())) return false;
    if (video.publishedAt.getTime() > now.getTime()) return false;
    if (now.getTime() - video.publishedAt.getTime() > maxAgeDays * 24 * HOUR_MS) return false;
    if (!inScope(video, scope)) return false;
    if (options.niche && !matchesNiche(video, options.niche)) return false;
    if (channelFilter && !channelFilter.has(video.channelKey) && !(scope !== "competitors" && video.sources.includes("mine"))) return false;
    return true;
  });
  totals.videos = filtered.length;
  for (const v of filtered) for (const s of new Set(v.sources)) totals.bySource[s] += 1;
  totals.myUploads = filtered.filter((v) => v.sources.includes("mine")).length;
  const myWeightApplied = scope !== "mine" && totals.myUploads >= myWeightThreshold && totals.myUploads < filtered.length;

  // 2. Raw per-video metric.
  const candidates: Array<Omit<Scored, "index">> = [];
  for (const video of filtered) {
    if (!video.precise) {
      totals.skippedImprecise += 1;
      continue;
    }
    const published = video.publishedAt.getTime();
    const obs = video.observations
      .filter((o) => Number.isFinite(o.views) && o.views >= 0 && o.capturedAt.getTime() >= published)
      .sort((a, b) => a.capturedAt.getTime() - b.capturedAt.getTime());
    if (obs.length === 0) {
      totals.skippedTooYoung += 1;
      continue;
    }
    const weight = myWeightApplied && video.sources.includes("mine") ? myWeight : 1;
    const early = [...obs].reverse().find((o) => {
      const age = (o.capturedAt.getTime() - published) / HOUR_MS;
      return age >= EARLY_MIN_HOURS && age <= EARLY_MAX_HOURS;
    });
    if (early) {
      const age = (early.capturedAt.getTime() - published) / HOUR_MS;
      candidates.push({ video, slot: slotOf(video.publishedAt), method: "early-velocity", raw: early.views / age, weight });
      continue;
    }
    const latest = obs[obs.length - 1];
    const age = (latest.capturedAt.getTime() - published) / HOUR_MS;
    if (age < minAgeHours) {
      totals.skippedTooYoung += 1;
      continue;
    }
    // Views normalized by age: older videos keep collecting views, roughly logarithmically.
    candidates.push({ video, slot: slotOf(video.publishedAt), method: "outlier-age", raw: latest.views / Math.log1p(age), weight });
  }

  // 3. Normalize each video against its own channel (fallback: the whole filtered set).
  const baselines = new Map<string, number | null>();
  const globalBaseline: Record<ScoreMethod, number | null> = {
    "early-velocity": median(candidates.filter((c) => c.method === "early-velocity").map((c) => c.raw)),
    "outlier-age": median(candidates.filter((c) => c.method === "outlier-age").map((c) => c.raw)),
  };
  const baselineFor = (channelKey: string, method: ScoreMethod): number | null => {
    const key = `${method}::${channelKey}`;
    if (!baselines.has(key)) {
      const values = candidates.filter((c) => c.method === method && c.video.channelKey === channelKey).map((c) => c.raw);
      baselines.set(key, values.length >= CHANNEL_BASELINE_MIN ? median(values) : null);
    }
    return baselines.get(key) ?? globalBaseline[method];
  };

  const scored: Scored[] = [];
  for (const c of candidates) {
    const base = baselineFor(c.video.channelKey, c.method);
    if (!base || base <= 0) {
      totals.skippedNoBaseline += 1;
      continue;
    }
    scored.push({ ...c, index: c.raw / base });
  }
  totals.analyzed = scored.length;
  totals.channels = new Set(scored.map((s) => s.video.channelKey)).size;
  totals.earlyVelocity = scored.filter((s) => s.method === "early-velocity").length;
  totals.outlierAge = scored.filter((s) => s.method === "outlier-age").length;

  // 4. Bucket by UTC hour-of-week.
  const cells = emptyCells();
  const groups = new Map<number, Scored[]>();
  for (const s of scored) {
    const list = groups.get(s.slot) ?? [];
    list.push(s);
    groups.set(s.slot, list);
  }
  for (const [slot, list] of groups) {
    const cell = cells[slot];
    cell.n = list.length;
    cell.weight = list.reduce((sum, s) => sum + s.weight, 0);
    cell.channels = new Set(list.map((s) => s.video.channelKey)).size;
    cell.earlyCount = list.filter((s) => s.method === "early-velocity").length;
    cell.fallbackCount = list.length - cell.earlyCount;
    cell.method = cell.earlyCount && cell.fallbackCount ? "mixed" : cell.earlyCount ? "early-velocity" : "outlier-age";
    cell.median = weightedMedian(list.map((s) => ({ value: s.index, weight: s.weight })));
    if (cell.median !== null) {
      cell.score = (cell.weight * cell.median + SHRINK_K * 1) / (cell.weight + SHRINK_K);
      cell.liftPct = Math.round((cell.score - 1) * 1000) / 10;
    }
    cell.confidence = confidenceFor(cell.n, cell.channels, minSample, scope);
  }

  // 5. Top slots: eligible cells at or above a typical video, best score first,
  //    avoiding neighbours of an already-picked slot. Below-typical slots are never recommended.
  const eligible = cells
    .filter((c) => c.confidence !== "insufficient" && c.score !== null && c.score >= 1)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || b.n - a.n || a.slot - b.slot);
  const topSlots: SlotCell[] = [];
  for (const cell of eligible) {
    if (topSlots.length >= topN) break;
    const near = topSlots.some((p) => {
      const d = Math.abs(p.slot - cell.slot);
      return Math.min(d, 168 - d) <= 1;
    });
    if (!near) topSlots.push(cell);
  }

  const enough = topSlots.length > 0;
  return {
    enough,
    cells,
    topSlots,
    totals,
    myWeightApplied,
    minSample,
    guidance: buildGuidance(totals, scope, enough, myWeightThreshold),
  };
}

export function buildGuidance(totals: TimingTotals, scope: TimingScope, enough: boolean, myWeightThreshold = 10): string[] {
  const tips: string[] = [];
  if (totals.videos === 0) {
    if (scope === "mine") tips.push("Save your Rumble channel URL on /my-channel and sync it so your uploads are imported.");
    else {
      tips.push("Track 3–5 competitor channels in your niche on /competitors (they are rescanned every 6 hours).");
      tips.push("Run a keyword scan on /keywords for your niche so its top and recent videos are stored.");
    }
    return tips;
  }
  if (!enough) {
    tips.push("Not enough videos share the same upload hour yet, or no hour beats a typical video. More scans fill in the heatmap.");
  }
  if (scope !== "mine" && totals.bySource.competitor === 0) {
    tips.push("Track competitors on /competitors. Their full upload history is the strongest timing signal.");
  }
  if (scope !== "mine" && totals.bySource.keyword === 0) {
    tips.push("Run a keyword scan on /keywords to add search-result videos for this niche.");
  }
  if (totals.skippedImprecise > totals.analyzed && totals.skippedImprecise > 0) {
    tips.push(
      `${totals.skippedImprecise} videos only showed a "days ago" label without an exact time, so their hour is unknown and they were skipped.`,
    );
  }
  if (totals.earlyVelocity === 0) {
    tips.push("Keep the worker running. Repeat scans record view snapshots, which lets the first-48-hour speed score replace the rougher age-based estimate.");
  }
  if (scope !== "mine" && totals.myUploads > 0 && totals.myUploads < myWeightThreshold) {
    tips.push(`Your own uploads count extra once you have ${myWeightThreshold}+ (you have ${totals.myUploads}).`);
  }
  return tips;
}
