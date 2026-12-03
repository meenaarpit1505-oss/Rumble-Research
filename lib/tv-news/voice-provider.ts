import { createHash } from "crypto";
import { execFile } from "child_process";
import { existsSync } from "fs";
import { mkdir, readFile, writeFile } from "fs/promises";
import path from "path";
import { promisify } from "util";
import { getConfig } from "@/lib/env";
import { runFfmpeg } from "@/lib/media/ffmpeg";
import { splitSentences } from "@/lib/tv-news/director";
import { stripCueTags } from "@/lib/tv-news/emphasis";
import { estimateWordTimings, WhisperTranscriptProvider } from "@/lib/video/providers/whisper";
import { KokoroTTSProvider } from "@/lib/video/providers/tts";
import type { WordTiming } from "@/lib/tv-news/schema";

const exec = promisify(execFile);

export type VoiceEngine = "chatterbox" | "openvoice" | "elevenlabs" | "upload" | "kokoro" | "edge-tts" | "mock";

export type VoiceProfile = {
  provider: VoiceEngine;
  samplePath: string | null;
  rate: number;
  emphasis: number;
  elevenVoiceId: string;
};

const DEFAULT_PROFILE: VoiceProfile = {
  provider: "chatterbox",
  samplePath: null,
  rate: 1,
  emphasis: 0.4,
  elevenVoiceId: "",
};

export function voiceDir(): string {
  return path.join(process.cwd(), "storage", "voices");
}

export function profilePath(): string {
  return path.join(voiceDir(), "profile.json");
}

export async function readVoiceProfile(): Promise<VoiceProfile> {
  try {
    const raw = JSON.parse(await readFile(profilePath(), "utf8")) as Partial<VoiceProfile>;
    return { ...DEFAULT_PROFILE, ...raw, rate: Number(raw.rate ?? 1) || 1, emphasis: Number(raw.emphasis ?? 0.4) || 0.4 };
  } catch {
    return { ...DEFAULT_PROFILE };
  }
}

export async function writeVoiceProfile(patch: Partial<VoiceProfile>): Promise<VoiceProfile> {
  const next = { ...(await readVoiceProfile()), ...patch };
  await mkdir(voiceDir(), { recursive: true });
  await writeFile(profilePath(), JSON.stringify(next, null, 2), "utf8");
  return next;
}

export function estimateVoiceCost(engine: VoiceEngine, characters: number): { usd: number; note: string } {
  if (engine !== "elevenlabs") {
    return { usd: 0, note: "Local or fallback voice. No hosted speech fee from this desk." };
  }
  const rate = Number(process.env.ELEVENLABS_USD_PER_1K_CHARS || "0.1");
  const per = Number.isFinite(rate) ? rate : 0.1;
  const usd = Math.round((Math.max(0, characters) / 1000) * per * 100) / 100;
  return {
    usd,
    note: `Estimate only. ElevenLabs public Flash pricing is often near $${per.toFixed(2)} per 1,000 characters. Instant Voice Clone needs a paid plan. Set ELEVENLABS_USD_PER_1K_CHARS to match your invoice. A preview spends credits.`,
  };
}

export function selectVoiceEngine(input: {
  requested?: string;
  elevenKey: string;
  cloneUrl: string;
  hasSample: boolean;
  kokoro: boolean;
}): { engine: VoiceEngine; notice: string } {
  const requested = (input.requested || "chatterbox").toLowerCase();
  if (requested === "upload") return { engine: "upload", notice: "Using the recording or file you uploaded." };
  if (requested === "elevenlabs") {
    if (input.elevenKey) return { engine: "elevenlabs", notice: "ElevenLabs is selected." };
    return { engine: input.kokoro ? "kokoro" : "mock", notice: "missing ElevenLabs: set ELEVENLABS_API_KEY. Falling back." };
  }
  if (requested === "kokoro") return { engine: input.kokoro ? "kokoro" : "mock", notice: input.kokoro ? "Kokoro selected." : "Kokoro is not configured." };
  if (requested === "edge-tts") return { engine: "edge-tts", notice: "edge-tts selected." };
  if ((requested === "chatterbox" || requested === "openvoice") && input.cloneUrl && input.hasSample) {
    return { engine: requested, notice: `${requested} sidecar selected.` };
  }
  if (requested === "chatterbox" || requested === "openvoice" || requested === "auto") {
    const missing = !input.cloneUrl
      ? "missing voice clone: set VOICE_CLONE_URL or start voice-py."
      : "Upload a 20 to 60 second sample before cloning.";
    if (input.kokoro) return { engine: "kokoro", notice: `${missing} Kokoro will speak this pass.` };
    return { engine: "edge-tts", notice: `${missing} edge-tts is next, then a local cadence track.` };
  }
  return { engine: "mock", notice: "No voice provider matched. A local cadence track will be used." };
}

