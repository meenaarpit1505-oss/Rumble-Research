// Turn per-chunk audio fingerprint matches into flags.
import type { RiskFlagDraft } from "@/lib/risk/types";

export type ChunkMatch = {
  chunkIndex: number;
  startSec: number;
  endSec: number;
  title: string;
  artist: string;
  label?: string | null;
  /** 0..1 */
  score: number;
  kind: "music" | "broadcast" | "custom";
  link?: string | null;
};

export const FINGERPRINT_RULES = {
  /** A merged match lasting at least this long is a likely Content-ID / DMCA claim. */
  CRITICAL_SEC: 20,
  MIN_SCORE: 0.5,
} as const;

export function fingerprintFlags(matches: ChunkMatch[], chunkSec: number): RiskFlagDraft[] {
  const sorted = matches.filter((m) => m.score >= FINGERPRINT_RULES.MIN_SCORE).sort((a, b) => a.startSec - b.startSec);
  // Merge consecutive chunks that hit the same track.
  const runs: Array<ChunkMatch & { chunks: number }> = [];
  for (const m of sorted) {
    const key = `${m.title}|${m.artist}`.toLowerCase();
    const last = runs.find((r) => `${r.title}|${r.artist}`.toLowerCase() === key && m.startSec - r.endSec <= chunkSec + 0.5);
    if (last) {
      last.endSec = Math.max(last.endSec, m.endSec);
      last.score = Math.max(last.score, m.score);
      last.chunks += 1;
    } else runs.push({ ...m, chunks: 1 });
  }
  return runs.map((r) => {
    const dur = r.endSec - r.startSec;
    const critical = dur >= FINGERPRINT_RULES.CRITICAL_SEC || r.chunks >= 2;
    const what = r.kind === "broadcast" ? "Broadcast audio" : "Copyrighted music";
    return {
      severity: critical ? "CRITICAL" : "WARNING",
      category: r.kind === "broadcast" ? "copyright_broadcast" : "copyright_music",
      checkId: "audio_fingerprint",
      title: `${what}: ${r.artist ? `${r.artist} - ` : ""}${r.title}`,
      startSec: r.startSec,
      endSec: r.endSec,
      confidence: Math.min(0.98, r.score),
      evidence: `${r.chunks} chunk(s), ~${Math.round(dur)}s${r.label ? `, label ${r.label}` : ""}${r.link ? `, ${r.link}` : ""}`,
      remediation: critical
        ? undefined
        : "A short match can still trigger a claim that sends your revenue to the rights holder. Replace or mute this part.",
    } satisfies RiskFlagDraft;
  });
}
