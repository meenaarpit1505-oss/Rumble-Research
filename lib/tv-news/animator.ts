import { createHash } from "crypto";
import { existsSync } from "fs";
import { mkdir, readFile, writeFile } from "fs/promises";
import path from "path";
import { getConfig } from "@/lib/env";
import { runFfmpeg } from "@/lib/media/ffmpeg";
import { videoAssetsDir } from "@/lib/storage";
import type { MotionCue, ShotType } from "@/lib/tv-news/schema";
import { isAnchorShot, MAX_SHOT_SECONDS } from "@/lib/tv-news/schema";
import { numberEnv, nvidiaPresent } from "@/lib/tv-news/lipsync";
import { renderPuppetClip } from "@/lib/tv-news/puppet";
import type { ActiveRange, MotionQa } from "@/lib/tv-news/motion-qa";
import { assessClipFile } from "@/lib/tv-news/motion-qa";

export type AnimatorId = "replicate" | "fal" | "local" | "puppet";

export type LicensePosture = "commercial" | "restricted" | "unconfirmed" | "forbidden";

export type ModelCard = {
  provider: "replicate" | "fal";
  posture: LicensePosture;
  maxSeconds: number;
  summary: string;
};

/**
 * Checked 2026-12-03.
 * fal-ai/bytedance/omnihuman: the fal overview said commercial use is allowed via the fal partnership,
 * and a public listing priced it at $0.14 per second. The API schema page requires image_url and audio_url
 * and caps audio at 30 seconds. BytePlus's own video terms, as summarized by a third-party reading on
 * 2026-09-23, restrict API resale into UGC tools and say the model service is not offered in the US.
 * This desk calls fal, not BytePlus, and only after approval.
 * bytedance/omni-human on Replicate: the readme markets the model to social creators and does not link
 * third-party commercial terms. It is not the automatic pick when a clearer fal card is available.
 * bytedance/omni-human-1.5 is restricted and is never the default.
 */
export const MODEL_CARDS: Record<string, ModelCard> = {
  "fal-ai/bytedance/omnihuman": {
    provider: "fal",
    posture: "commercial",
    maxSeconds: 8,
    summary:
      "fal-ai/bytedance/omnihuman. Checked 2026-12-03. The fal overview said commercial use is allowed via the fal partnership. The API schema caps audio at 30s. This desk still cuts at 8 seconds per shot.",
  },
  "bytedance/omni-human": {
    provider: "replicate",
    posture: "unconfirmed",
    maxSeconds: 8,
    summary:
      "bytedance/omni-human on Replicate. Checked 2026-12-03. The readme mentions social creators and does not link third-party commercial terms. It runs only when you pick Replicate, or when fal is not configured, and only after you approve a paid animator.",
  },
  "bytedance/omni-human-1.5": {
    provider: "replicate",
    posture: "restricted",
    maxSeconds: 8,
    summary:
      "bytedance/omni-human-1.5. Not a default. Secondary readings of BytePlus terms restrict API resale and US availability. It is called only when you set this slug and approve it.",
  },
  "fal-ai/bytedance/omnihuman/v1.5": {
    provider: "fal",
    posture: "restricted",
    maxSeconds: 8,
    summary: "OmniHuman v1.5 on fal. Not a default. Same BytePlus restriction note as the Replicate 1.5 slug.",
  },
};

export const DEFAULT_FAL_MODEL = "fal-ai/bytedance/omnihuman";
export const DEFAULT_REPLICATE_MODEL = "bytedance/omni-human";

export function falModel(): string {
  return process.env.AVATAR_FAL_MODEL?.trim() || DEFAULT_FAL_MODEL;
}

export function replicateModel(): string {
  return process.env.AVATAR_REPLICATE_MODEL?.trim() || DEFAULT_REPLICATE_MODEL;
}

export function licenseFor(model: string): ModelCard {
  return (
    MODEL_CARDS[model] ?? {
      provider: model.startsWith("fal-ai/") || model.includes("fal") ? "fal" : "replicate",
      posture: "unconfirmed",
      maxSeconds: MAX_SHOT_SECONDS,
      summary: `${model} has no commercial-use note in this desk. It runs only if you set the slug and approve a paid animator.`,
    }
  );
}