export async function cleanNarration(inputPath: string, outputPath: string): Promise<{ path: string; notice: string }> {
  await mkdir(path.dirname(outputPath), { recursive: true });
  try {
    await runFfmpeg(["-i", inputPath, "-af", "afftdn=nr=12:nf=-25,loudnorm=I=-16:TP=-1.5:LRA=11", outputPath]);
    return { path: outputPath, notice: "Noise reduction and -16 LUFS loudness were applied." };
  } catch {
    try {
      await runFfmpeg(["-i", inputPath, "-af", "loudnorm=I=-16:TP=-1.5:LRA=11", outputPath]);
      return { path: outputPath, notice: "afftdn was unavailable. Loudness was still set near -16 LUFS." };
    } catch (error) {
      await runFfmpeg(["-i", inputPath, outputPath]);
      return { path: outputPath, notice: `Audio cleanup was skipped (${error instanceof Error ? error.message.slice(0, 120) : "ffmpeg"}).` };
    }
  }
}

export async function alignNarration(text: string, audioPath: string | null, durationSeconds: number, fps: number): Promise<{ words: WordTiming[]; note: string }> {
  if (audioPath && existsSync(audioPath)) {
    const whisper = new WhisperTranscriptProvider();
    const result = await whisper.transcribe({ audioPath, scriptText: text, durationSeconds, fps });
    if (result.words.length > 0) return { words: result.words, note: result.note };
  }
  return { words: estimateWordTimings(text, durationSeconds, fps), note: "Word times were estimated from the script. faster-whisper was not used." };
}

async function cloneWithSidecar(text: string, samplePath: string, engine: "chatterbox" | "openvoice", dest: string, rate: number): Promise<void> {
  const config = getConfig();
  const sentences = splitSentences(text);
  const chunks = sentences.length > 0 ? sentences : [text];
  const parts: string[] = [];
  for (let index = 0; index < chunks.length; index += 1) {
    const response = await fetch(`${config.voiceCloneUrl.replace(/\/$/, "")}/clone`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: chunks[index], samplePath, engine, rate }),
      signal: AbortSignal.timeout(180_000),
    });
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(detail.slice(0, 240) || `Voice sidecar returned ${response.status}.`);
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    const part = dest.replace(/\.wav$/i, `-${index}.wav`);
    await writeFile(part, bytes);
    parts.push(part);
  }
  if (parts.length === 1) {
    await runFfmpeg(["-i", parts[0], "-af", "loudnorm=I=-16:TP=-1.5:LRA=11", dest]);
    return;
  }
  const list = dest.replace(/\.wav$/i, "-list.txt");
  await writeFile(list, parts.map((part) => `file '${part.replace(/'/g, "'\\''")}'`).join("\n"), "utf8");
  const joined = dest.replace(/\.wav$/i, "-joined.wav");
  await runFfmpeg(["-f", "concat", "-safe", "0", "-i", list, "-c", "copy", joined]);
  await runFfmpeg(["-i", joined, "-af", "loudnorm=I=-16:TP=-1.5:LRA=11", dest]);
}

