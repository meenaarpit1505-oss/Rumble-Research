import { spawn } from "child_process";
import { writeFile } from "fs/promises";
import { getConfig } from "@/lib/env";
import { writeSilentAudio } from "@/lib/media/ffmpeg";
import { alignBeatsToDuration, scriptDuration, type ScriptBeat } from "@/lib/media/script";

export type VoiceResult = {
  kind: "elevenlabs" | "silent";
  duration: number;
  beats: ScriptBeat[];
};

export function measureMediaDuration(file: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]);
    let out = "";
    child.stdout.on("data", (chunk: Buffer) => {
      out += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      const value = Number(out.trim());
      if (code === 0 && Number.isFinite(value) && value > 0) resolve(value);
      else reject(new Error("Could not measure audio duration."));
    });
  });
}

export async function synthesizeVoice(beats: ScriptBeat[], output: string, seconds: number): Promise<VoiceResult> {
  const config = getConfig();
  const text = beats.map((beat) => beat.text).join(" ");
  if (config.elevenLabsKey) {
    try {
      const timed = await elevenWithTimestamps(text, config.elevenLabsKey, config.elevenLabsVoiceId, output);
      if (timed) {
        const duration = await measureMediaDuration(output).catch(() => timed.duration);
        return { kind: "elevenlabs", duration, beats: beatsFromAlignment(beats, timed.ends, duration) };
      }
    } catch {
      // Fall through to silence so a missing or rejected key never stops the render.
    }
  }
  await writeSilentAudio(output, seconds);
  const duration = await measureMediaDuration(output).catch(() => seconds);
  return { kind: "silent", duration, beats: alignBeatsToDuration(beats, duration) };
}

async function elevenWithTimestamps(text: string, key: string, voiceId: string, output: string): Promise<{ duration: number; ends: number[] } | null> {
  const response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}/with-timestamps`, {
    method: "POST",
    headers: { "xi-api-key": key, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ text: text.slice(0, 4500), model_id: "eleven_multilingual_v2" }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!response.ok) return null;
  const payload = (await response.json()) as {
    audio_base64?: string;
    alignment?: { character_end_times_seconds?: number[] };
  };
  if (!payload.audio_base64) return null;
  await writeFile(output, Buffer.from(payload.audio_base64, "base64"));
  const ends = payload.alignment?.character_end_times_seconds ?? [];
  const duration = ends.length ? ends[ends.length - 1] : 0;
  return { duration, ends };
}

function beatsFromAlignment(beats: ScriptBeat[], ends: number[], duration: number): ScriptBeat[] {
  if (ends.length < 2) return alignBeatsToDuration(beats, duration || scriptDuration(beats));
  const full = beats.map((beat) => beat.text).join(" ");
  let cursor = 0;
  const timed = beats.map((beat) => {
    const startChar = full.indexOf(beat.text, cursor);
    const from = startChar >= 0 ? startChar : cursor;
    const to = Math.min(ends.length - 1, from + beat.text.length);
    const start = ends[Math.max(0, from - 1)] ?? 0;
    const end = ends[to] ?? duration;
    cursor = to;
    return { text: beat.text, seconds: Math.max(1, end - start) };
  });
  const sum = timed.reduce((total, beat) => total + beat.seconds, 0);
  if (duration > 0 && Math.abs(sum - duration) > 1) return alignBeatsToDuration(timed, duration);
  return timed;
}
