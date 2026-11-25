// Turn transcript segments, OCR frames, and metadata into located text spans.
import type { OcrFrame, ScanMetadata, TextSpan, Transcript } from "@/lib/risk/types";

export function normalizeText(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/** Group consecutive OCR frames with near-identical text into one span. */
export function ocrSpans(frames: OcrFrame[], intervalSec: number): TextSpan[] {
  const spans: TextSpan[] = [];
  let current: TextSpan | null = null;
  const sorted = [...frames].sort((a, b) => a.timeSec - b.timeSec);
  for (const f of sorted) {
    const text = normalizeText(f.text);
    if (text.length < 2) {
      current = null;
      continue;
    }
    if (current && current.text.toLowerCase() === text.toLowerCase() && f.timeSec - (current.end ?? 0) <= intervalSec + 0.01) {
      current.end = f.timeSec + intervalSec;
      continue;
    }
    current = { id: `ocr-${f.index}`, source: "ocr", start: f.timeSec, end: f.timeSec + intervalSec, text };
    spans.push(current);
  }
  return spans;
}

export function transcriptSpans(t: Transcript | null): TextSpan[] {
  if (!t) return [];
  return t.segments
    .filter((s) => s.text.trim())
    .map((s) => ({ id: `seg-${s.id}`, source: "transcript" as const, start: s.start, end: s.end, text: normalizeText(s.text), words: s.words?.length ? s.words : undefined }));
}

export function metadataSpans(m: ScanMetadata): TextSpan[] {
  const spans: TextSpan[] = [];
  if (m.title.trim()) spans.push({ id: "title", source: "title", start: null, end: null, text: normalizeText(m.title) });
  if (m.description.trim()) spans.push({ id: "description", source: "description", start: null, end: null, text: m.description.trim() });
  if (m.tags.length) spans.push({ id: "tags", source: "tags", start: null, end: null, text: m.tags.join(", ") });
  return spans;
}

export function sourceLabel(span: TextSpan): string {
  switch (span.source) {
    case "transcript":
      return "speech";
    case "ocr":
      return "on-screen text";
    default:
      return span.source;
  }
}

export function snippet(text: string, index: number, length: number, pad = 40): string {
  const start = Math.max(0, index - pad);
  const end = Math.min(text.length, index + length + pad);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).trim()}${end < text.length ? "…" : ""}`;
}

export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Time range of a match inside a span. For transcript spans with word timings,
 * maps the character offset to the matching words (by word position), so a
 * flag points at the exact moment rather than the whole segment.
 */
export function locate(span: TextSpan, index: number, length: number): { start: number | null; end: number | null } {
  if (span.start === null) return { start: null, end: null };
  const words = span.words;
  if (!words?.length) return { start: span.start, end: span.end };
  const count = (s: string) => s.split(/\s+/).filter(Boolean).length;
  const before = count(span.text.slice(0, index));
  const startsMidWord = index > 0 && /\S/.test(span.text[index - 1] ?? "");
  const first = Math.min(words.length - 1, Math.max(0, before - (startsMidWord ? 1 : 0)));
  const last = Math.min(words.length - 1, first + Math.max(1, count(span.text.slice(index, index + length))) - 1);
  return { start: words[first].start, end: Math.max(words[first].start, words[last].end) };
}
