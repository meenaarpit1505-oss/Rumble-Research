import { createHash } from "crypto";
import { execFile } from "child_process";
import { existsSync } from "fs";
import { mkdir, readFile, writeFile } from "fs/promises";
import path from "path";
import { promisify } from "util";
import { runFfmpeg } from "@/lib/media/ffmpeg";
import { getConfig } from "@/lib/env";
import { videoAssetsDir } from "@/lib/storage";
import { rmsEnvelope } from "@/lib/tv-news/motion";

const exec = promisify(execFile);

export type AvatarPrep = {
  cutoutPath: string;
  halfBodyPath: string;
  blinkPath: string;
  tier: "A" | "B";
  method: string;
  note: string;
  transparent: boolean;
};

function cacheDir(): string {
  return path.join(videoAssetsDir(), "tv-cache");
}

export async function detectAvatarTier(): Promise<{ tier: "A" | "B"; note: string }> {
  const forced = process.env.TV_NEWS_AVATAR_TIER?.trim().toUpperCase();
  if (forced === "A") return { tier: "A", note: "TV_NEWS_AVATAR_TIER=A. Using the CPU talking-head." };
  let gpu = false;
  try {
    await exec("nvidia-smi", ["-L"], { timeout: 4000 });
    gpu = true;
  } catch {
    gpu = false;
  }
  if (!gpu) return { tier: "A", note: "No NVIDIA GPU was found. Using the CPU talking-head." };
  const sidecar = getConfig().lipsyncUrl;
  if (!sidecar) {
    return {
      tier: "A",
      note: "An NVIDIA GPU is present, but MUSETALK_URL / LIPSYNC_URL is empty. Using the CPU talking-head.",
    };
  }
  if (forced === "B" || gpu) return { tier: "B", note: `Lip-sync sidecar at ${sidecar}.` };
  return { tier: "A", note: "Using the CPU talking-head." };
}

export async function loudnessFromWav(wavPath: string, fps: number): Promise<number[]> {
  const buffer = await readFile(wavPath);
  if (buffer.length < 44 || buffer.toString("ascii", 0, 4) !== "RIFF") return [];
  const channels = buffer.readUInt16LE(22);
  const rate = buffer.readUInt32LE(24);
  const bits = buffer.readUInt16LE(34);
  if (bits !== 16 || channels < 1) return [];
  const data = buffer.subarray(44);
  const samples = new Int16Array(Math.floor(data.length / 2));
  for (let index = 0; index < samples.length; index += channels) {
    samples[Math.floor(index / channels)] = data.readInt16LE(index * 2);
  }
  return rmsEnvelope(samples.subarray(0, Math.floor(samples.length / channels)), rate, fps);
}

export async function prepareAnchor(sourcePath: string | null): Promise<AvatarPrep> {
  await mkdir(cacheDir(), { recursive: true });
  const tierInfo = await detectAvatarTier();
  const source = sourcePath && existsSync(sourcePath) ? sourcePath : path.join(process.cwd(), "public", "tv-news", "anchor.svg");
  const bytes = await readFile(source);
  const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 16);
  const cutoutPath = path.join(cacheDir(), `cutout-${hash}.png`);
  const halfBodyPath = path.join(cacheDir(), `half-${hash}.png`);
  const blinkPath = path.join(cacheDir(), `blink-${hash}.png`);

  let method = "cached";
  if (!existsSync(cutoutPath)) {
    method = await cutoutTo(source, cutoutPath);
  }
  if (!existsSync(halfBodyPath)) {
    await paintHalfBody(cutoutPath, halfBodyPath);
  }
  if (!existsSync(blinkPath)) {
    const stockBlink = path.join(process.cwd(), "public", "tv-news", "anchor-blink.svg");
    if (method === "placeholder" && existsSync(stockBlink)) {
      await runFfmpeg(["-i", stockBlink, "-vf", "scale=720:960", "-frames:v", "1", blinkPath]);
    } else {
      await runFfmpeg([
        "-i",
        cutoutPath,
        "-vf",
        "drawbox=x=iw*0.28:y=ih*0.30:w=iw*0.44:h=ih*0.04:color=black@0.85:t=fill",
        "-frames:v",
        "1",
        blinkPath,
      ]);
    }
  }

  let note = tierInfo.note;
  let tier = tierInfo.tier;
  if (tier === "B" && sourcePath) {
    const synced = await trySidecar(sourcePath, halfBodyPath);
    if (synced) {
      note = `${note} Sidecar returned ${path.basename(synced)}.`;
      return {
        cutoutPath: synced,
        halfBodyPath: synced,
        blinkPath,
        tier: "B",
        method: "lipsync-sidecar",
        note,
        transparent: false,
      };
    }
    tier = "A";
    note = `${note} Sidecar did not return a clip, so the CPU talking-head is used.`;
  }

  return {
    cutoutPath,
    halfBodyPath,
    blinkPath,
    tier,
    method,
    note: `${note} Cutout method: ${method}.`,
    transparent: method !== "placeholder",
  };
}

