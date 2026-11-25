// Rumble licensing-conflict check and reference-clip matching. Compares the scan's
// file SHA-256, per-frame pHashes, and title against ChannelAssetHash rows.
import type { FrameHash, RiskFlagDraft } from "@/lib/risk/types";

export type AssetFingerprint = {
  id: string;
  kind: "own" | "reference";
  platform: string;
  channelName: string;
  externalId: string;
  url: string | null;
  title: string;
  fileSha256: string | null;
  frameHashes: string[];
};

export const LICENSING_RULES = {
  /** pHash Hamming distance (of 64 bits) at or below this counts as the same frame. */
  FRAME_MATCH_MAX_DISTANCE: 8,
  /** Share of the scan's frames that must match one asset to call it a duplicate. */
  OWN_MATCH_RATIO: 0.3,
  /** Minimum matching frames (x interval) for a reference-clip hit. */
  REFERENCE_MIN_FRAMES: 3,
  TITLE_SIMILARITY: 0.8,
  /** Frames below this edge-strength are ignored: flat slides / black frames collide across unrelated videos. */
  MIN_FRAME_DETAIL: 8,
  /** A frame match needs at least this many distinct matching scan hashes (a static image repeated isn't evidence). */
  MIN_DISTINCT_MATCHES: 3,
} as const;

export function informativeFrames(frames: FrameHash[]): FrameHash[] {
  return frames.filter((f) => f.phash && (f.detail === undefined || f.detail >= LICENSING_RULES.MIN_FRAME_DETAIL));
}

function distinct(frames: FrameHash[]): number {
  return new Set(frames.map((f) => f.phash)).size;
}

const POP = new Uint8Array(256).map((_, i) => {
  let n = i;
  let c = 0;
  while (n) {
    c += n & 1;
    n >>= 1;
  }
  return c;
});

/** Hamming distance between two hex hashes of equal length. Returns Infinity on malformed input. */
export function hammingHex(a: string, b: string): number {
  if (a.length !== b.length || a.length % 2 !== 0) return Number.POSITIVE_INFINITY;
  let d = 0;
  for (let i = 0; i < a.length; i += 2) {
    const x = parseInt(a.slice(i, i + 2), 16);
    const y = parseInt(b.slice(i, i + 2), 16);
    if (Number.isNaN(x) || Number.isNaN(y)) return Number.POSITIVE_INFINITY;
    d += POP[x ^ y];
  }
  return d;
}