export type AnimatorEstimate = { usd: number; note: string; provider: AnimatorId; model: string };

export function estimateAnimatorCost(input: { provider: AnimatorId; seconds: number; model?: string }): AnimatorEstimate {
  const span = Math.max(0, input.seconds);
  const model = input.model || (input.provider === "fal" ? falModel() : input.provider === "replicate" ? replicateModel() : "");
  if (input.provider === "puppet" || input.provider === "local") {
    return {
      provider: input.provider,
      model,
      usd: 0,
      note: input.provider === "local" ? "Local sidecar. No hosted fee from this desk." : "CPU puppet. No hosted fee.",
    };
  }
  const rate = numberEnv("AVATAR_USD_PER_SEC", 0.14);
  const card = licenseFor(model);
  return {
    provider: input.provider,
    model,
    usd: Math.round(rate * span * 100) / 100,
    note: `Estimate only, not a bill. ${card.summary} As of 2026-12-03 a public fal overview listed $0.14 per second for fal-ai/bytedance/omnihuman, and a LiteLLM listing dated 2026-12-02 listed $0.14 per second for Replicate bytedance/omni-human. The Replicate readme fetched the same week did not print a price. This desk assumes $${rate.toFixed(3)} per second until you set AVATAR_USD_PER_SEC. Nothing is sent until you approve paid animator.`,
  };
}

export function selectAnimatorProvider(input: {
  requested?: string;
  allowPaid: boolean;
  replicateKey: string;
  falKey: string;
  gpu: boolean;
  sidecarUrl: string;
  ci?: boolean;
}): { provider: AnimatorId; model: string; notice: string; posture: LicensePosture } {
  if (input.ci) {
    return { provider: "puppet", model: "", notice: "TV_NEWS_CI=1. No paid animator call.", posture: "commercial" };
  }
  const requested = (input.requested || "auto").toLowerCase();
  const fal = falModel();
  const replicate = replicateModel();
  const missing: string[] = [];
  if (!input.falKey) missing.push("missing fal: set FAL_KEY");
  if (!input.replicateKey) missing.push("missing Replicate: set REPLICATE_API_TOKEN");
  if (!input.sidecarUrl) missing.push("missing avatar sidecar: set AVATAR_ANIMATOR_URL");
  if (!input.gpu) missing.push("No NVIDIA GPU (nvidia-smi).");

  const approvedHosted = (provider: "fal" | "replicate", model: string): { provider: AnimatorId; model: string; notice: string; posture: LicensePosture } | null => {
    const card = licenseFor(model);
    if (!input.allowPaid) {
      return {
        provider: "puppet",
        model,
        notice: `Paid animator is not approved. No hosted call was made. ${card.summary}`,
        posture: card.posture,
      };
    }
    if (card.posture === "forbidden") {
      return {
        provider: "puppet",
        model,
        notice: `${model} is marked forbidden for this monetized channel and was not called.`,
        posture: "forbidden",
      };
    }
    const keyOk = provider === "fal" ? input.falKey : input.replicateKey;
    if (!keyOk) return null;
    const explicit = requested === provider;
    if (card.posture === "restricted" && !explicit) return null;
    return {
      provider,
      model,
      notice: `${provider} ${model}. ${card.summary}`,
      posture: card.posture,
    };
  };

  if (requested === "puppet") return { provider: "puppet", model: "", notice: "CPU puppet selected.", posture: "commercial" };
  if (requested === "local") {
    if (input.gpu && input.sidecarUrl) {
      return { provider: "local", model: input.sidecarUrl, notice: "Local avatar sidecar selected. It runs only when nvidia-smi works.", posture: "unconfirmed" };
    }
    return { provider: "puppet", model: "", notice: `${missing.join(" ")} CPU puppet will move the anchor.`.trim(), posture: "commercial" };
  }
  if (requested === "replicate") {
    const choice = approvedHosted("replicate", replicate);
    if (choice) return choice;
    return { provider: "puppet", model: replicate, notice: "missing Replicate: set REPLICATE_API_TOKEN. CPU puppet will move the anchor.", posture: licenseFor(replicate).posture };
  }
  if (requested === "fal") {
    const choice = approvedHosted("fal", fal);
    if (choice) return choice;
    return { provider: "puppet", model: fal, notice: "missing fal: set FAL_KEY. CPU puppet will move the anchor.", posture: licenseFor(fal).posture };
  }

  if (input.allowPaid && input.falKey) {
    const choice = approvedHosted("fal", fal);
    if (choice && choice.provider === "fal") return choice;
  }
  if (input.allowPaid && input.replicateKey) {
    const choice = approvedHosted("replicate", replicate);
    if (choice && choice.provider === "replicate") return choice;
  }
  if (input.gpu && input.sidecarUrl) {
    return { provider: "local", model: input.sidecarUrl, notice: "NVIDIA GPU and AVATAR_ANIMATOR_URL are set.", posture: "unconfirmed" };
  }
  if (!input.allowPaid && (input.falKey || input.replicateKey)) {
    missing.push("Paid animator is not approved yet. The estimate is on the studio step. No hosted call was made.");
  }
  return { provider: "puppet", model: "", notice: `${missing.join(" ")} CPU puppet will move the anchor.`.trim(), posture: "commercial" };
}

