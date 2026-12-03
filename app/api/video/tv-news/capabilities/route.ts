import { execFile } from "child_process";
import { NextResponse } from "next/server";
import { promisify } from "util";
import { getConfig } from "@/lib/env";
import { findChromeExecutable } from "@/lib/tv-news/remotion-layer";
import { sessionStatus } from "@/lib/tv-news/rumble-upload";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const exec = promisify(execFile);

export async function GET() {
  const config = getConfig();
  const notices: string[] = [];
  if (!config.pexelsKey) notices.push("PEXELS_API_KEY is empty. Pexels stills are off and generated plates are used.");
  if (!config.pixabayKey) notices.push("PIXABAY_API_KEY is empty. Pixabay stills are off.");
  if (!config.llmApiKey || !config.llmBaseUrl || !config.llmModel) {
    notices.push("LLM_BASE_URL, LLM_API_KEY, and LLM_MODEL are not all set. Script assist will only use your text and source URLs.");
  }
  if (!config.kokoroUrl && !config.kokoroCli) {
    notices.push("Kokoro is not configured. Voice falls through to edge-tts, then a local cadence track.");
  }
  let edge = false;
  try {
    await exec(process.platform === "win32" ? "where" : "which", ["edge-tts"], { timeout: 3000 });
    edge = true;
  } catch {
    notices.push("edge-tts is not on PATH. Install it with pip if you want the Christopher or Guy neural voices.");
  }
  let gpu = false;
  try {
    await exec("nvidia-smi", ["-L"], { timeout: 3000 });
    gpu = true;
  } catch {
    notices.push("No NVIDIA GPU was found. The anchor uses the CPU talking-head.");
  }
  if (gpu && !config.lipsyncUrl) {
    notices.push("A GPU is present, but MUSETALK_URL / LIPSYNC_URL is empty, so lip-sync stays on Tier A.");
  }
  if (!config.replicateToken) notices.push("missing Replicate: set REPLICATE_API_TOKEN");
  if (!config.falKey) notices.push("missing fal: set FAL_KEY");
  if (!config.avatarAnimatorUrl) notices.push("missing avatar sidecar: set AVATAR_ANIMATOR_URL");
  if (!config.syncApiKey) notices.push("missing Sync Labs: set SYNC_API_KEY");
  if (!config.voiceCloneUrl) notices.push("missing voice clone: set VOICE_CLONE_URL (free local Chatterbox sidecar).");
  if (!config.elevenLabsKey) notices.push("missing ElevenLabs: set ELEVENLABS_API_KEY");
  const session = sessionStatus();
  if (!session.ok) notices.push(session.notice);
  if (!(await findChromeExecutable())) {
    notices.push("missing Chromium: set REMOTION_CHROME_EXECUTABLE. ffmpeg graphics are used.");
  }
  return NextResponse.json({
    pexels: Boolean(config.pexelsKey),
    pixabay: Boolean(config.pixabayKey),
    llm: Boolean(config.llmApiKey && config.llmBaseUrl && config.llmModel),
    kokoro: Boolean(config.kokoroUrl || config.kokoroCli),
    edgeTts: edge,
    gpu,
    lipsync: Boolean(config.lipsyncUrl),
    replicate: Boolean(config.replicateToken),
    fal: Boolean(config.falKey),
    avatarSidecar: Boolean(config.avatarAnimatorUrl),
    sync: Boolean(config.syncApiKey),
    voiceClone: Boolean(config.voiceCloneUrl),
    elevenlabs: Boolean(config.elevenLabsKey),
    rumbleSession: session.ok,
    notices,
  });
}
