// Copyright signals from on-screen text (OCR): network / league logos,
// stock-footage watermarks, and copyright notices.
import type { RiskFlagDraft, TextSpan } from "@/lib/risk/types";
import { escapeRegex } from "@/lib/risk/rules/text";

export const STOCK_WATERMARKS = [
  "shutterstock", "getty images", "gettyimages", "istock", "istockphoto", "adobe stock", "alamy", "pond5",
  "storyblocks", "videoblocks", "dreamstime", "depositphotos", "123rf", "envato", "artgrid", "motion array", "vecteezy",
];

export const BROADCAST_MARKS = [
  "cnn", "fox news", "foxnews", "msnbc", "abc news", "cbs news", "nbc news", "cnbc", "bbc", "sky news", "newsmax", "oann",
  "c-span", "al jazeera", "reuters", "associated press", "bloomberg", "espn", "fox sports", "nfl", "nba", "mlb", "nhl", "ufc",
  "fifa", "premier league", "wwe", "hbo", "netflix", "disney", "paramount", "warner bros", "universal pictures", "amazon prime",
  "hulu", "tnt", "tbs",
];

/** Live-sports scoreboards and news chyrons. */
const BROADCAST_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\b(?:1st|2nd|3rd|4th)\s*(?:qtr|quarter|half|period)\b/i, label: "sports scoreboard" },
  { re: /\b(?:breaking news|live coverage|developing story)\b/i, label: "news chyron" },
];

const COPYRIGHT_NOTICE = /(?:©|\(c\)\s*\d{4}|\bcopyright\s+\d{4}|\ball rights reserved\b)/i;

export const VISUAL_RULES = {
  /** A broadcast mark on screen for at least this long -> WARNING; shorter -> INFO (fair-use review). */
  BROADCAST_WARN_SEC: 6,
  /** ...and this long, essentially an unedited clip -> CRITICAL. */
  BROADCAST_CRITICAL_SEC: 45,
} as const;

function matchTerm(text: string, terms: string[]): string | null {
  const lower = text.toLowerCase();
  for (const t of terms) {
    if (new RegExp(`(?:^|[^a-z])${escapeRegex(t)}(?:[^a-z]|$)`).test(lower)) return t;
  }
  return null;
}

type Run = { term: string; start: number; end: number; samples: string[] };

/** Merge OCR spans that mention the same mark within a few seconds into one run. */
function runsFor(spans: TextSpan[], find: (s: string) => string | null, joinGapSec: number): Run[] {
  const runs: Run[] = [];
  const open = new Map<string, Run>();
  for (const s of [...spans].sort((a, b) => (a.start ?? 0) - (b.start ?? 0))) {
    if (s.start === null) continue;
    const term = find(s.text);
    if (!term) continue;
    const end = s.end ?? s.start;
    const prev = open.get(term);
    if (prev && s.start - prev.end <= joinGapSec) {
      prev.end = Math.max(prev.end, end);
      if (prev.samples.length < 3 && !prev.samples.includes(s.text)) prev.samples.push(s.text);
      continue;
    }
    const run = { term, start: s.start, end, samples: [s.text] };
    open.set(term, run);
    runs.push(run);
  }
  return runs;
}

