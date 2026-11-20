import { existsSync } from "fs";
import { mkdir, writeFile } from "fs/promises";
import path from "path";
import { getConfig } from "@/lib/env";
import { runFfmpeg } from "@/lib/media/ffmpeg";
import type { AvatarProvider, AvatarResult } from "@/lib/video/providers/types";

async function tryMuseTalkHttp(
  baseUrl: string,
  avatarImagePath: string,
  audioPath: string,
  outputPath: string,
): Promise<boolean> {
  const endpoint = baseUrl.endsWith("/avatar/musetalk")
    ? baseUrl
    : `${baseUrl.replace(/\/$/, "")}/avatar/musetalk`;

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        avatarPath: avatarImagePath,
        audioPath,
        outputPath,
      }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok) return false;
    const contentType = response.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const payload = (await response.json()) as { outputPath?: string; videoBase64?: string };
      if (payload.videoBase64) {
        await mkdir(path.dirname(outputPath), { recursive: true });
        await writeFile(outputPath, Buffer.from(payload.videoBase64, "base64"));
        return true;
      }
      if (payload.outputPath && existsSync(payload.outputPath)) {
        return true;
      }
    } else {
      const buf = Buffer.from(await response.arrayBuffer());
      if (buf.byteLength > 500) {
        await mkdir(path.dirname(outputPath), { recursive: true });
        await writeFile(outputPath, buf);
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

export class MuseTalkAvatarProvider implements AvatarProvider {
  async prepareAvatar(input: {
    avatarAssetPath: string | null;
    avatarType: "image" | "video";
    audioPath: string | null;
    outputDir: string;
    chromaKeyColor?: string;
  }): Promise<AvatarResult> {
    await mkdir(input.outputDir, { recursive: true });
    const config = getConfig();

    // Case 1: Video avatar uploaded (.mp4 or .webm) -> apply ffmpeg chromakey/colorkey to WebM VP9 with alpha
    if (input.avatarType === "video" && input.avatarAssetPath && existsSync(input.avatarAssetPath)) {
      const ext = path.extname(input.avatarAssetPath).toLowerCase();
      const keyColor = (input.chromaKeyColor || "0x00ff00").replace(/^#/, "0x");
      const keyedWebm = path.join(input.outputDir, `avatar-keyed-${Date.now()}.webm`);
      try {
        await runFfmpeg([
          "-i",
          input.avatarAssetPath,
          "-vf",
          `chromakey=${keyColor}:0.22:0.12,format=yuva420p`,
          "-c:v",
          "libvpx-vp9",
          "-pix_fmt",
          "yuva420p",
          "-auto-alt-ref",
          "0",
          "-b:v",
          "1M",
          "-an",
          keyedWebm,
        ]);
        if (existsSync(keyedWebm)) {
          return {
            type: "video",
            outputPath: keyedWebm,
            transparent: true,
            mode: "chromakey",
            provider: "ffmpeg-chromakey",
            fallbackUsed: false,
            note: "Converted green-screen video avatar to transparent WebM (VP9 alpha) via ffmpeg chromakey.",
          };
        }
      } catch {
        // If VP9 alpha encode fails or video is already transparent, use original video
      }
      return {
        type: "video",
        outputPath: input.avatarAssetPath,
        transparent: ext === ".webm",
        mode: "chromakey",
        provider: "ffmpeg-chromakey",
        fallbackUsed: false,
        note: "Using uploaded video avatar directly.",
      };
    }

    // Case 2: Portrait image + MuseTalk local service configured
    if (
      config.musetalkUrl &&
      input.avatarAssetPath &&
      existsSync(input.avatarAssetPath) &&
      input.audioPath &&
      existsSync(input.audioPath)
    ) {
      const syncedMp4 = path.join(input.outputDir, `avatar-musetalk-${Date.now()}.mp4`);
      const ok = await tryMuseTalkHttp(
        config.musetalkUrl,
        input.avatarAssetPath,
        input.audioPath,
        syncedMp4,
      );
      if (ok && existsSync(syncedMp4)) {
        return {
          type: "video",
          outputPath: syncedMp4,
          transparent: false,
          mode: "musetalk",
          provider: "musetalk-http",
          fallbackUsed: false,
          note: "Generated lip-synced talking avatar video via local MuseTalk service.",
        };
      }
    }

    // Case 3: Graceful fallback to static portrait with audio-reactive talking scale/glow animation
    const fallbackPath = input.avatarAssetPath || "/video-demo/avatar-presenter.svg";
    return {
      type: "image",
      outputPath: fallbackPath,
      transparent: true,
      mode: "static-glow",
      provider: "static-portrait",
      fallbackUsed: true,
      note: config.musetalkUrl
        ? "MuseTalk service was unreachable — using static portrait with audio-reactive talking animation."
        : "MuseTalk not configured — using portrait with audio-reactive talking scale & glow animation.",
    };
  }
}