async function cutoutTo(source: string, dest: string): Promise<string> {
  if (await tryRembg(source, dest)) return "rembg";
  if (await tryImgly(source, dest)) return "imgly";
  try {
    await runFfmpeg([
      "-i",
      source,
      "-vf",
      "scale=720:960:force_original_aspect_ratio=increase,crop=720:960,format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lte(pow((X-W/2)/(W*0.42),2)+pow((Y-H*0.46)/(H*0.48),2),1),255,0)'",
      "-frames:v",
      "1",
      dest,
    ]);
    if (existsSync(dest)) return "ellipse-mask";
  } catch {
    // Fall through to a plain raster.
  }
  await runFfmpeg(["-i", source, "-vf", "scale=720:960:force_original_aspect_ratio=increase,crop=720:960", "-frames:v", "1", dest]);
  return source.endsWith("anchor.svg") ? "placeholder" : "raster";
}

async function tryRembg(source: string, dest: string): Promise<boolean> {
  try {
    await exec("rembg", ["i", source, dest], { timeout: 120_000 });
    return existsSync(dest);
  } catch {
    return false;
  }
}

async function tryImgly(source: string, dest: string): Promise<boolean> {
  try {
    const specifier = "@imgly/background-removal-node";
    const mod = (await import(/* webpackIgnore: true */ specifier)) as {
      removeBackground?: (input: string) => Promise<Blob | Buffer>;
    };
    if (!mod.removeBackground) return false;
    const result = await mod.removeBackground(source);
    const bytes = Buffer.isBuffer(result) ? result : Buffer.from(await result.arrayBuffer());
    await writeFile(dest, bytes);
    return existsSync(dest);
  } catch {
    return false;
  }
}

async function paintHalfBody(cutout: string, dest: string): Promise<void> {
  const suit = path.join(cacheDir(), "suit-base.png");
  if (!existsSync(suit)) {
    await runFfmpeg([
      "-f",
      "lavfi",
      "-i",
      "color=c=black@0.0:s=720x960,format=rgba",
      "-vf",
      "drawbox=x=120:y=560:w=480:h=400:color=0x14243f@1:t=fill,drawbox=x=330:y=540:w=60:h=220:color=0xd4a24c@1:t=fill",
      "-frames:v",
      "1",
      suit,
    ]);
  }
  await runFfmpeg([
    "-i",
    suit,
    "-i",
    cutout,
    "-filter_complex",
    "[1:v]scale=520:-1[head];[0:v][head]overlay=(W-w)/2:40:format=auto",
    "-frames:v",
    "1",
    dest,
  ]);
}

async function trySidecar(imagePath: string, fallback: string): Promise<string | null> {
  const url = getConfig().lipsyncUrl;
  if (!url) return null;
  try {
    const response = await fetch(url.replace(/\/$/, "") + "/lipsync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ imagePath, fallback }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as { outputPath?: string };
    if (payload.outputPath && existsSync(payload.outputPath)) return payload.outputPath;
    return null;
  } catch {
    return null;
  }
}
