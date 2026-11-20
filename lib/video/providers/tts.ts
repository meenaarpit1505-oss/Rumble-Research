import { execFile } from "child_process";
import { existsSync } from "fs";
import { mkdir, writeFile } from "fs/promises";
import path from "path";
import { promisify } from "util";
import { getConfig } from "@/lib/env";
import { measureMediaDuration } from "@/lib/media/voice";
import { secondsToFrames } from "@/lib/video/timeline";
import { tokenizeScriptWords } from "@/lib/video/providers/whisper";
import type { TTSProvider, TTSResult } from "@/lib/video/providers/types";

const exec = promisify(execFile);

export function estimateSpeechDurationSeconds(scriptText: string, wordsPerMinute = 148): number {
  const words = tokenizeScriptWords(scriptText);
  if (words.length === 0) return 8;
  const punctuationPauses = (scriptText.match(/[.!?;:]/g) ?? []).length * 0.32;
  const rawSeconds = (words.length / Math.max(90, wordsPerMinute)) * 60 + punctuationPauses;
  return Math.max(6, Math.min(600, Math.round(rawSeconds * 10) / 10));
}

/**
 * Generates a valid, self-contained 16-bit mono 24kHz PCM WAV file with
 * subtle, non-intrusive speech-envelope cadence pulses (very low volume warm hum)
 * so both HTML5 <audio> and Remotion's renderMedia AAC encoder have a real audio stream.
 */
export async function writeMockSpeechWav(
  outputPath: string,
  durationSeconds: number,
  scriptText: string,
): Promise<void> {
  await mkdir(path.dirname(outputPath), { recursive: true });
  const sampleRate = 24000;
  const numSamples = Math.max(sampleRate, Math.floor(durationSeconds * sampleRate));
  const dataSize = numSamples * 2;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16); // PCM chunk size
  buffer.writeUInt16LE(1, 20); // AudioFormat = 1 (PCM)
  buffer.writeUInt16LE(1, 22); // NumChannels = 1
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28); // ByteRate
  buffer.writeUInt16LE(2, 32); // BlockAlign
  buffer.writeUInt16LE(16, 34); // BitsPerSample
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);

  const words = tokenizeScriptWords(scriptText);
  const wordCount = Math.max(1, words.length);
  const samplesPerWord = Math.max(1, Math.floor(numSamples / wordCount));

  for (let i = 0; i < numSamples; i += 1) {
    const wordIdx = Math.min(wordCount - 1, Math.floor(i / samplesPerWord));
    const posInWord = (i % samplesPerWord) / samplesPerWord;
    const envelope = posInWord < 0.82 ? Math.sin((posInWord / 0.82) * Math.PI) : 0;
    const t = i / sampleRate;
    const baseFreq = 135 + ((wordIdx * 17) % 45);
    const wave =
      Math.sin(2 * Math.PI * baseFreq * t) * 0.65 +
      Math.sin(2 * Math.PI * (baseFreq * 2) * t) * 0.25 +
      Math.sin(2 * Math.PI * (baseFreq * 3) * t) * 0.1;
    // Keep amplitude gentle (~3.5% full scale) so it's audible as a pleasant soft synth cadence in demo mode
    const sample = Math.round(wave * envelope * 1100);
    buffer.writeInt16LE(sample, 44 + i * 2);
  }

  await writeFile(outputPath, buffer);
}

async function tryKokoroHttp(
  baseUrl: string,
  text: string,
  voice: string,
  outputPath: string,
): Promise<boolean> {
  const cleanUrl = baseUrl.replace(/\/$/, "");
  const endpoints = cleanUrl.endsWith("/tts") || cleanUrl.endsWith("/v1/audio/speech")
    ? [cleanUrl]
    : [`${cleanUrl}/tts`, `${cleanUrl}/v1/audio/speech`];

  for (const endpoint of endpoints) {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text,
          input: text,
          voice,
          model: "kokoro",
          response_format: "wav",
          outputPath,
        }),
        signal: AbortSignal.timeout(45_000),
      });
      if (!response.ok) continue;

      const contentType = response.headers.get("content-type") ?? "";
      if (contentType.includes("application/json")) {
        const payload = (await response.json()) as { audioPath?: string; audioBase64?: string };
        if (payload.audioBase64) {
          await mkdir(path.dirname(outputPath), { recursive: true });
          await writeFile(outputPath, Buffer.from(payload.audioBase64, "base64"));
          return true;
        }
        if (payload.audioPath && existsSync(payload.audioPath)) {
          return true;
        }
      } else {
        const arrayBuffer = await response.arrayBuffer();
        if (arrayBuffer.byteLength > 200) {
          await mkdir(path.dirname(outputPath), { recursive: true });
          await writeFile(outputPath, Buffer.from(arrayBuffer));
          return true;
        }
      }
    } catch {
      // Try next endpoint
    }
  }
  return false;
}

async function tryKokoroCli(
  cli: string,
  text: string,
  voice: string,
  outputPath: string,
): Promise<boolean> {
  await mkdir(path.dirname(outputPath), { recursive: true });
  await exec(cli, ["--text", text, "--voice", voice, "--output", outputPath], { timeout: 60_000 });
  return existsSync(outputPath);
}

export class KokoroTTSProvider implements TTSProvider {
  async synthesize(input: {
    text: string;
    outputPath: string;
    voice?: string;
    fps?: number;
  }): Promise<TTSResult> {
    const fps = input.fps ?? 30;
    const config = getConfig();
    const voice = input.voice || config.kokoroVoice || "af_heart";
    const estimatedSeconds = estimateSpeechDurationSeconds(input.text);

    if (config.kokoroUrl) {
      const ok = await tryKokoroHttp(config.kokoroUrl, input.text, voice, input.outputPath);
      if (ok && existsSync(input.outputPath)) {
        const measured = await measureMediaDuration(input.outputPath).catch(() => estimatedSeconds);
        return {
          audioPath: input.outputPath,
          durationSeconds: measured,
          durationInFrames: secondsToFrames(measured, fps),
          provider: "kokoro-http",
          fallbackUsed: false,
          note: `Synthesized voiceover via local Kokoro service (${Math.round(measured)}s, voice: ${voice}).`,
        };
      }
    }

    if (config.kokoroCli) {
      try {
        const ok = await tryKokoroCli(config.kokoroCli, input.text, voice, input.outputPath);
        if (ok && existsSync(input.outputPath)) {
          const measured = await measureMediaDuration(input.outputPath).catch(() => estimatedSeconds);
          return {
            audioPath: input.outputPath,
            durationSeconds: measured,
            durationInFrames: secondsToFrames(measured, fps),
            provider: "kokoro-cli",
            fallbackUsed: false,
            note: `Synthesized voiceover via Kokoro CLI (${Math.round(measured)}s, voice: ${voice}).`,
          };
        }
      } catch {
        // Fall back to mock WAV
      }
    }

    await writeMockSpeechWav(input.outputPath, estimatedSeconds, input.text);
    const measured = await measureMediaDuration(input.outputPath).catch(() => estimatedSeconds);
    return {
      audioPath: input.outputPath,
      durationSeconds: measured,
      durationInFrames: secondsToFrames(measured, fps),
      provider: "mock-wav",
      fallbackUsed: true,
      note: `Kokoro TTS not configured — generated local mock voice track (${Math.round(measured)}s) with estimated word cadence.`,
    };
  }
}
