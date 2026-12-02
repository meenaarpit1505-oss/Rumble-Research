// Env-driven settings for the risk scanner. Every key is optional: a missing key
// makes the matching check "skipped" instead of failing the scan.
import path from "path";
import { videoAssetsDir } from "@/lib/storage";

function str(name: string, fallback = ""): string {
  const raw = process.env[name];
  return raw === undefined || raw.trim() === "" ? fallback : raw.trim();
}

function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw || raw.trim() === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

export type RiskConfig = {
  workDir: string;
  pythonBin: string;
  pythonPackageDir: string;
  ytDlpBin: string;
  ffmpegBin: string;
  ffprobeBin: string;
  keyframeIntervalSec: number;
  audioChunkSec: number;
  fingerprintProvider: "auto" | "acrcloud" | "audd" | "none";
  fingerprintMaxChunks: number;
  acrcloud: { host: string; accessKey: string; accessSecret: string } | null;
  auddToken: string;
  llm: { baseUrl: string; apiKey: string; model: string } | null;
  llmMaxChars: number;
  whisperModel: string;
  whisperDevice: string;
  whisperComputeType: string;
  ocrEngine: "auto" | "tesseract" | "paddle" | "none";
  ocrMaxFrames: number;
  tesseractCmd: string;
  nsfwProvider: "auto" | "nudenet" | "sightengine" | "none";
  sightengine: { user: string; secret: string } | null;
  nsfwMaxFrames: number;
  allowedLinkDomains: string[];
  maxUploadBytes: number;
  pollMs: number;
  checkTimeoutMs: number;
};

export function riskConfig(): RiskConfig {
  const acrHost = str("ACRCLOUD_HOST");
  const acrKey = str("ACRCLOUD_ACCESS_KEY");
  const acrSecret = str("ACRCLOUD_ACCESS_SECRET");
  // LLM_* first; fall back to the OPENAI_* keys the rest of the app already uses.
  const llmKey = str("LLM_API_KEY", str("OPENAI_API_KEY"));
  const llmBase = str("LLM_BASE_URL", str("OPENAI_BASE_URL", "https://api.openai.com/v1"));
  const llmModel = str("LLM_MODEL", str("OPENAI_MODEL", "gpt-4o-mini"));
  const seUser = str("SIGHTENGINE_API_USER");
  const seSecret = str("SIGHTENGINE_API_SECRET");
  const fp = str("RISK_FINGERPRINT_PROVIDER", "auto").toLowerCase();
  const ocr = str("RISK_OCR_ENGINE", "auto").toLowerCase();
  const nsfw = str("RISK_NSFW_PROVIDER", "auto").toLowerCase();
  return {
    workDir: path.resolve(str("RISK_WORK_DIR", path.join(videoAssetsDir(), "risk"))),
    pythonBin: str("RISK_PYTHON_BIN", process.platform === "win32" ? "python" : "python3"),
    pythonPackageDir: path.resolve(str("RISK_PYTHON_PACKAGE_DIR", path.join(process.cwd(), "scanner-py"))),
    ytDlpBin: str("RISK_YTDLP_BIN", "yt-dlp"),
    ffmpegBin: str("FFMPEG_PATH", "ffmpeg"),
    ffprobeBin: str("FFPROBE_PATH", "ffprobe"),
    keyframeIntervalSec: Math.max(0.5, num("RISK_KEYFRAME_INTERVAL_SEC", 2)),
    audioChunkSec: Math.min(15, Math.max(10, num("RISK_AUDIO_CHUNK_SEC", 12))),
    fingerprintProvider: (["acrcloud", "audd", "none"].includes(fp) ? fp : "auto") as RiskConfig["fingerprintProvider"],
    fingerprintMaxChunks: Math.max(1, Math.floor(num("RISK_FINGERPRINT_MAX_CHUNKS", 30))),
    acrcloud: acrHost && acrKey && acrSecret ? { host: acrHost.replace(/^https?:\/\//, "").replace(/\/$/, ""), accessKey: acrKey, accessSecret: acrSecret } : null,
    auddToken: str("AUDD_API_TOKEN"),
    llm: llmKey ? { baseUrl: llmBase.replace(/\/$/, ""), apiKey: llmKey, model: llmModel } : null,
    llmMaxChars: Math.max(1500, num("RISK_LLM_MAX_CHARS", 9000)),
    whisperModel: str("RISK_WHISPER_MODEL", "base"),
    whisperDevice: str("RISK_WHISPER_DEVICE", "auto"),
    whisperComputeType: str("RISK_WHISPER_COMPUTE_TYPE", "int8"),
    ocrEngine: (["tesseract", "paddle", "none"].includes(ocr) ? ocr : "auto") as RiskConfig["ocrEngine"],
    ocrMaxFrames: Math.max(1, Math.floor(num("RISK_OCR_MAX_FRAMES", 300))),
    tesseractCmd: str("TESSERACT_CMD"),
    nsfwProvider: (["nudenet", "sightengine", "none"].includes(nsfw) ? nsfw : "auto") as RiskConfig["nsfwProvider"],
    sightengine: seUser && seSecret ? { user: seUser, secret: seSecret } : null,
    nsfwMaxFrames: Math.max(1, Math.floor(num("RISK_NSFW_MAX_FRAMES", 400))),
    allowedLinkDomains: str("RISK_ALLOWED_LINK_DOMAINS", "rumble.com,locals.com")
      .split(",")
      .map((d) => d.trim().toLowerCase().replace(/^www\./, ""))
      .filter(Boolean),
    maxUploadBytes: Math.max(1, num("RISK_MAX_UPLOAD_MB", 4096)) * 1024 * 1024,
    pollMs: Math.max(1000, num("RISK_POLL_MS", 5000)),
    checkTimeoutMs: Math.max(30_000, num("RISK_CHECK_TIMEOUT_MS", 30 * 60_000)),
  };
}