export function normalizeTitle(t: string): string {
  return t
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\b(?:official|video|full|hd|4k|new|the|a|an|of|and|to|in)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Dice coefficient on character bigrams of the normalized titles (0..1). */
export function titleSimilarity(a: string, b: string): number {
  const x = normalizeTitle(a);
  const y = normalizeTitle(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const grams = (s: string) => {
    const m = new Map<string, number>();
    for (let i = 0; i < s.length - 1; i++) {
      const g = s.slice(i, i + 2);
      m.set(g, (m.get(g) ?? 0) + 1);
    }
    return m;
  };
  const ga = grams(x);
  const gb = grams(y);
  let overlap = 0;
  for (const [g, n] of ga) overlap += Math.min(n, gb.get(g) ?? 0);
  const total = Math.max(1, x.length - 1 + (y.length - 1));
  return (2 * overlap) / total;
}

/** For each scan frame, does any asset frame match? Returns matching frames. */
export function matchFrames(scan: FrameHash[], asset: string[], maxDistance: number = LICENSING_RULES.FRAME_MATCH_MAX_DISTANCE): FrameHash[] {
  if (!asset.length) return [];
  return scan.filter((f) => asset.some((h) => hammingHex(f.phash, h) <= maxDistance));
}

/** Group matching frames into contiguous time ranges. */
export function frameRanges(frames: FrameHash[], intervalSec: number): Array<{ start: number; end: number; frames: number }> {
  const sorted = [...frames].sort((a, b) => a.timeSec - b.timeSec);
  const out: Array<{ start: number; end: number; frames: number }> = [];
  for (const f of sorted) {
    const last = out[out.length - 1];
    if (last && f.timeSec - last.end <= intervalSec * 1.5 + 0.01) {
      last.end = f.timeSec + intervalSec;
      last.frames += 1;
    } else out.push({ start: f.timeSec, end: f.timeSec + intervalSec, frames: 1 });
  }
  return out;
}

function assetLabel(a: AssetFingerprint): string {
  return `${a.platform}${a.channelName ? ` / ${a.channelName}` : ""}: "${a.title || a.externalId}"${a.url ? ` (${a.url})` : ""}`;
}

export function licensingFlags(input: {
  fileSha256: string | null;
  title: string;
  frames: FrameHash[];
  intervalSec: number;
  rumbleLicense: "exclusive" | "non_exclusive" | "unknown";
  assets: AssetFingerprint[];
}): RiskFlagDraft[] {
  const R = LICENSING_RULES;
  const flags: RiskFlagDraft[] = [];
  const frames = informativeFrames(input.frames);
  const licenseNote =
    input.rumbleLicense === "non_exclusive"
      ? " You marked this upload non-exclusive, so this is only a reminder."
      : " Rumble's Exclusive license requires the video not to be on other platforms.";
  for (const a of input.assets) {
    if (a.kind === "reference") {
      const hits = matchFrames(frames, a.frameHashes);
      const refRanges = distinct(hits) >= 2 ? frameRanges(hits, input.intervalSec) : [];
      for (const r of refRanges.filter((x) => x.frames >= R.REFERENCE_MIN_FRAMES)) {
        flags.push({
          severity: "CRITICAL",
          category: "copyright_reference",
          checkId: "licensing",
          title: `Matches registered copyrighted clip "${a.title || a.externalId}"`,
          startSec: r.start,
          endSec: r.end,
          confidence: Math.min(0.95, 0.6 + r.frames * 0.03),
          evidence: `${r.frames} frames within pHash distance ${R.FRAME_MATCH_MAX_DISTANCE} of ${assetLabel(a)}`,
        });
      }
      if (input.fileSha256 && a.fileSha256 === input.fileSha256) {
        flags.push({
          severity: "CRITICAL",
          category: "copyright_reference",
          checkId: "licensing",
          title: "File is identical to a registered copyrighted clip",
          startSec: null,
          endSec: null,
          confidence: 0.99,
          evidence: assetLabel(a),
        });
      }
      continue;
    }

    // Own content on another platform -> Rumble licensing conflict (INFO tier per spec).
    const severity = "INFO" as const;
    if (input.fileSha256 && a.fileSha256 === input.fileSha256) {
      flags.push({
        severity,
        category: "licensing_conflict",
        checkId: "licensing",
        title: `Same file already published on ${a.platform}`,
        startSec: null,
        endSec: null,
        confidence: 0.99,
        evidence: `SHA-256 match with ${assetLabel(a)}.${licenseNote}`,
      });
      continue;
    }
    const hits = matchFrames(frames, a.frameHashes);
    const ratio = frames.length ? hits.length / frames.length : 0;
    if (distinct(hits) >= R.MIN_DISTINCT_MATCHES && ratio >= R.OWN_MATCH_RATIO) {
      const ranges = frameRanges(hits, input.intervalSec);
      flags.push({
        severity,
        category: "licensing_conflict",
        checkId: "licensing",
        title: `${Math.round(ratio * 100)}% of frames match your ${a.platform} video`,
        startSec: ranges[0].start,
        endSec: ranges[ranges.length - 1].end,
        confidence: Math.min(0.95, 0.5 + ratio / 2),
        evidence: `${hits.length}/${frames.length} frames match ${assetLabel(a)}.${licenseNote}`,
      });
      continue;
    }
    const sim = titleSimilarity(input.title, a.title);
    if (input.title.trim() && sim >= R.TITLE_SIMILARITY) {
      flags.push({
        severity,
        category: "licensing_conflict",
        checkId: "licensing",
        title: `Title matches your ${a.platform} video`,
        startSec: null,
        endSec: null,
        confidence: Math.min(0.8, sim - 0.1),
        evidence: `${Math.round(sim * 100)}% title similarity with ${assetLabel(a)}.${licenseNote}`,
      });
    }
  }
  return flags;
}