export function screenTextFlags(spans: TextSpan[], intervalSec: number): RiskFlagDraft[] {
  const ocr = spans.filter((s) => s.source === "ocr");
  const flags: RiskFlagDraft[] = [];
  const gap = intervalSec * 2 + 0.01;

  for (const r of runsFor(ocr, (t) => matchTerm(t, STOCK_WATERMARKS), gap)) {
    flags.push({
      severity: "CRITICAL",
      category: "copyright_stock",
      checkId: "screen_text",
      title: `Stock-footage watermark: ${r.term}`,
      startSec: r.start,
      endSec: r.end,
      confidence: 0.85,
      evidence: r.samples.join(" | ").slice(0, 300),
    });
  }

  const broadcastFind = (t: string) => {
    const mark = matchTerm(t, BROADCAST_MARKS);
    if (mark) return mark;
    return BROADCAST_PATTERNS.find((p) => p.re.test(t))?.label ?? null;
  };
  for (const r of runsFor(ocr, broadcastFind, gap)) {
    const dur = r.end - r.start;
    const severity = dur >= VISUAL_RULES.BROADCAST_CRITICAL_SEC ? "CRITICAL" : dur >= VISUAL_RULES.BROADCAST_WARN_SEC ? "WARNING" : "INFO";
    flags.push({
      severity,
      category: "copyright_broadcast",
      checkId: "screen_text",
      title:
        severity === "CRITICAL"
          ? `Long unedited ${r.term.toUpperCase()} broadcast clip (${Math.round(dur)}s)`
          : severity === "WARNING"
            ? `${r.term.toUpperCase()} broadcast footage (${Math.round(dur)}s)`
            : `${r.term.toUpperCase()} logo on screen (borderline fair use)`,
      startSec: r.start,
      endSec: r.end,
      confidence: severity === "CRITICAL" ? 0.7 : 0.6,
      evidence: r.samples.join(" | ").slice(0, 300),
    });
  }

  for (const r of runsFor(ocr, (t) => (COPYRIGHT_NOTICE.test(t) ? "copyright notice" : null), gap)) {
    flags.push({
      severity: "INFO",
      category: "copyright_broadcast",
      checkId: "screen_text",
      title: "Copyright notice on screen",
      startSec: r.start,
      endSec: r.end,
      confidence: 0.5,
      evidence: r.samples.join(" | ").slice(0, 300),
      remediation: "A © notice usually means third-party footage. Make sure you have the right to use it, or keep it short with commentary.",
    });
  }
  return flags;
}

/** NudeNet labels (v3). EXPOSED genitalia/anus -> explicit; exposed breasts/buttocks -> nudity; covered -> suggestive. */
export const NSFW_EXPLICIT = new Set(["FEMALE_GENITALIA_EXPOSED", "MALE_GENITALIA_EXPOSED", "ANUS_EXPOSED"]);
export const NSFW_NUDITY = new Set(["FEMALE_BREAST_EXPOSED", "BUTTOCKS_EXPOSED"]);
export const NSFW_SUGGESTIVE = new Set(["FEMALE_BREAST_COVERED", "BUTTOCKS_COVERED", "FEMALE_GENITALIA_COVERED"]);

export type NsfwFrame = {
  index: number;
  timeSec: number | null;
  /** "frame" or "thumbnail" */
  kind: "frame" | "thumbnail";
  detections: Array<{ label: string; score: number }>;
};

export function nsfwFlags(frames: NsfwFrame[], intervalSec: number): RiskFlagDraft[] {
  const flags: RiskFlagDraft[] = [];
  for (const f of frames) {
    let best: { severity: RiskFlagDraft["severity"]; label: string; score: number } | null = null;
    for (const d of f.detections) {
      const tier = NSFW_EXPLICIT.has(d.label) && d.score >= 0.45
        ? "CRITICAL"
        : NSFW_NUDITY.has(d.label) && d.score >= 0.5
          ? "CRITICAL"
          : NSFW_SUGGESTIVE.has(d.label) && d.score >= 0.6
            ? "WARNING"
            : null;
      if (!tier) continue;
      const rank = tier === "CRITICAL" ? 2 : 1;
      const bestRank = best ? (best.severity === "CRITICAL" ? 2 : 1) : 0;
      if (!best || rank > bestRank || (rank === bestRank && d.score > best.score)) best = { severity: tier, label: d.label, score: d.score };
    }
    if (!best) continue;
    const isThumb = f.kind === "thumbnail";
    flags.push({
      severity: best.severity,
      category: "nudity_sexual",
      checkId: "nsfw",
      title: isThumb
        ? best.severity === "CRITICAL" ? "Nudity in the thumbnail" : "Suggestive thumbnail"
        : best.severity === "CRITICAL" ? "Nudity / sexual content" : "Suggestive content",
      startSec: isThumb ? null : f.timeSec,
      endSec: isThumb ? null : (f.timeSec ?? 0) + intervalSec,
      confidence: best.score,
      evidence: `${best.label.toLowerCase().replace(/_/g, " ")} (${Math.round(best.score * 100)}%)`,
      remediation: isThumb ? "Pick a different thumbnail frame or crop/blur it; thumbnails are reviewed on their own." : undefined,
    });
  }
  return flags;
}
