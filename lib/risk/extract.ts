// Ingest + FFmpeg extraction: probe, SHA-256, 16 kHz mono WAV, ~12s audio chunks
// for fingerprinting, 1 keyframe every 2s, and a thumbnail candidate.
import { createHash } from "crypto";
import { createReadStream } from "fs";
import { mkdir, readdir } from "fs/promises";
import path from "path";
import { lastLines, run } from "@/lib/risk/proc";

export type ProbeResult = { durationSec: number | null; hasAudio: boolean; hasVideo: boolean; width: number | null; height: number | null };

export async function sha256File(file: string): Promise<string> {
  const hash = createHash("sha256");
  await new Promise<void>((resolve, reject) => {
    createReadStream(file).on("data", (d) => hash.update(d)).on("end", () => resolve()).on("error", reject);
  });
  return hash.digest("hex");
}

export async function probe(ffprobe: string, file: string): Promise<ProbeResult> {
  const r = await run(ffprobe, ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file], { timeoutMs: 60_000 });
  if (r.code !== 0) throw new Error(`ffprobe could not read the file: ${lastLines(r.stderr)}`);
  const j = JSON.parse(r.stdout) as {
    format?: { duration?: string };
    streams?: Array<{ codec_type?: string; width?: number; height?: number; duration?: string }>;
  };
  const streams = j.streams ?? [];
  const video = streams.find((s) => s.codec_type === "video");
  const d = Number(j.format?.duration ?? video?.duration);
  return {
    durationSec: Number.isFinite(d) && d > 0 ? d : null,
    hasAudio: streams.some((s) => s.codec_type === "audio"),
    hasVideo: Boolean(video),
    width: video?.width ?? null,
    height: video?.height ?? null,
  };
}

export type Extraction = {
  dir: string;
  audioPath: string | null;
  chunks: Array<{ index: number; path: string; startSec: number; endSec: number }>;
  framesDir: string | null;
  frames: Array<{ index: number; path: string; timeSec: number }>;
  thumbnailPath: string | null;
  intervalSec: number;
  chunkSec: number;
};

async function ff(ffmpeg: string, args: string[], what: string) {
  const r = await run(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", ...args], { timeoutMs: 30 * 60_000 });
  if (r.code !== 0) throw new Error(`ffmpeg ${what} failed: ${lastLines(r.stderr)}`);
}

export async function extractMedia(input: {
  ffmpeg: string;
  file: string;
  workDir: string;
  probe: ProbeResult;
  intervalSec: number;
  chunkSec: number;
  thumbnailPath?: string | null;
}): Promise<Extraction> {
  const dir = input.workDir;
  await mkdir(dir, { recursive: true });
  const out: Extraction = { dir, audioPath: null, chunks: [], framesDir: null, frames: [], thumbnailPath: input.thumbnailPath ?? null, intervalSec: input.intervalSec, chunkSec: input.chunkSec };

  const jobs: Promise<void>[] = [];
  if (input.probe.hasAudio) {
    jobs.push(
      (async () => {
        const audio = path.join(dir, "audio-16k.wav");
        await ff(input.ffmpeg, ["-i", input.file, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", audio], "audio extraction");
        out.audioPath = audio;
        const chunkDir = path.join(dir, "chunks");
        await mkdir(chunkDir, { recursive: true });
        // 44.1 kHz chunks for fingerprinting (music recognisers prefer full-band audio).
        await ff(
          input.ffmpeg,
          ["-i", input.file, "-vn", "-ac", "1", "-ar", "44100", "-c:a", "libmp3lame", "-b:a", "128k", "-f", "segment", "-segment_time", String(input.chunkSec), "-reset_timestamps", "1", path.join(chunkDir, "chunk-%04d.mp3")],
          "audio chunking",
        );
        const names = (await readdir(chunkDir)).filter((n) => n.endsWith(".mp3")).sort();
        out.chunks = names.map((n, i) => ({
          index: i,
          path: path.join(chunkDir, n),
          startSec: i * input.chunkSec,
          endSec: Math.min((i + 1) * input.chunkSec, input.probe.durationSec ?? (i + 1) * input.chunkSec),
        }));
      })(),
    );
  }
  if (input.probe.hasVideo) {
    jobs.push(
      (async () => {
        const framesDir = path.join(dir, "frames");
        await mkdir(framesDir, { recursive: true });
        await ff(
          input.ffmpeg,
          ["-i", input.file, "-an", "-vf", `fps=1/${input.intervalSec},scale='min(960,iw)':-2`, "-q:v", "3", path.join(framesDir, "frame-%05d.jpg")],
          "keyframe extraction",
        );
        const names = (await readdir(framesDir)).filter((n) => n.endsWith(".jpg")).sort();
        out.framesDir = framesDir;
        out.frames = names.map((n, i) => ({ index: i, path: path.join(framesDir, n), timeSec: i * input.intervalSec }));
        if (!out.thumbnailPath && out.frames.length) {
          // No uploaded thumbnail: use the frame ~10% in, which is what most players auto-pick.
          out.thumbnailPath = out.frames[Math.min(out.frames.length - 1, Math.floor(out.frames.length * 0.1))].path;
        }
      })(),
    );
  }
  await Promise.all(jobs);
  return out;
}