export function hostedAnimatorWouldCall(input: Parameters<typeof selectAnimatorProvider>[0]): boolean {
  const choice = selectAnimatorProvider(input);
  return choice.provider === "fal" || choice.provider === "replicate";
}

export type AnimatorChunk = {
  shotId: string;
  startSeconds: number;
  durationSeconds: number;
  animate: boolean;
};

export function showsAnchor(type: ShotType): boolean {
  return isAnchorShot(type) || type === "OTS_BOX" || type === "SPLIT_SCREEN";
}

export function planAnimatorChunks(
  shots: Array<{ id: string; type: ShotType; startFrame: number; durationInFrames: number }>,
  fps: number,
  providerMaxSeconds = MAX_SHOT_SECONDS,
): AnimatorChunk[] {
  const cap = Math.max(0.4, Math.min(MAX_SHOT_SECONDS, providerMaxSeconds));
  const rate = Math.max(1, fps);
  const chunks: AnimatorChunk[] = [];
  for (const shot of shots) {
    let remaining = shot.durationInFrames / rate;
    let offset = 0;
    let part = 0;
    while (remaining > 0.05 && part < 8) {
      const durationSeconds = Math.min(cap, remaining);
      chunks.push({
        shotId: part === 0 ? shot.id : `${shot.id}-a${part}`,
        startSeconds: shot.startFrame / rate + offset,
        durationSeconds,
        animate: showsAnchor(shot.type),
      });
      remaining -= durationSeconds;
      offset += durationSeconds;
      part += 1;
    }
  }
  return chunks;
}

export function concatList(paths: string[]): string {
  return paths.map((part) => `file '${part.replace(/'/g, "'\\''")}'`).join("\n");
}

function cacheFile(hash: string): string {
  return path.join(videoAssetsDir(), "tv-cache", `animator-${hash}.mp4`);
}

async function fileHash(filePath: string): Promise<string> {
  const bytes = await readFile(filePath);
  return createHash("sha256").update(bytes).digest("hex").slice(0, 16);
}

function modelPath(model: string): string {
  if (!/^[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*){0,3}$/i.test(model)) {
    throw new Error("Avatar model slug is not a plain owner/name path.");
  }
  return model;
}

