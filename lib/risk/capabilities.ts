// What the scanner can run on this machine: env keys + binaries + Python packages.
import { mkdir } from "fs/promises";
import { riskConfig } from "@/lib/risk/config";
import { run } from "@/lib/risk/proc";
import { probePython } from "@/lib/risk/python";

export type RiskCapability = { id: string; label: string; ready: boolean; detail: string; paid?: boolean };

export function envCapabilities(): RiskCapability[] {
  const cfg = riskConfig();
  const fp = cfg.fingerprintProvider;
  const fpReady = fp !== "none" && Boolean(cfg.acrcloud || cfg.auddToken);
  return [
    {
      id: "audio_fingerprint",
      label: "Audio fingerprint API",
      ready: fpReady,
      paid: true,
      detail: fpReady ? `Using ${cfg.acrcloud && fp !== "audd" ? "ACRCloud" : "AudD"} (max ${cfg.fingerprintMaxChunks} chunks per scan).` : "Set ACRCLOUD_* or AUDD_API_TOKEN.",
    },
    {
      id: "tos_llm",
      label: "LLM ToS classifier",
      ready: Boolean(cfg.llm),
      paid: true,
      detail: cfg.llm ? `${cfg.llm.model} via ${cfg.llm.baseUrl.replace(/^https?:\/\//, "")}` : "Set LLM_API_KEY (+ LLM_BASE_URL, LLM_MODEL).",
    },
  ];
}

async function binOk(bin: string, args: string[]): Promise<string | null> {
  try {
    const r = await run(bin, args, { timeoutMs: 15_000 });
    return r.code === 0 ? (r.stdout || r.stderr).split(/\r?\n/)[0].slice(0, 80) : null;
  } catch {
    return null;
  }
}

export async function fullCapabilities(): Promise<{ capabilities: RiskCapability[]; python: string | null }> {
  const cfg = riskConfig();
  await mkdir(cfg.workDir, { recursive: true }).catch(() => undefined);
  const [ffmpeg, ytdlp, py] = await Promise.all([binOk(cfg.ffmpegBin, ["-version"]), binOk(cfg.ytDlpBin, ["--version"]), probePython(cfg.workDir)]);
  const caps: RiskCapability[] = [
    { id: "ffmpeg", label: "FFmpeg", ready: Boolean(ffmpeg), detail: ffmpeg ?? "Not found. Install ffmpeg and add it to PATH." },
    { id: "yt_dlp", label: "yt-dlp (Rumble URL scans)", ready: Boolean(ytdlp), detail: ytdlp ? `version ${ytdlp}` : "Not found. pip install yt-dlp or set RISK_YTDLP_BIN." },
  ];
  if ("error" in py) {
    caps.push({ id: "python", label: "Python sidecar", ready: false, detail: py.error });
  } else {
    const m = py.modules;
    caps.push({ id: "python", label: "Python sidecar", ready: true, detail: `Python ${py.python}` });
    caps.push({ id: "transcribe", label: "faster-whisper", ready: Boolean(m["faster-whisper"]?.ok), detail: m["faster-whisper"]?.ok ? `model ${cfg.whisperModel}` : "pip install faster-whisper" });
    caps.push({ id: "frame_hash", label: "pHash (ImageHash)", ready: Boolean(m.ImageHash?.ok && m.Pillow?.ok), detail: m.ImageHash?.ok ? "ok" : "pip install ImageHash Pillow" });
    const ocrReady = (Boolean(m.pytesseract?.ok) && py.tesseract.ok) || Boolean(m.paddleocr?.ok);
    caps.push({ id: "screen_text", label: "OCR", ready: ocrReady, detail: ocrReady ? (py.tesseract.ok ? "tesseract" : "paddleocr") : "pip install pytesseract + install Tesseract OCR (or paddleocr)" });
    const nsfwReady = Boolean(m.nudenet?.ok) || cfg.nsfwProvider === "sightengine";
    caps.push({ id: "nsfw", label: "NSFW classifier", ready: nsfwReady, detail: m.nudenet?.ok ? "NudeNet (local)" : cfg.sightengine ? "Sightengine API" : "pip install nudenet" });
  }
  return { capabilities: [...caps, ...envCapabilities()], python: "error" in py ? null : py.python };
}
