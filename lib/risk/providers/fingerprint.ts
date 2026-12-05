// Pluggable audio fingerprint providers. Keys come only from env (lib/risk/config).
import { createHmac } from "crypto";
import { readFile } from "fs/promises";
import path from "path";
import type { RiskConfig } from "@/lib/risk/config";
import type { ChunkMatch } from "@/lib/risk/rules/fingerprint";

export type FingerprintChunk = { index: number; path: string; startSec: number; endSec: number };

export interface AudioFingerprintProvider {
  readonly name: string;
  identify(chunk: FingerprintChunk): Promise<ChunkMatch[]>;
}

type FetchLike = typeof fetch;

/** ACRCloud Identification API (https://docs.acrcloud.com/reference/identification-api). */
export class AcrCloudProvider implements AudioFingerprintProvider {
  readonly name = "acrcloud";
  constructor(private cfg: { host: string; accessKey: string; accessSecret: string }, private fetchImpl: FetchLike = fetch) {}

  static sign(accessKey: string, accessSecret: string, timestamp: string): string {
    const stringToSign = ["POST", "/v1/identify", accessKey, "audio", "1", timestamp].join("\n");
    return createHmac("sha1", accessSecret).update(stringToSign).digest("base64");
  }

  async identify(chunk: FingerprintChunk): Promise<ChunkMatch[]> {
    const data = await readFile(chunk.path);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const form = new FormData();
    form.set("sample", new Blob([new Uint8Array(data)]), path.basename(chunk.path));
    form.set("sample_bytes", String(data.byteLength));
    form.set("access_key", this.cfg.accessKey);
    form.set("data_type", "audio");
    form.set("signature_version", "1");
    form.set("signature", AcrCloudProvider.sign(this.cfg.accessKey, this.cfg.accessSecret, timestamp));
    form.set("timestamp", timestamp);
    const res = await this.fetchImpl(`https://${this.cfg.host}/v1/identify`, { method: "POST", body: form, signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`ACRCloud HTTP ${res.status}`);
    const body = (await res.json()) as AcrResponse;
    return parseAcrResponse(body, chunk);
  }
}

type AcrMusic = { title?: string; artists?: Array<{ name?: string }>; label?: string; score?: number; external_metadata?: { youtube?: { vid?: string } } };
type AcrResponse = {
  status?: { code?: number; msg?: string };
  metadata?: { music?: AcrMusic[]; custom_files?: AcrMusic[]; streams?: Array<{ title?: string; score?: number }> };
};

export function parseAcrResponse(body: AcrResponse, chunk: FingerprintChunk): ChunkMatch[] {
  const code = body.status?.code ?? -1;
  if (code === 1001) return []; // no result
  if (code !== 0) throw new Error(`ACRCloud: ${body.status?.msg ?? "error"} (code ${code})`);
  const out: ChunkMatch[] = [];
  for (const m of body.metadata?.music ?? []) {
    out.push({
      chunkIndex: chunk.index,
      startSec: chunk.startSec,
      endSec: chunk.endSec,
      title: m.title ?? "Unknown track",
      artist: (m.artists ?? []).map((a) => a.name).filter(Boolean).join(", "),
      label: m.label ?? null,
      score: Math.min(1, (m.score ?? 0) / 100),
      kind: "music",
      link: m.external_metadata?.youtube?.vid ? `https://youtu.be/${m.external_metadata.youtube.vid}` : null,
    });
  }
  for (const s of body.metadata?.streams ?? []) {
    out.push({ chunkIndex: chunk.index, startSec: chunk.startSec, endSec: chunk.endSec, title: s.title ?? "Broadcast stream", artist: "", score: Math.min(1, (s.score ?? 80) / 100), kind: "broadcast" });
  }
  for (const c of body.metadata?.custom_files ?? []) {
    out.push({ chunkIndex: chunk.index, startSec: chunk.startSec, endSec: chunk.endSec, title: c.title ?? "Custom match", artist: "", score: Math.min(1, (c.score ?? 80) / 100), kind: "custom" });
  }
  return out.slice(0, 3);
}

/** AudD music recognition API (https://docs.audd.io/). */
export class AuddProvider implements AudioFingerprintProvider {
  readonly name = "audd";
  constructor(private token: string, private fetchImpl: FetchLike = fetch) {}

  async identify(chunk: FingerprintChunk): Promise<ChunkMatch[]> {
    const data = await readFile(chunk.path);
    const form = new FormData();
    form.set("api_token", this.token);
    form.set("return", "spotify");
    form.set("file", new Blob([new Uint8Array(data)]), path.basename(chunk.path));
    const res = await this.fetchImpl("https://api.audd.io/", { method: "POST", body: form, signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`AudD HTTP ${res.status}`);
    const body = (await res.json()) as { status?: string; error?: { error_message?: string }; result?: { title?: string; artist?: string; label?: string; song_link?: string } | null };
    if (body.status !== "success") throw new Error(`AudD: ${body.error?.error_message ?? "error"}`);
    if (!body.result) return [];
    return [
      {
        chunkIndex: chunk.index,
        startSec: chunk.startSec,
        endSec: chunk.endSec,
        title: body.result.title ?? "Unknown track",
        artist: body.result.artist ?? "",
        label: body.result.label ?? null,
        score: 0.85, // AudD returns a match or nothing; no score.
        kind: "music",
        link: body.result.song_link ?? null,
      },
    ];
  }
}

export function selectFingerprintProvider(cfg: RiskConfig): AudioFingerprintProvider | { skipReason: string } {
  const want = cfg.fingerprintProvider;
  if (want === "none") return { skipReason: "Disabled (RISK_FINGERPRINT_PROVIDER=none)." };
  if ((want === "acrcloud" || want === "auto") && cfg.acrcloud) return new AcrCloudProvider(cfg.acrcloud);
  if ((want === "audd" || want === "auto") && cfg.auddToken) return new AuddProvider(cfg.auddToken);
  if (want === "acrcloud") return { skipReason: "Set ACRCLOUD_HOST, ACRCLOUD_ACCESS_KEY and ACRCLOUD_ACCESS_SECRET." };
  if (want === "audd") return { skipReason: "Set AUDD_API_TOKEN." };
  return { skipReason: "No fingerprint API key. Set ACRCLOUD_* or AUDD_API_TOKEN (paid APIs)." };
}

/** Pick up to max chunks spread evenly across the video (cost control). */
export function sampleChunks<T>(chunks: T[], max: number): T[] {
  if (chunks.length <= max) return chunks;
  const step = chunks.length / max;
  return Array.from({ length: max }, (_, i) => chunks[Math.floor(i * step)]);
}
