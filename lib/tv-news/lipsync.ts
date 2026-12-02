import { createHash } from "crypto";
import { execFile } from "child_process";
import { existsSync } from "fs";
import { mkdir, readFile, writeFile } from "fs/promises";
import path from "path";
import { promisify } from "util";
import { getConfig } from "@/lib/env";
import { runFfmpeg } from "@/lib/media/ffmpeg";
import { videoAssetsDir } from "@/lib/storage";

const exec = promisify(execFile);

export type LipSyncId = "replicate" | "sync" | "gpu" | "puppet";

export type LipSyncEstimate = { usd: number; note: string; provider: LipSyncId };

export function numberEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw || raw.trim() === "") return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

export function planAudioChunks(durationSeconds: number): Array<{ start: number; duration: number }> {
  const total = Math.max(0.4, durationSeconds);
  if (total <= 60) return [{ start: 0, duration: total }];
  const size = 45;
  const chunks: Array<{ start: number; duration: number }> = [];
  let cursor = 0;
  while (cursor < total - 0.05) {
    const duration = Math.min(size, total - cursor);
    chunks.push({ start: cursor, duration });
    cursor += duration;
  }
  return chunks;
}

export function estimateLipSyncCost(provider: LipSyncId, seconds: number): LipSyncEstimate {
  const span = Math.max(0, seconds);
  if (provider === "replicate") {
    const rate = numberEnv("LIPSYNC_USD_PER_SEC", 0.02);
    return {
      provider,
      usd: Math.round(rate * span * 100) / 100,
      note: `Estimate only. Replicate bills the model page rate. This desk assumes $${rate.toFixed(3)} per second until you set LIPSYNC_USD_PER_SEC. Nothing is sent until you approve paid lip-sync.`,
    };
  }
  if (provider === "sync") {
    const rate = numberEnv("SYNC_USD_PER_SEC", 0.05);
    return {
      provider,
      usd: Math.round(rate * span * 100) / 100,
      note: `Estimate only. Sync Labs is often billed per second. This desk assumes $${rate.toFixed(3)} per second until you set SYNC_USD_PER_SEC.`,
    };
  }
  return {
    provider,
    usd: 0,
    note: provider === "gpu" ? "Local GPU sidecar. No hosted fee from this desk." : "CPU puppet. No hosted fee.",
  };
}

export function selectLipSyncProvider(input: {
  requested?: string;
  allowPaid: boolean;
  replicateKey: string;
  syncKey: string;
  gpu: boolean;
  sidecarUrl: string;
}): { provider: LipSyncId; notice: string } {
  const requested = (input.requested || "").toLowerCase();
  if (requested === "puppet") return { provider: "puppet", notice: "CPU puppet selected." };
  if (requested === "gpu" && input.gpu && input.sidecarUrl) return { provider: "gpu", notice: "Local GPU sidecar selected." };
  if (requested === "replicate" && input.allowPaid && input.replicateKey) {
    return { provider: "replicate", notice: "Replicate selected." };
  }
  if (requested === "sync" && input.allowPaid && input.syncKey) return { provider: "sync", notice: "Sync Labs selected." };
  if (input.allowPaid && input.replicateKey) return { provider: "replicate", notice: "Replicate is the hosted default because REPLICATE_API_TOKEN is set." };
  if (input.allowPaid && input.syncKey) return { provider: "sync", notice: "Sync Labs is selected because SYNC_API_KEY is set." };
  if (input.gpu && input.sidecarUrl) return { provider: "gpu", notice: "NVIDIA GPU and a lip-sync URL are available." };
  const missing: string[] = [];
  if (!input.replicateKey) missing.push("missing Replicate: set REPLICATE_API_TOKEN");
  if (!input.syncKey) missing.push("missing Sync Labs: set SYNC_API_KEY");
  if (!input.gpu) missing.push("No NVIDIA GPU (nvidia-smi).");
  if (!input.allowPaid && (input.replicateKey || input.syncKey)) {
    missing.push("Paid lip-sync is not approved yet. The estimate is on the studio step.");
  }
  return { provider: "puppet", notice: `${missing.join(" ")} CPU puppet will drive the mouth.`.trim() };
}

export async function nvidiaPresent(): Promise<boolean> {
  try {
    await exec("nvidia-smi", ["-L"], { timeout: 4000 });
    return true;
  } catch {
    return false;
  }
}