async function elevenSpeak(text: string, dest: string, voiceId: string): Promise<void> {
  const config = getConfig();
  const response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`, {
    method: "POST",
    headers: {
      "xi-api-key": config.elevenLabsKey,
      "Content-Type": "application/json",
      Accept: "audio/mpeg",
    },
    body: JSON.stringify({ text, model_id: "eleven_flash_v2_5" }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new Error(`ElevenLabs returned ${response.status}.`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const mp3 = dest.replace(/\.wav$/i, ".mp3");
  await writeFile(mp3, bytes);
  await runFfmpeg(["-i", mp3, "-af", "loudnorm=I=-16:TP=-1.5:LRA=11", dest]);
}

export async function createElevenVoiceFromSample(samplePath: string, name: string): Promise<{ voiceId: string | null; notice: string }> {
  const config = getConfig();
  if (!config.elevenLabsKey) return { voiceId: null, notice: "missing ElevenLabs: set ELEVENLABS_API_KEY" };
  try {
    const bytes = await readFile(samplePath);
    const form = new FormData();
    form.append("name", name || "Heartland anchor");
    form.append("files", new Blob([new Uint8Array(bytes)]), path.basename(samplePath));
    const response = await fetch("https://api.elevenlabs.io/v1/voices/add", {
      method: "POST",
      headers: { "xi-api-key": config.elevenLabsKey },
      body: form,
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) return { voiceId: null, notice: `ElevenLabs voice create returned ${response.status}.` };
    const payload = (await response.json()) as { voice_id?: string };
    if (!payload.voice_id) return { voiceId: null, notice: "ElevenLabs did not return a voice id." };
    return { voiceId: payload.voice_id, notice: "ElevenLabs Instant Voice Clone was created from the sample." };
  } catch (error) {
    return { voiceId: null, notice: error instanceof Error ? error.message : "ElevenLabs voice create failed." };
  }
}

export async function synthesizeNarration(input: {
  text: string;
  dest: string;
  fps: number;
  requested?: string;
  uploadPath?: string | null;
}): Promise<{ path: string | null; engine: VoiceEngine; notice: string; words: WordTiming[] }> {
  const config = getConfig();
  const profile = await readVoiceProfile();
  const text = stripCueTags(input.text);
  input = { ...input, text };
  const choice = selectVoiceEngine({
    requested: input.requested || profile.provider,
    elevenKey: config.elevenLabsKey,
    cloneUrl: config.voiceCloneUrl,
    hasSample: Boolean(profile.samplePath && existsSync(profile.samplePath)),
    kokoro: Boolean(config.kokoroUrl || config.kokoroCli),
  });
  await mkdir(path.dirname(input.dest), { recursive: true });
  try {
    if (choice.engine === "upload" && input.uploadPath && existsSync(input.uploadPath)) {
      const cleaned = await cleanNarration(input.uploadPath, input.dest);
      const aligned = await alignNarration(input.text, cleaned.path, 60, input.fps);
      return { path: cleaned.path, engine: "upload", notice: `${choice.notice} ${cleaned.notice} ${aligned.note}`, words: aligned.words };
    }
    if ((choice.engine === "chatterbox" || choice.engine === "openvoice") && profile.samplePath) {
      await cloneWithSidecar(input.text, profile.samplePath, choice.engine, input.dest, profile.rate);
      const aligned = await alignNarration(input.text, input.dest, 60, input.fps);
      return { path: input.dest, engine: choice.engine, notice: `${choice.notice} Normalized to about -16 LUFS. ${aligned.note}`, words: aligned.words };
    }
    if (choice.engine === "elevenlabs") {
      const voiceId = profile.elevenVoiceId || config.elevenLabsVoiceId;
      if (!voiceId) return { path: null, engine: "mock", notice: "missing ElevenLabs voice: set ELEVENLABS_VOICE_ID or create one from the sample.", words: [] };
      await elevenSpeak(input.text, input.dest, voiceId);
      const aligned = await alignNarration(input.text, input.dest, 60, input.fps);
      return { path: input.dest, engine: "elevenlabs", notice: `${choice.notice} ${aligned.note}`, words: aligned.words };
    }
    if (choice.engine === "kokoro") {
      const tts = new KokoroTTSProvider();
      const result = await tts.synthesize({ text: input.text, outputPath: input.dest, fps: input.fps });
      return { path: result.audioPath, engine: result.fallbackUsed ? "mock" : "kokoro", notice: `${choice.notice} ${result.note}`, words: [] };
    }
    if (choice.engine === "edge-tts") {
      const mp3 = input.dest.replace(/\.wav$/i, ".mp3");
      const textFile = input.dest.replace(/\.wav$/i, ".txt");
      await writeFile(textFile, input.text, "utf8");
      await exec("edge-tts", ["--voice", config.edgeTtsVoice || "en-US-ChristopherNeural", "--file", textFile, "--write-media", mp3], {
        timeout: 180_000,
      });
      await runFfmpeg(["-i", mp3, "-af", "loudnorm=I=-16:TP=-1.5:LRA=11", input.dest]);
      const aligned = await alignNarration(input.text, input.dest, 60, input.fps);
      return { path: input.dest, engine: "edge-tts", notice: `${choice.notice} ${aligned.note}`, words: aligned.words };
    }
  } catch (error) {
    return {
      path: null,
      engine: "mock",
      notice: `${choice.notice} Voice step failed (${error instanceof Error ? error.message.slice(0, 180) : "failed"}). A cadence track will be used.`,
      words: [],
    };
  }
  return { path: null, engine: "mock", notice: choice.notice, words: [] };
}

export function sampleHash(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex").slice(0, 16);
}
