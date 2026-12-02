// Profanity density with extra weight on the first 60 seconds (advertisers
// weigh the opening most). Uses word-level timestamps when available.
import type { RiskFlagDraft, TimedWord, Transcript } from "@/lib/risk/types";

/** Strong words count 1.0; mild ones 0.3. Matching is on a normalized token (prefix match for strong stems). */
export const STRONG_STEMS = ["fuck", "motherfuck", "shit", "cunt", "cocksuck", "bullshit", "twat", "wanker", "dickhead", "pussy"];
export const MILD_WORDS = new Set(["damn", "goddamn", "hell", "ass", "asshole", "bitch", "bitches", "bastard", "crap", "piss", "pissed", "dick", "douche", "jackass", "bloody", "bollocks", "arse"]);

export const PROFANITY_RULES = {
  OPENING_SEC: 60,
  OPENING_WEIGHT: 2,
  /** Weighted hits in the first 60s at or above this -> WARNING. */
  OPENING_WARN: 2,
  /** Weighted hits per minute across the video. */
  DENSITY_WARN_PER_MIN: 3,
  DENSITY_INFO_PER_MIN: 1,
  /** Density flags need at least this many hits, so one word in a short clip isn't "frequent". */
  DENSITY_MIN_HITS: 3,
} as const;

export type ProfanityHit = { word: string; start: number; end: number; weight: number; strong: boolean };

export function normalizeToken(w: string): string {
  return w.toLowerCase().replace(/[^a-z*]/g, "");
}

export function profanityWeight(token: string): { weight: number; strong: boolean } {
  const t = normalizeToken(token);
  if (!t) return { weight: 0, strong: false };
  // Censored forms like f*** or s**t still count as strong.
  if (/^f\*+k?/.test(t) || /^s\*+t$/.test(t) || /^f\*{2,}/.test(t)) return { weight: 1, strong: true };
  if (STRONG_STEMS.some((s) => t.startsWith(s) || (s.length >= 5 && t.includes(s)))) return { weight: 1, strong: true };
  if (MILD_WORDS.has(t)) return { weight: 0.3, strong: false };
  return { weight: 0, strong: false };
}

export function wordsFromTranscript(t: Transcript | null): TimedWord[] {
  if (!t) return [];
  const words: TimedWord[] = [];
  for (const seg of t.segments) {
    if (seg.words?.length) words.push(...seg.words);
    else {
      // No word timestamps: spread the segment's words evenly over its span.
      const tokens = seg.text.split(/\s+/).filter(Boolean);
      const step = tokens.length ? (seg.end - seg.start) / tokens.length : 0;
      tokens.forEach((word, i) => words.push({ word, start: seg.start + i * step, end: seg.start + (i + 1) * step }));
    }
  }
  return words;
}

export type ProfanityStats = {
  hits: ProfanityHit[];
  totalWords: number;
  weightedTotal: number;
  openingWeighted: number;
  perMinute: number;
  /** (weighted hits, with the opening counted OPENING_WEIGHT x) per minute. */
  weightedDensity: number;
};

export function computeProfanityStats(words: TimedWord[], durationSec: number | null): ProfanityStats {
  const R = PROFANITY_RULES;
  const hits: ProfanityHit[] = [];
  for (const w of words) {
    const { weight, strong } = profanityWeight(w.word);
    if (weight > 0) hits.push({ word: w.word.trim(), start: w.start, end: w.end, weight, strong });
  }
  const weightedTotal = hits.reduce((a, h) => a + h.weight, 0);
  const openingWeighted = hits.filter((h) => h.start < R.OPENING_SEC).reduce((a, h) => a + h.weight, 0);
  const lastWord = words.length ? words[words.length - 1].end : 0;
  const minutes = Math.max(1, (durationSec && durationSec > 0 ? durationSec : lastWord) / 60);
  const weightedDensity = (weightedTotal + openingWeighted * (R.OPENING_WEIGHT - 1)) / minutes;
  return {
    hits,
    totalWords: words.length,
    weightedTotal: round2(weightedTotal),
    openingWeighted: round2(openingWeighted),
    perMinute: round2(weightedTotal / minutes),
    weightedDensity: round2(weightedDensity),
  };
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

function mask(word: string): string {
  const w = word.replace(/[^\w*]/g, "");
  return w.length <= 2 ? w : `${w[0]}${"*".repeat(w.length - 2)}${w[w.length - 1]}`;
}

export function profanityFlags(stats: ProfanityStats): RiskFlagDraft[] {
  const R = PROFANITY_RULES;
  const flags: RiskFlagDraft[] = [];
  const opening = stats.hits.filter((h) => h.start < R.OPENING_SEC);
  if (opening.length && (stats.openingWeighted >= R.OPENING_WARN || opening.some((h) => h.strong))) {
    flags.push({
      severity: "WARNING",
      category: "profanity",
      checkId: "profanity",
      title: "Profanity in the first 60 seconds",
      startSec: opening[0].start,
      endSec: opening[opening.length - 1].end,
      confidence: Math.min(0.95, 0.6 + 0.1 * opening.length),
      evidence: `${opening.length} word(s): ${opening.slice(0, 6).map((h) => `${mask(h.word)} @${Math.floor(h.start)}s`).join(", ")}`,
      remediation: "Bleep or cut these words, or move the hook so the first minute is clean. Advertisers weigh the opening most.",
    });
  }
  const later = stats.hits.filter((h) => h.start >= R.OPENING_SEC);
  if (stats.hits.length >= R.DENSITY_MIN_HITS && (stats.weightedDensity >= R.DENSITY_WARN_PER_MIN || stats.perMinute >= R.DENSITY_INFO_PER_MIN)) {
    const severe = stats.weightedDensity >= R.DENSITY_WARN_PER_MIN;
    flags.push({
      severity: severe ? "WARNING" : "INFO",
      category: "profanity",
      checkId: "profanity",
      title: severe ? "Heavy profanity across the video" : "Frequent profanity",
      startSec: null,
      endSec: null,
      confidence: severe ? 0.8 : 0.55,
      evidence: `${stats.hits.length} hits, ${stats.perMinute}/min (weighted ${stats.weightedDensity}/min with the opening x${R.OPENING_WEIGHT}).`,
    });
  }
  // Point flags for strong words after the opening so they are clickable in the table.
  for (const h of later.filter((x) => x.strong).slice(0, 25)) {
    flags.push({
      severity: "INFO",
      category: "profanity",
      checkId: "profanity",
      title: "Strong profanity",
      startSec: h.start,
      endSec: h.end,
      confidence: 0.7,
      evidence: mask(h.word),
    });
  }
  return flags;
}
