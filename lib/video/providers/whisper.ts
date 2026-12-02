import { execFile } from "child_process";
import { existsSync } from "fs";
import { readFile } from "fs/promises";
import { promisify } from "util";
import { getConfig } from "@/lib/env";
import { secondsToFrames, type WordTiming } from "@/lib/video/timeline";
import type { TranscriptProvider, TranscriptResult } from "@/lib/video/providers/types";

const exec = promisify(execFile);

export function tokenizeScriptWords(scriptText: string): string[] {
  return scriptText
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
}

export function estimateWordWeight(word: string): number {
  const clean = word.replace(/[^a-zA-Z0-9]/g, "");
  const charFactor = Math.max(1, Math.min(12, clean.length)) * 0.22;
  let pauseBonus = 0;
  if (/[.!?]$/.test(word)) pauseBonus = 1.15;
  else if (/[;:—-]$/.test(word)) pauseBonus = 0.65;
  else if (/[,]$/.test(word)) pauseBonus = 0.4;
  return 0.65 + charFactor + pauseBonus;
}

export function estimateWordTimings(
  scriptText: string,
  durationSeconds: number,
  fps = 30,
): WordTiming[] {
  const tokens = tokenizeScriptWords(scriptText);
  if (tokens.length === 0) return [];

  const totalFrames = Math.max(tokens.length * 2, secondsToFrames(Math.max(1, durationSeconds), fps));
  const leadInFrames = Math.min(6, Math.floor(totalFrames * 0.02));
  const tailOutFrames = Math.min(8, Math.floor(totalFrames * 0.02));
  const usableFrames = Math.max(tokens.length, totalFrames - leadInFrames - tailOutFrames);

  const weights = tokens.map(estimateWordWeight);
  const weightSum = weights.reduce((acc, value) => acc + value, 0) || tokens.length;

  let cursor = leadInFrames;
  return tokens.map((word, index) => {
    const share = (weights[index] / weightSum) * usableFrames;
    const isLast = index === tokens.length - 1;
    const rawEnd = isLast
      ? totalFrames - tailOutFrames
      : Math.round(leadInFrames + weights.slice(0, index + 1).reduce((a, b) => a + b, 0) / weightSum * usableFrames);
    const startFrame = Math.min(cursor, Math.max(0, totalFrames - 2));
    const hasPause = /[,.!?;:]$/.test(word);
    const pauseGap = hasPause && !isLast && share > 4 ? 1 : 0;
    const endFrame = Math.max(startFrame + 1, Math.min(totalFrames, rawEnd - pauseGap));
    cursor = Math.max(endFrame + pauseGap, startFrame + 1);
    return {
      word,
      startFrame,
      endFrame,
    };
  });
}

async function tryWhisperHttp(
  url: string,
  audioPath: string,
  fps: number,
): Promise<WordTiming[] | null> {
  if (!existsSync(audioPath)) return null;
  const endpoint = url.endsWith("/transcribe") || url.endsWith("/v1/audio/transcriptions")
    ? url
    : `${url.replace(/\/$/, "")}/transcribe`;

  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ audioPath, fps }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) return null;
  const payload = (await response.json()) as {
    words?: Array<{ word?: string; start?: number; end?: number; startFrame?: number; endFrame?: number }>;
  };
  if (!Array.isArray(payload.words) || payload.words.length === 0) return null;

  return payload.words
    .map((item) => {
      const text = (item.word ?? "").trim();
      if (!text) return null;
      const startFrame =
        typeof item.startFrame === "number"
          ? Math.max(0, Math.round(item.startFrame))
          : Math.max(0, Math.round((item.start ?? 0) * fps));
      const endFrame =
        typeof item.endFrame === "number"
          ? Math.max(startFrame + 1, Math.round(item.endFrame))
          : Math.max(startFrame + 1, Math.round((item.end ?? 0) * fps));
      return { word: text, startFrame, endFrame };
    })
    .filter((item): item is WordTiming => item !== null);
}

async function tryWhisperCli(
  cli: string,
  audioPath: string,
  fps: number,
): Promise<WordTiming[] | null> {
  if (!existsSync(audioPath)) return null;
  const jsonBase = `${audioPath}.whisper`;
  await exec(cli, ["-f", audioPath, "-oj", "-of", jsonBase, "-ml", "1"]);
  const jsonFile = `${jsonBase}.json`;
  if (!existsSync(jsonFile)) return null;
  const raw = JSON.parse(await readFile(jsonFile, "utf8")) as {
    transcription?: Array<{ text?: string; offsets?: { from?: number; to?: number } }>;
  };
  const items = raw.transcription ?? [];
  const words: WordTiming[] = [];
  for (const item of items) {
    const word = (item.text ?? "").trim();
    if (!word) continue;
    const startMs = item.offsets?.from ?? 0;
    const endMs = Math.max(startMs + 40, item.offsets?.to ?? startMs + 150);
    const startFrame = Math.max(0, Math.round((startMs / 1000) * fps));
    const endFrame = Math.max(startFrame + 1, Math.round((endMs / 1000) * fps));
    words.push({ word, startFrame, endFrame });
  }
  return words.length > 0 ? words : null;
}

export class WhisperTranscriptProvider implements TranscriptProvider {
  async transcribe(input: {
    audioPath: string | null;
    scriptText: string;
    durationSeconds: number;
    fps?: number;
  }): Promise<TranscriptResult> {
    const fps = input.fps ?? 30;
    const config = getConfig();

    if (config.whisperUrl && input.audioPath) {
      try {
        const words = await tryWhisperHttp(config.whisperUrl, input.audioPath, fps);
        if (words && words.length > 0) {
          return {
            words,
            provider: "whisper-http",
            fallbackUsed: false,
            note: `Word timestamps extracted via local Whisper service (${words.length} words).`,
          };
        }
      } catch {
        // Fall through to CLI or estimator
      }
    }

    if (config.whisperCli && input.audioPath) {
      try {
        const words = await tryWhisperCli(config.whisperCli, input.audioPath, fps);
        if (words && words.length > 0) {
          return {
            words,
            provider: "whisper-cli",
            fallbackUsed: false,
            note: `Word timestamps extracted via Whisper CLI (${words.length} words).`,
          };
        }
      } catch {
        // Fall through to deterministic estimator
      }
    }

    const words = estimateWordTimings(input.scriptText, input.durationSeconds, fps);
    return {
      words,
      provider: "estimated",
      fallbackUsed: true,
      note: `Whisper not configured — estimated ${words.length} word timestamps from word length & speaking rate.`,
    };
  }
}
