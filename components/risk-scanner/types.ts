// Client-side view types (mirror lib/risk/store.ts JSON). Kept free of server imports.
import type { CheckResult, Severity } from "@/lib/risk/types";

export type Verdict = "safe" | "review" | "high_risk" | "do_not_upload";

export type RiskFlagView = {
  id: string;
  severity: Severity;
  category: string;
  checkId: string;
  title: string;
  startSec: number | null;
  endSec: number | null;
  confidence: number;
  evidence: string;
  remediation: string;
};

export type RiskScanSummary = {
  id: string;
  status: string;
  stage: string;
  progress: number;
  sourceType: string;
  sourceUrl: string | null;
  fileName: string | null;
  title: string;
  safetyScore: number | null;
  verdict: Verdict | null;
  counts: Record<Severity, number>;
  durationSec: number | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
};

export type RiskReport = RiskScanSummary & {
  description: string;
  tags: string[];
  rumbleLicense: "exclusive" | "non_exclusive" | "unknown";
  coverage: number | null;
  fileSha256: string | null;
  hasMedia: boolean;
  hasThumbnail: boolean;
  checks: CheckResult[];
  flags: RiskFlagView[];
  transcriptPreview: Array<{ start: number; end: number; text: string }>;
};

export type Capability = { id: string; label: string; ready: boolean; detail: string; paid?: boolean };

export const VERDICT_LABEL: Record<Verdict, string> = {
  safe: "Looks safe to upload",
  review: "Review the flags before uploading",
  high_risk: "High risk: fix the flags first",
  do_not_upload: "Do not upload as-is",
};

export const SEVERITY_STYLE: Record<Severity, { chip: string; dot: string; text: string }> = {
  CRITICAL: { chip: "border-rose/50 bg-rose/10 text-rose", dot: "bg-rose", text: "text-rose" },
  WARNING: { chip: "border-amber/50 bg-amber/10 text-amber", dot: "bg-amber", text: "text-amber" },
  INFO: { chip: "border-line bg-panel-2 text-muted", dot: "bg-muted", text: "text-muted" },
};

export function scoreColor(score: number | null): string {
  if (score === null) return "var(--muted)";
  if (score >= 85) return "var(--lime)";
  if (score >= 60) return "var(--amber)";
  return "var(--rose)";
}