function cachePath(hash: string): string {
  return path.join(videoAssetsDir(), "tv-cache", `lipsync-${hash}.mp4`);
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function replicateUpload(token: string, filePath: string): Promise<string> {
  const bytes = await readFile(filePath);
  const form = new FormData();
  form.append("content", new Blob([new Uint8Array(bytes)]), path.basename(filePath));
  const response = await fetch("https://api.replicate.com/v1/files", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: form,
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new Error(`Replicate file upload failed (${response.status}).`);
  const payload = (await response.json()) as { urls?: { get?: string }; url?: string };
  const url = payload.urls?.get || payload.url;
  if (!url) throw new Error("Replicate did not return a file URL.");
  return url;
}

async function replicateRun(token: string, model: string, input: Record<string, unknown>): Promise<string> {
  const response = await fetch(`https://api.replicate.com/v1/models/${model}/predictions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Prefer: "wait=60",
    },
    body: JSON.stringify({ input }),
    signal: AbortSignal.timeout(70_000),
  });
  if (!response.ok) throw new Error(`Replicate prediction failed (${response.status}). Check LIPSYNC_REPLICATE_MODEL.`);
  let payload = (await response.json()) as { id?: string; status?: string; output?: string | string[]; urls?: { get?: string }; error?: string };
  const poll = payload.urls?.get;
  for (let attempt = 0; attempt < 40 && payload.status && !["succeeded", "failed", "canceled"].includes(payload.status); attempt += 1) {
    if (!poll) break;
    await sleep(3000);
    const next = await fetch(poll, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
    if (!next.ok) break;
    payload = (await next.json()) as typeof payload;
  }
  if (payload.status !== "succeeded") throw new Error(payload.error || "Replicate did not finish the lip-sync.");
  const output = Array.isArray(payload.output) ? payload.output[0] : payload.output;
  if (!output) throw new Error("Replicate returned no video.");
  return output;
}

async function downloadFile(url: string, dest: string): Promise<void> {
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`Download failed (${response.status}).`);
  const bytes = Buffer.from(await response.arrayBuffer());
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(dest, bytes);
}

export async function renderHostedLipSync(input: {
  provider: "replicate" | "sync";
  avatarPath: string;
  audioPath: string;
  durationSeconds: number;
}): Promise<{ path: string | null; notice: string; cached: boolean }> {
  const config = getConfig();
  const model = process.env.LIPSYNC_REPLICATE_MODEL?.trim() || "bytedance/latentsync";
  const hash = createHash("sha256")
    .update(`${input.provider}|${model}|${input.avatarPath}|${input.audioPath}|${Math.round(input.durationSeconds)}`)
    .digest("hex")
    .slice(0, 20);
  const dest = cachePath(hash);
  if (existsSync(dest)) return { path: dest, notice: "Used the cached lip-sync render.", cached: true };
  const chunks = planAudioChunks(input.durationSeconds);
  try {
    if (input.provider === "replicate") {
      if (!config.replicateToken) return { path: null, notice: "missing Replicate: set REPLICATE_API_TOKEN", cached: false };
      const image = await replicateUpload(config.replicateToken, input.avatarPath);
      const parts: string[] = [];
      for (const chunk of chunks) {
        const audioChunk = path.join(videoAssetsDir(), "tv-cache", `audio-${hash}-${chunk.start.toFixed(0)}.wav`);
        await mkdir(path.dirname(audioChunk), { recursive: true });
        await runFfmpeg(["-ss", chunk.start.toFixed(3), "-t", chunk.duration.toFixed(3), "-i", input.audioPath, "-vn", audioChunk]);
        const audioUrl = await replicateUpload(config.replicateToken, audioChunk);
        const videoUrl = await replicateRun(config.replicateToken, model, {
          image,
          audio: audioUrl,
          video: image,
          source_image: image,
          driven_audio: audioUrl,
        });
        const partPath = path.join(videoAssetsDir(), "tv-cache", `part-${hash}-${chunk.start.toFixed(0)}.mp4`);
        await downloadFile(videoUrl, partPath);
        parts.push(partPath);
      }
      await concatParts(parts, dest);
      return { path: dest, notice: `Replicate ${model} finished ${chunks.length} chunk${chunks.length === 1 ? "" : "s"}.`, cached: false };
    }
    if (!config.syncApiKey) return { path: null, notice: "missing Sync Labs: set SYNC_API_KEY", cached: false };
    return {
      path: null,
      notice:
        "Sync Labs needs a public URL for the avatar and the voice. This desk does not upload your files to a public bucket. Set a reachable SYNC flow or use the CPU puppet. No request was sent.",
      cached: false,
    };
  } catch (error) {
    return {
      path: null,
      notice: `${input.provider} lip-sync failed (${error instanceof Error ? error.message : "request failed"}). CPU puppet will be used.`,
      cached: false,
    };
  }
}

async function concatParts(parts: string[], dest: string): Promise<void> {
  if (parts.length === 1) {
    await mkdir(path.dirname(dest), { recursive: true });
    const { copyFile } = await import("fs/promises");
    await copyFile(parts[0], dest);
    return;
  }
  const list = path.join(path.dirname(dest), `list-${path.basename(dest)}.txt`);
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(list, parts.map((part) => `file '${part.replace(/'/g, "'\\''")}'`).join("\n"), "utf8");
  await runFfmpeg(["-f", "concat", "-safe", "0", "-i", list, "-c", "copy", dest]);
}

export async function renderGpuLipSync(avatarPath: string, audioPath: string, dest: string): Promise<{ path: string | null; notice: string }> {
  const config = getConfig();
  if (!config.lipsyncUrl) return { path: null, notice: "missing GPU sidecar: set LIPSYNC_URL or MUSETALK_URL." };
  const gpu = await nvidiaPresent();
  if (!gpu) return { path: null, notice: "nvidia-smi failed, so the GPU sidecar was not called." };
  try {
    const form = new FormData();
    const avatar = await readFile(avatarPath);
    const audio = await readFile(audioPath);
    form.append("avatar", new Blob([new Uint8Array(avatar)]), path.basename(avatarPath));
    form.append("audio", new Blob([new Uint8Array(audio)]), path.basename(audioPath));
    const response = await fetch(config.lipsyncUrl, { method: "POST", body: form, signal: AbortSignal.timeout(120_000) });
    if (!response.ok) return { path: null, notice: `Lip-sync sidecar returned ${response.status}.` };
    const bytes = Buffer.from(await response.arrayBuffer());
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, bytes);
    return { path: dest, notice: "GPU sidecar returned a lip-sync video." };
  } catch (error) {
    return { path: null, notice: `GPU sidecar failed (${error instanceof Error ? error.message : "offline"}).` };
  }
}
