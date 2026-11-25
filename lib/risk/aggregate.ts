// Risk aggregator: merge overlapping flags, attach remediation tips, compute the
// Channel Safety Score (0-100). Pure functions, unit-tested in aggregate.test.ts.
import { remediationFor } from "@/lib/risk/remediation";
import {
  clamp01,
  type CheckResult,
  type RiskFlagDraft,
  type RiskFlagFinal,
  type Severity,
} from "@/lib/risk/types";

/**
 * Scoring weights (documented in docs/risk-scanner.md):
 * - Each flag costs BASE_PENALTY[severity] x confidence points.
 * - Within one category, the n-th flag (sorted by cost) is multiplied by
 *   CATEGORY_DECAY^(n-1), so 20 profanity hits don't outweigh one DMCA match.
 * - Any CRITICAL flag with confidence >= CRITICAL_CAP_CONFIDENCE caps the score
 *   at CRITICAL_CAP (a single likely strike means "don't upload as-is").
 * - score = clamp(round(100 - total penalty), 0, 100).
 */
export const SCORE_WEIGHTS = {
  BASE_PENALTY: { CRITICAL: 30, WARNING: 10, INFO: 2 } as Record<Severity, number>,
  CATEGORY_DECAY: 0.6,
  CRITICAL_CAP: 49,
  CRITICAL_CAP_CONFIDENCE: 0.75,
  /** Two flags of the same category/severity/check merge when their gap is at most this many seconds. */
  MERGE_GAP_SEC: 2,
} as const;

export const SEVERITY_RANK: Record<Severity, number> = { CRITICAL: 3, WARNING: 2, INFO: 1 };

export type Verdict = "safe" | "review" | "high_risk" | "do_not_upload";

export function verdictFor(score: number, criticalCount: number): Verdict {
  if (criticalCount > 0 && score < 50) return "do_not_upload";
  if (score >= 85) return "safe";
  if (score >= 60) return "review";
  if (score >= 40) return "high_risk";
  return "do_not_upload";
}

export const VERDICT_LABEL: Record<Verdict, string> = {
  safe: "Looks safe to upload",
  review: "Review the flags before uploading",
  high_risk: "High risk: fix the flags first",
  do_not_upload: "Do not upload as-is",
};

function joinEvidence(a: string, b: string): string {
  if (!b || a.includes(b)) return a;
  if (!a) return b;
  const joined = `${a} | ${b}`;
  return joined.length > 600 ? `${joined.slice(0, 597)}...` : joined;
}

/** Merge overlapping / adjacent flags with the same severity, category and check. */
export function mergeFlags(drafts: RiskFlagDraft[], gapSec: number = SCORE_WEIGHTS.MERGE_GAP_SEC): RiskFlagFinal[] {
  const timed: RiskFlagDraft[] = [];
  const untimed = new Map<string, RiskFlagDraft>();
  for (const raw of drafts) {
    const d: RiskFlagDraft = { ...raw, confidence: clamp01(raw.confidence) };
    if (d.startSec === null || !Number.isFinite(d.startSec)) {
      // Untimed (metadata / whole-video) flags dedupe on category + title.
      const key = `${d.severity}|${d.category}|${d.checkId}|${d.title}`;
      const prev = untimed.get(key);
      if (prev) {
        prev.confidence = Math.max(prev.confidence, d.confidence);
        prev.evidence = joinEvidence(prev.evidence, d.evidence);
      } else untimed.set(key, { ...d, startSec: null, endSec: null });
      continue;
    }
    const start = Math.max(0, d.startSec);
    const end = d.endSec !== null && Number.isFinite(d.endSec) ? Math.max(start, d.endSec) : start;
    timed.push({ ...d, startSec: start, endSec: end });
  }

  timed.sort((a, b) => (a.startSec! - b.startSec!) || (a.endSec! - b.endSec!));
  const merged: RiskFlagDraft[] = [];
  const open = new Map<string, RiskFlagDraft>();
  for (const d of timed) {
    const key = `${d.severity}|${d.category}|${d.checkId}`;
    const prev = open.get(key);
    if (prev && d.startSec! <= (prev.endSec ?? prev.startSec!) + gapSec) {
      prev.endSec = Math.max(prev.endSec ?? prev.startSec!, d.endSec!);
      prev.confidence = Math.max(prev.confidence, d.confidence);
      prev.evidence = joinEvidence(prev.evidence, d.evidence);
      if (!prev.remediation && d.remediation) prev.remediation = d.remediation;
      continue;
    }
    const copy = { ...d };
    open.set(key, copy);
    merged.push(copy);
  }

  const all = [...merged, ...untimed.values()].map<RiskFlagFinal>((d) => ({
    ...d,
    confidence: Math.round(d.confidence * 100) / 100,
    remediation: d.remediation || remediationFor(d.category, d.severity),
  }));
  return all.sort((a, b) => {
    const sa = a.startSec ?? -1;
    const sb = b.startSec ?? -1;
    if (sa !== sb) return sa - sb;
    return SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
  });
}

export type ScoreBreakdown = {
  score: number;
  penalty: number;
  capped: boolean;
  byCategory: Record<string, number>;
};

export function computeSafetyScore(flags: Array<Pick<RiskFlagDraft, "severity" | "category" | "confidence">>): ScoreBreakdown {
  const w = SCORE_WEIGHTS;
  const groups = new Map<string, number[]>();
  let capped = false;
  for (const f of flags) {
    const cost = w.BASE_PENALTY[f.severity] * clamp01(f.confidence);
    const list = groups.get(f.category) ?? [];
    list.push(cost);
    groups.set(f.category, list);
    if (f.severity === "CRITICAL" && f.confidence >= w.CRITICAL_CAP_CONFIDENCE) capped = true;
  }
  let penalty = 0;
  const byCategory: Record<string, number> = {};
  for (const [category, costs] of groups) {
    costs.sort((a, b) => b - a);
    const sum = costs.reduce((acc, c, i) => acc + c * Math.pow(w.CATEGORY_DECAY, i), 0);
    byCategory[category] = Math.round(sum * 10) / 10;
    penalty += sum;
  }
  let score = Math.round(100 - penalty);
  if (capped) score = Math.min(score, w.CRITICAL_CAP);
  score = Math.max(0, Math.min(100, score));
  return { score, penalty: Math.round(penalty * 10) / 10, capped, byCategory };
}

export type AggregateResult = {
  flags: RiskFlagFinal[];
  score: number;
  verdict: Verdict;
  counts: Record<Severity, number>;
  /** Share of content checks that actually ran (0..1). The score only reflects checks that ran. */
  coverage: number;
  breakdown: ScoreBreakdown;
};

const NON_CONTENT_CHECKS = new Set(["ingest", "extract"]);

export function aggregate(drafts: RiskFlagDraft[], checks: CheckResult[]): AggregateResult {
  const flags = mergeFlags(drafts);
  const breakdown = computeSafetyScore(flags);
  const counts: Record<Severity, number> = { CRITICAL: 0, WARNING: 0, INFO: 0 };
  for (const f of flags) counts[f.severity] += 1;
  const content = checks.filter((c) => !NON_CONTENT_CHECKS.has(c.id));
  const coverage = content.length ? content.filter((c) => c.status === "ran").length / content.length : 0;
  return {
    flags,
    score: breakdown.score,
    verdict: verdictFor(breakdown.score, counts.CRITICAL),
    counts,
    coverage: Math.round(coverage * 100) / 100,
    breakdown,
  };
}
