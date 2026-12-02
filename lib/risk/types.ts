// Shared types for the Copyright & Ban-Risk Scanner. Pure, no I/O.

export const SEVERITIES = ["CRITICAL", "WARNING", "INFO"] as const;
export type Severity = (typeof SEVERITIES)[number];

/** Severity meaning, shown in the UI and docs. */
export const SEVERITY_MEANING: Record<Severity, string> = {
  CRITICAL: "Ban / DMCA strike risk",
  WARNING: "Demonetization risk",
  INFO: "Review needed",
};

export const RISK_CATEGORIES = [
  "copyright_music",
  "copyright_broadcast",
  "copyright_stock",
  "copyright_reference",
  "licensing_conflict",
  "violence_incitement",
  "illegal_acts",
  "graphic_gore",
  "doxxing_pii",
  "defamation",
  "nudity_sexual",
  "profanity",
  "spam_solicitation",
  "external_links",
  "ad_restricted_keywords",
] as const;
export type RiskCategory = (typeof RISK_CATEGORIES)[number];

export const CATEGORY_LABEL: Record<RiskCategory, string> = {
  copyright_music: "Copyrighted music / audio",
  copyright_broadcast: "Broadcast / network footage",
  copyright_stock: "Watermarked stock footage",
  copyright_reference: "Matches a known copyrighted clip",
  licensing_conflict: "Rumble licensing conflict",
  violence_incitement: "Incitement to violence",
  illegal_acts: "Illegal acts",
  graphic_gore: "Graphic / gore",
  doxxing_pii: "Doxxing / personal info",
  defamation: "Defamation risk",
  nudity_sexual: "Nudity / sexual content",
  profanity: "Profanity",
  spam_solicitation: "Spam / solicitation",
  external_links: "External links",
  ad_restricted_keywords: "Ad-restricted keywords",
};

export const CHECK_IDS = [
  "ingest",
  "extract",
  "audio_fingerprint",
  "frame_hash",
  "screen_text",
  "licensing",
  "transcribe",
  "tos_llm",
  "pii",
  "nsfw",
  "profanity",
  "spam_links",
  "ad_keywords",
] as const;
export type CheckId = (typeof CHECK_IDS)[number];

export const CHECK_LABEL: Record<CheckId, string> = {
  ingest: "Ingest (download, hash, probe)",
  extract: "FFmpeg extraction (audio, chunks, keyframes)",
  audio_fingerprint: "Audio fingerprint (ACRCloud / AudD)",
  frame_hash: "Perceptual frame hashes (pHash)",
  screen_text: "On-screen text OCR (logos, watermarks)",
  licensing: "Licensing conflict + reference clips",
  transcribe: "Transcript (faster-whisper)",
  tos_llm: "LLM ToS classifier",
  pii: "PII / doxxing pattern scan",
  nsfw: "NSFW vision classifier",
  profanity: "Profanity density",
  spam_links: "Spam, solicitation and links",
  ad_keywords: "Ad-restricted keyword density",
};

export type CheckStatus = "ran" | "skipped" | "failed";

export type CheckResult = {
  id: CheckId;
  label: string;
  status: CheckStatus;
  /** Why it was skipped / failed, or a short note about what ran. */
  reason: string | null;
  durationMs: number;
  flagCount: number;
  provider?: string | null;
};

/** A flag before aggregation (merge / dedupe / scoring). */
export type RiskFlagDraft = {
  severity: Severity;
  category: RiskCategory;
  checkId: CheckId;
  title: string;
  /** Seconds from the start; null = whole video / metadata (title, description, thumbnail). */
  startSec: number | null;
  endSec: number | null;
  /** 0..1 */
  confidence: number;
  evidence: string;
  remediation?: string;
  meta?: Record<string, unknown>;
};

export type RiskFlagFinal = RiskFlagDraft & { remediation: string };

export type TimedWord = { word: string; start: number; end: number; prob?: number };
export type TranscriptSegment = { id: number; start: number; end: number; text: string; words: TimedWord[] };
export type Transcript = { language: string | null; durationSec: number | null; segments: TranscriptSegment[] };

export type OcrFrame = { index: number; timeSec: number; text: string; confidence?: number };
export type FrameHash = { index: number; timeSec: number; phash: string; /** Edge strength 0..255 from the sidecar; low = flat frame. */ detail?: number };

/** A piece of text with a location, used by the text rules and the LLM. */
export type TextSpan = {
  id: string;
  source: "transcript" | "ocr" | "title" | "description" | "tags";
  start: number | null;
  end: number | null;
  text: string;
  /** Word timings for transcript spans, used to pin a match to the exact words. */
  words?: TimedWord[];
};

export type ScanMetadata = {
  title: string;
  description: string;
  tags: string[];
  rumbleLicense: "exclusive" | "non_exclusive" | "unknown";
};

/** Thrown inside a check to mark it "skipped" with a reason instead of failing the scan. */
export class SkipCheck extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "SkipCheck";
  }
}

export function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

export function formatTimestamp(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return "—";
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  return `${h > 0 ? `${h}:` : ""}${mm}:${String(r).padStart(2, "0")}`;
}
