import { execFile } from "child_process";
import { existsSync } from "fs";
import { promisify } from "util";
import { friendlyDbError, prisma } from "@/lib/db";
import { getConfig } from "@/lib/env";
import type { DoctorCheck } from "@/lib/doctor-types";
import { profileDir, proxyList, storageStatePath } from "@/lib/scrapers/session-fetch";

const exec = promisify(execFile);

export type { DoctorCheck };

async function commandOk(command: string, args: string[]): Promise<boolean> {
  try {
    await exec(command, args);
    return true;
  } catch {
    return false;
  }
}

async function urlReachable(url: string): Promise<boolean> {
  if (!url) return false;
  try {
    const clean = url.replace(/\/$/, "");
    const target = clean.endsWith("/v1") ? `${clean}/models` : `${clean}/health`;
    const res = await fetch(target, { method: "GET", signal: AbortSignal.timeout(1500) });
    return res.ok || res.status === 401;
  } catch {
    return false;
  }
}

export async function runDoctor(): Promise<DoctorCheck[]> {
  const config = getConfig();
  const ffmpeg = await commandOk("ffmpeg", ["-version"]);
  const ffprobe = await commandOk("ffprobe", ["-version"]);
  let browser = false;
  try {
    const { chromium } = await import("playwright");
    browser = chromium.executablePath() ? existsSync(chromium.executablePath()) : false;
  } catch {
    browser = false;
  }
  const [llmOk, kokoroHttpOk, whisperHttpOk, musetalkHttpOk] = await Promise.all([
    urlReachable(config.videoLlmBaseUrl),
    urlReachable(config.kokoroUrl),
    urlReachable(config.whisperUrl),
    urlReachable(config.musetalkUrl),
  ]);
  const kokoroOk = kokoroHttpOk || Boolean(config.kokoroCli && existsSync(config.kokoroCli));
  const whisperOk = whisperHttpOk || Boolean(config.whisperCli && existsSync(config.whisperCli));
  const remotionEntry = existsSync("remotion/index.ts");
  let database = false;
  let databaseDetail = "Could not open the SQLite file.";
  try {
    await prisma.$queryRaw`SELECT 1`;
    database = true;
    databaseDetail = "Postgres is ready.";
  } catch (error) {
    databaseDetail = friendlyDbError(error, databaseDetail);
  }
  const proxy = proxyList();
  const session = storageStatePath();
  const profile = profileDir();
  let competitorCount = 0;
  let keywordSnapshotCount = 0;
  let myChannelConfigured = Boolean(config.myChannelUrl);
  let myChannelDetail = config.myChannelUrl ? `Channel URL set (${config.myChannelUrl}).` : "No Rumble channel URL saved yet.";
  if (database) {
    try {
      const [comp, snaps, myProf] = await Promise.all([
        prisma.competitorChannel.count(),
        prisma.keywordSnapshot.count(),
        prisma.myChannelProfile.findFirst({ select: { channelUrl: true, name: true, videoCount: true } }),
      ]);
      competitorCount = comp;
      keywordSnapshotCount = snaps;
      if (myProf) {
        myChannelConfigured = true;
        myChannelDetail = `${myProf.name} (${myProf.channelUrl}) · ${myProf.videoCount} videos tracked.`;
      }
    } catch {
      // tables may not be migrated yet
    }
  }
  return [
    {
      id: "ffmpeg",
      label: "ffmpeg",
      ok: ffmpeg && ffprobe,
      detail: ffmpeg ? "ffmpeg and ffprobe are on your PATH." : "ffmpeg was not found.",
      fix: "macOS: brew install ffmpeg. Windows: winget install Gyan.FFmpeg. Linux: sudo apt-get install -y ffmpeg. Then open a new terminal.",
    },
    {
      id: "playwright",
      label: "Playwright browser",
      ok: browser,
      detail: browser ? "Chromium is installed for Playwright." : "The Playwright Chromium build is missing.",
      fix: "Run npx playwright install chromium.",
    },
    {
      id: "database",
      label: "Database",
      ok: database,
      detail: databaseDetail,
      fix: "Run npx prisma db push from the project folder.",
    },
    {
      id: "openai",
      label: "OpenAI",
      ok: Boolean(config.openaiKey),
      detail: config.openaiKey ? `Key is set. Model ${config.openaiModel}. Vision ${config.visionModel}.` : "No key. Titles, scripts, and thumbnails use the local writer.",
      fix: "Create a key at https://platform.openai.com/api-keys and put it in OPENAI_API_KEY.",
    },
    {
      id: "elevenlabs",
      label: "ElevenLabs",
      ok: Boolean(config.elevenLabsKey),
      detail: config.elevenLabsKey ? "Voice key is set." : "No key. Renders use a silent audio track.",
      fix: "Create a key at https://elevenlabs.io/app/settings/api-keys and set ELEVENLABS_API_KEY.",
    },
    {
      id: "pexels",
      label: "Pexels or Pixabay",
      ok: Boolean(config.pexelsKey || config.pixabayKey),
      detail: config.pexelsKey || config.pixabayKey ? "A stock-video key is set." : "No stock key. B-roll is a plain title card.",
      fix: "Get a free key at https://www.pexels.com/api/ or https://pixabay.com/api/docs/ and set PEXELS_API_KEY or PIXABAY_API_KEY.",
    },
    {
      id: "discord",
      label: "Discord alerts",
      ok: config.discordWebhook.startsWith("https://discord.com/api/webhooks/") || config.discordWebhook.startsWith("https://discordapp.com/api/webhooks/"),
      detail: config.discordWebhook ? "A webhook URL is set." : "No webhook. Alerts stay in the dashboard.",
      fix: "In Discord, channel settings, Integrations, Webhooks, New Webhook. Paste the URL into DISCORD_WEBHOOK_URL.",
    },
    {
      id: "proxy",
      label: "Proxy",
      ok: proxy.length > 0,
      detail: proxy.length ? `${proxy.length} proxy address${proxy.length === 1 ? "" : "es"} configured.` : "No proxy. Fine on a home connection. A datacenter IP is often blocked.",
      fix: "Set SCRAPER_PROXY or a comma-separated SCRAPER_PROXIES list. Use a residential proxy if Rumble shows a check page.",
    },
    {
      id: "session",
      label: "Rumble session",
      ok: Boolean((session && existsSync(session)) || (profile && existsSync(profile))),
      detail: session && existsSync(session) ? `Session file found at ${session}.` : profile && existsSync(profile) ? `Browser profile folder found at ${profile}.` : "No saved login yet.",
      fix: "On a computer with a screen, run npm run rumble:login. Set RUMBLE_HEADLESS=false the first time if a check page appears.",
    },
    {
      id: "keywords-generator",
      label: "Keyword explorer & SEO generator",
      ok: database,
      detail: database
        ? `Ready (${keywordSnapshotCount} keyword snapshot${keywordSnapshotCount === 1 ? "" : "s"} stored). Local free generator is active${config.openaiKey ? " + OpenAI enabled" : ""}.`
        : "Waiting for Postgres connection.",
      fix: "Run npx prisma migrate deploy and npm run seed:demo to load initial keyword snapshots.",
    },
    {
      id: "competitor-tracker",
      label: "Competitor channel tracker",
      ok: database,
      detail: database
        ? `Tracking ${competitorCount} competitor channel${competitorCount === 1 ? "" : "s"} on schedule ${config.competitorCron}.`
        : "Waiting for Postgres connection.",
      fix: "Open /competitors to add any Rumble /c/... or /user/... channel.",
    },
    {
      id: "my-channel",
      label: "My Channel stats",
      ok: myChannelConfigured,
      detail: myChannelDetail,
      fix: "Open /my-channel and save your public Rumble channel URL (/c/... or /user/...) to auto-import videos.",
    },
    {
      id: "remotion",
      label: "Remotion / Chromium renderer",
      ok: remotionEntry && (browser || ffmpeg),
      detail:
        remotionEntry && browser
          ? "Remotion composition & headless Chromium are ready for local 1920x1080@30fps MP4 rendering."
          : remotionEntry && ffmpeg
            ? "Remotion composition ready (ffmpeg 1080p fallback active until Chromium is installed)."
            : "Missing Remotion entry or Chromium.",
      fix: "Run npx playwright install chromium on the worker.",
    },
    {
      id: "video-llm",
      label: "Video AI Director (Ollama / LLM)",
      ok: llmOk,
      detail: llmOk
        ? `Connected to ${config.videoLlmBaseUrl} (model: ${config.videoLlmModel}).`
        : `Missing / offline (${config.videoLlmBaseUrl}) — mock active: deterministic local storyboarder is used.`,
      fix: "Optional: install Ollama (https://ollama.com), run `ollama pull llama3.2`, and set VIDEO_LLM_BASE_URL=http://localhost:11434/v1.",
    },
    {
      id: "kokoro",
      label: "Kokoro TTS (Local Voiceover)",
      ok: kokoroOk,
      detail: kokoroOk
        ? `Kokoro local voiceover ready (${config.kokoroUrl || config.kokoroCli}).`
        : "Missing — mock active: local WAV speech-cadence generator is used.",
      fix: "Optional: start `/services/video-bridge` (`uvicorn main:app --port 8090`) and set KOKORO_URL=http://127.0.0.1:8090.",
    },
    {
      id: "whisper",
      label: "Whisper (Word Timestamps)",
      ok: whisperOk,
      detail: whisperOk
        ? `Whisper word-timestamp alignment ready (${config.whisperUrl || config.whisperCli}).`
        : "Missing — mock active: word-length & speaking-rate frame estimator is used.",
      fix: "Optional: start `/services/video-bridge` or install faster-whisper / whisper.cpp and set WHISPER_URL or WHISPER_CLI.",
    },
    {
      id: "musetalk",
      label: "MuseTalk (Avatar Lip-Sync)",
      ok: musetalkHttpOk,
      detail: musetalkHttpOk
        ? `MuseTalk portrait lip-sync service ready (${config.musetalkUrl}).`
        : "Missing — mock active: static portrait with audio-reactive talking glow & ffmpeg chromakey is used.",
      fix: "Optional: start `/services/video-bridge` with MuseTalk weights and set MUSETALK_URL=http://127.0.0.1:8090.",
    },
  ];
}
