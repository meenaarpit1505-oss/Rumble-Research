import { spawn } from "child_process";
import { existsSync } from "fs";
import { mkdir, writeFile } from "fs/promises";
import path from "path";
import ffmpeg from "fluent-ffmpeg";
import { rendersDir } from "@/lib/storage";

export function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", ["-y", ...args], { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = `${stderr}${chunk.toString()}`.slice(-4000);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `ffmpeg exited ${code}`));
    });
  });
}

export async function ensureDir(dir: string) {
  await mkdir(dir, { recursive: true });
}

export function escapeFilterPath(filePath: string): string {
  return filePath.replace(/\\/g, "\\\\").replace(/:/g, "\\:").replace(/'/g, "\\'");
}

export function stitchWithCaptions(input: { video: string; audio: string; srt: string; output: string; width: number; height: number; style?: string }): Promise<void> {
  const style = input.style ? `:force_style='${input.style}'` : "";
  const filter = `scale=${input.width}:${input.height}:force_original_aspect_ratio=increase,crop=${input.width}:${input.height},subtitles='${escapeFilterPath(input.srt)}'${style}`;
  return new Promise((resolve, reject) => {
    ffmpeg()
      .input(input.video)
      .input(input.audio)
      .videoFilters(filter)
      .outputOptions(["-c:v libx264", "-preset ultrafast", "-pix_fmt yuv420p", "-c:a aac", "-shortest", "-movflags +faststart"])
      .on("end", () => resolve())
      .on("error", (error: Error) => reject(error))
      .save(input.output);
  });
}

export function cutClip(input: { source: string; output: string; start: number; duration: number; width: number; height: number }): Promise<void> {
  const filter = `scale=${input.width}:${input.height}:force_original_aspect_ratio=increase,crop=${input.width}:${input.height}`;
  return new Promise((resolve, reject) => {
    ffmpeg(input.source)
      .setStartTime(input.start)
      .duration(input.duration)
      .videoFilters(filter)
      .outputOptions(["-c:v libx264", "-preset ultrafast", "-pix_fmt yuv420p", "-c:a aac", "-movflags +faststart"])
      .on("end", () => resolve())
      .on("error", (error: Error) => reject(error))
      .save(input.output);
  });
}

export async function writeSilentAudio(output: string, seconds: number) {
  await runFfmpeg([
    "-f",
    "lavfi",
    "-i",
    "anullsrc=r=44100:cl=stereo",
    "-t",
    String(seconds),
    "-c:a",
    "aac",
    output,
  ]);
}

export async function writeColorClip(output: string, seconds: number, color: string, label: string) {
  const safe = label.replace(/'/g, "").replace(/:/g, " ").slice(0, 42);
  await runFfmpeg([
    "-f",
    "lavfi",
    "-i",
    `color=c=${color}:s=1920x1080:d=${seconds}`,
    "-vf",
    `drawtext=${fontFilter()}text='${safe}':fontcolor=white:fontsize=48:x=(w-text_w)/2:y=(h-text_h)/2`,
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "-pix_fmt",
    "yuv420p",
    "-an",
    output,
  ]);
}

export async function concatClips(clips: string[], output: string, listPath: string) {
  const body = clips.map((clip) => `file '${clip.replace(/'/g, "'\\''")}'`).join("\n");
  await writeFile(listPath, body);
  await runFfmpeg(["-f", "concat", "-safe", "0", "-i", listPath, "-c", "copy", output]);
}

export function renderDir(): string {
  return rendersDir();
}

export function fontFile(): string | null {
  const bundled = ["Oswald-Medium.ttf", "Inter-Regular.ttf", "BebasNeue-Regular.ttf"].map((name) =>
    path.join(process.cwd(), "public", "fonts", name),
  );
  const candidates = [
    ...bundled,
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/Library/Fonts/Arial.ttf",
    "/System/Library/Fonts/Supplemental/Arial.ttf",
    "C:/Windows/Fonts/arial.ttf",
  ];
  return candidates.find((file) => existsSync(file)) ?? null;
}

export function fontFilter(): string {
  const font = fontFile();
  if (!font) return "";
  return `fontfile=${font.replace(/\\/g, "/").replace(/:/g, "\\:")}:`;
}