function publicHttps(url: string): string {
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  const blocked =
    parsed.protocol !== "https:" ||
    host === "localhost" ||
    host.endsWith(".local") ||
    host === "0.0.0.0" ||
    host === "::1" ||
    /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host);
  if (blocked) throw new Error("Refusing a download that is not public https.");
  return parsed.toString();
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
  const response = await fetch(`https://api.replicate.com/v1/models/${modelPath(model)}/predictions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Prefer: "wait=60",
    },
    body: JSON.stringify({ input }),
    signal: AbortSignal.timeout(70_000),
  });
  if (!response.ok) throw new Error(`Replicate prediction failed (${response.status}). Check AVATAR_REPLICATE_MODEL.`);
  let payload = (await response.json()) as {
    status?: string;
    output?: string | string[] | { video?: string };
    urls?: { get?: string };
    error?: string;
  };
  const poll = payload.urls?.get;
  for (let attempt = 0; attempt < 40 && payload.status && !["succeeded", "failed", "canceled"].includes(payload.status); attempt += 1) {
    if (!poll) break;
    await sleep(3000);
    const next = await fetch(publicHttps(poll), { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
    if (!next.ok) break;
    payload = (await next.json()) as typeof payload;
  }
  if (payload.status !== "succeeded") throw new Error(payload.error || "Replicate did not finish the avatar.");
  if (typeof payload.output === "string") return publicHttps(payload.output);
  if (Array.isArray(payload.output)) return publicHttps(payload.output[0] || "");
  if (payload.output && typeof payload.output === "object" && "video" in payload.output && payload.output.video) return publicHttps(payload.output.video);
  throw new Error("Replicate returned no video.");
}

async function falRun(key: string, model: string, imagePath: string, audioPath: string): Promise<string> {
  const image = await readFile(imagePath);
  const audio = await readFile(audioPath);
  const response = await fetch(`https://queue.fal.run/${modelPath(model)}`, {
    method: "POST",
    headers: { Authorization: `Key ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      image_url: `data:image/png;base64,${image.toString("base64")}`,
      audio_url: `data:audio/wav;base64,${audio.toString("base64")}`,
    }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new Error(`fal queue failed (${response.status}). Check AVATAR_FAL_MODEL.`);
  const payload = (await response.json()) as {
    request_id?: string;
    status_url?: string;
    response_url?: string;
    video?: { url?: string };
  };
  if (payload.video?.url) return publicHttps(payload.video.url);
  const statusUrl = payload.status_url;
  const responseUrl = payload.response_url;
  if (!statusUrl || !responseUrl) throw new Error("fal did not return a queue URL.");
  for (let attempt = 0; attempt < 40; attempt += 1) {
    await sleep(3000);
    const status = await fetch(publicHttps(statusUrl), { headers: { Authorization: `Key ${key}` }, signal: AbortSignal.timeout(20_000) });
    if (!status.ok) continue;
    const body = (await status.json()) as { status?: string };
    if (body.status === "COMPLETED") break;
    if (body.status === "FAILED") throw new Error("fal reported a failed avatar job.");
  }
  const done = await fetch(publicHttps(responseUrl), { headers: { Authorization: `Key ${key}` }, signal: AbortSignal.timeout(30_000) });
  if (!done.ok) throw new Error(`fal result failed (${done.status}).`);
  const result = (await done.json()) as { video?: { url?: string } };
  if (!result.video?.url) throw new Error("fal returned no video.");
  return publicHttps(result.video.url);
}

async function downloadFile(url: string, dest: string): Promise<void> {
  const response = await fetch(publicHttps(url), { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`Download failed (${response.status}).`);
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(dest, Buffer.from(await response.arrayBuffer()));
}

async function sliceAudio(audioPath: string, start: number, duration: number, dest: string): Promise<void> {
  await mkdir(path.dirname(dest), { recursive: true });
  await runFfmpeg(["-ss", start.toFixed(3), "-t", duration.toFixed(3), "-i", audioPath, "-ac", "1", "-ar", "16000", dest]);
}

async function fitFrames(source: string, dest: string, frames: number, fps: number): Promise<void> {
  await runFfmpeg([
    "-i",
    source,
    "-vf",
    `fps=${fps},tpad=stop_mode=clone:stop_duration=2,format=yuv420p`,
    "-frames:v",
    String(frames),
    "-r",
    String(fps),
    "-an",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-pix_fmt",
    "yuv420p",
    dest,
  ]);
}

async function concatClips(parts: string[], dest: string): Promise<void> {
  await mkdir(path.dirname(dest), { recursive: true });
  if (parts.length === 1) {
    const { copyFile } = await import("fs/promises");
    await copyFile(parts[0], dest);
    return;
  }
  const list = path.join(path.dirname(dest), `animator-list-${path.basename(dest)}.txt`);
  await writeFile(list, concatList(parts), "utf8");
  await runFfmpeg(["-f", "concat", "-safe", "0", "-i", list, "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-an", dest]);
}

function cueSeconds(cues: MotionCue[], kind: MotionCue["kind"], start: number, duration: number, fps: number): number[] {
  return cues
    .filter((cue) => cue.kind === kind)
    .map((cue) => cue.startFrame / fps - start)
    .filter((time) => time >= -0.05 && time <= duration + 0.05)
    .map((time) => Math.max(0, time));
}

export async function renderTalkingUpperBody(input: {
  stillPath: string;
  audioPath: string | null;
  shots: Array<{ id: string; type: ShotType; startFrame: number; durationInFrames: number }>;
  fps: number;
  style: "realistic" | "anime";
  cues: MotionCue[];
  blinkFrames: number[];
  nodFrames: number[];
  requested?: string;
  allowPaid: boolean;
  providerMaxSeconds?: number;
}): Promise<{ path: string | null; provider: AnimatorId; model: string; notice: string; qa: MotionQa | null; calledHosted: boolean }> {
  const config = getConfig();
  const gpu = await nvidiaPresent();
  const choice = selectAnimatorProvider({
    requested: input.requested,
    allowPaid: input.allowPaid,
    replicateKey: config.replicateToken,
    falKey: config.falKey,
    gpu,
    sidecarUrl: config.avatarAnimatorUrl,
    ci: process.env.TV_NEWS_CI === "1",
  });
  const chunks = planAnimatorChunks(input.shots, input.fps, input.providerMaxSeconds ?? licenseFor(choice.model || falModel()).maxSeconds);
  const avatarHash = await fileHash(input.stillPath).catch(() => "missing");
  const cueKey = JSON.stringify(input.cues.map((cue) => [cue.kind, cue.startFrame, cue.shotId]));
  const finalHash = createHash("sha256")
    .update([choice.provider, choice.model, input.style, avatarHash, cueKey, String(input.fps), chunks.map((chunk) => chunk.shotId).join(",")].join("|"))
    .digest("hex")
    .slice(0, 20);
  const finalPath = cacheFile(finalHash);
  if (existsSync(finalPath)) {
    const qa = await assessClipFile(finalPath, {
      fps: input.fps,
      blinkFrames: input.blinkFrames,
      ranges: activeRanges(chunks),
    }).catch(() => null);
    return { path: finalPath, provider: choice.provider, model: choice.model, notice: `Used the cached animator clip. ${choice.notice}`, qa, calledHosted: false };
  }
  const parts: string[] = [];
  let calledHosted = false;
  const notes = [choice.notice];
  for (const chunk of chunks) {
    const frames = Math.max(1, Math.round(chunk.durationSeconds * input.fps));
    const partPath = cacheFile(`${finalHash}-${chunk.shotId}`);
    if (!existsSync(partPath)) {
      const nods = input.nodFrames.map((frame) => frame / input.fps - chunk.startSeconds).filter((time) => time >= 0 && time <= chunk.durationSeconds);
      const blinks = input.blinkFrames
        .filter((frame, index, all) => index === 0 || frame > all[index - 1] + 1)
        .map((frame) => frame / input.fps - chunk.startSeconds)
        .filter((time) => time >= 0 && time <= chunk.durationSeconds);
      if (!chunk.animate || choice.provider === "puppet" || choice.provider === "local") {
        let localDone = false;
        if (chunk.animate && choice.provider === "local" && input.audioPath && config.avatarAnimatorUrl) {
          const audioChunk = partPath.replace(/\.mp4$/, ".wav");
          await sliceAudio(input.audioPath, chunk.startSeconds, chunk.durationSeconds, audioChunk);
          const hosted = await renderLocal(config.avatarAnimatorUrl, input.stillPath, audioChunk, input.style, input.cues);
          notes.push(hosted.notice);
          if (hosted.path) {
            await fitFrames(hosted.path, partPath, frames, input.fps);
            localDone = true;
          }
        }
        if (!localDone) {
          await renderPuppetClip({
            avatarPath: input.stillPath,
            dest: partPath,
            seconds: chunk.durationSeconds,
            fps: input.fps,
            width: 480,
            height: 640,
            style: input.style,
            blinks,
            nods,
            brows: cueSeconds(input.cues, "brows", chunk.startSeconds, chunk.durationSeconds, input.fps).concat(
              cueSeconds(input.cues, "stress", chunk.startSeconds, chunk.durationSeconds, input.fps),
            ),
            points: cueSeconds(input.cues, "point", chunk.startSeconds, chunk.durationSeconds, input.fps),
            smiles: cueSeconds(input.cues, "smile", chunk.startSeconds, chunk.durationSeconds, input.fps),
          });
        }
      } else if (input.audioPath && input.allowPaid) {
        calledHosted = true;
        const audioChunk = partPath.replace(/\.mp4$/, ".wav");
        await sliceAudio(input.audioPath, chunk.startSeconds, chunk.durationSeconds, audioChunk);
        try {
          const remote = choice.provider === "fal"
            ? await falRun(config.falKey, choice.model, input.stillPath, audioChunk)
            : await (async () => {
                const image = await replicateUpload(config.replicateToken, input.stillPath);
                const audio = await replicateUpload(config.replicateToken, audioChunk);
                return replicateRun(config.replicateToken, choice.model, { image, audio, source_image: image, driven_audio: audio });
              })();
          const downloaded = partPath.replace(/\.mp4$/, "-raw.mp4");
          await downloadFile(remote, downloaded);
          await fitFrames(downloaded, partPath, frames, input.fps);
        } catch (error) {
          notes.push(`${choice.provider} failed on ${chunk.shotId} (${error instanceof Error ? error.message : "request failed"}). That shot uses the CPU puppet.`);
          await renderPuppetClip({
            avatarPath: input.stillPath,
            dest: partPath,
            seconds: chunk.durationSeconds,
            fps: input.fps,
            blinks,
            nods,
            style: input.style,
          });
        }
      } else {
        await renderPuppetClip({
          avatarPath: input.stillPath,
          dest: partPath,
          seconds: chunk.durationSeconds,
          fps: input.fps,
          blinks,
          nods,
          style: input.style,
        });
      }
    }
    parts.push(partPath);
  }
  if (parts.length === 0) {
    return { path: null, provider: choice.provider, model: choice.model, notice: "No animator chunks were planned.", qa: null, calledHosted: false };
  }
  await concatClips(parts, finalPath);
  const ranges = activeRanges(chunks);
  const qa = await assessClipFile(finalPath, { fps: input.fps, blinkFrames: input.blinkFrames, ranges }).catch((error: unknown) => {
    notes.push(`Motion QA could not read the clip (${error instanceof Error ? error.message : "ffprobe"}).`);
    return null;
  });
  if (qa) notes.push(qa.report.split("\n")[0]);
  return {
    path: finalPath,
    provider: choice.provider,
    model: choice.model,
    notice: notes.join(" "),
    qa,
    calledHosted,
  };
}

function activeRanges(chunks: AnimatorChunk[]): ActiveRange[] {
  return chunks.filter((chunk) => chunk.animate).map((chunk) => ({
    startSeconds: chunk.startSeconds,
    endSeconds: chunk.startSeconds + chunk.durationSeconds,
    shotId: chunk.shotId,
  }));
}

async function renderLocal(
  url: string,
  stillPath: string,
  audioPath: string,
  style: string,
  cues: MotionCue[],
): Promise<{ path: string | null; notice: string }> {
  const gpu = await nvidiaPresent();
  if (!gpu) return { path: null, notice: "nvidia-smi failed, so the avatar sidecar was not called." };
  try {
    const form = new FormData();
    const still = await readFile(stillPath);
    const audio = await readFile(audioPath);
    form.append("image", new Blob([new Uint8Array(still)]), path.basename(stillPath));
    form.append("audio", new Blob([new Uint8Array(audio)]), path.basename(audioPath));
    form.append("style", style);
    form.append("cues", JSON.stringify(cues));
    const response = await fetch(url, { method: "POST", body: form, signal: AbortSignal.timeout(120_000) });
    if (!response.ok) return { path: null, notice: `Avatar sidecar returned ${response.status}.` };
    const dest = cacheFile(createHash("sha256").update(`${url}|${stillPath}|${audioPath}`).digest("hex").slice(0, 16));
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, Buffer.from(await response.arrayBuffer()));
    return { path: dest, notice: "Local avatar sidecar returned a clip. This desk does not claim that sidecar is CPU-capable." };
  } catch (error) {
    return { path: null, notice: `Avatar sidecar failed (${error instanceof Error ? error.message : "offline"}).` };
  }
}
