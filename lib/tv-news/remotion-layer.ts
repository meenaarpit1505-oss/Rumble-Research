import { existsSync } from "fs";
import path from "path";
import type { TvNewsTimeline } from "@/lib/tv-news/schema";

export async function findChromeExecutable(): Promise<string | null> {
  const fromEnv = process.env.REMOTION_CHROME_EXECUTABLE?.trim();
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  try {
    const { chromium } = await import("playwright");
    const execPath = chromium.executablePath();
    if (execPath && existsSync(execPath)) return execPath;
  } catch {
    // Playwright is optional at runtime.
  }
  const candidates = [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

let bundleUrl: string | null = null;

function isolateShot(timeline: TvNewsTimeline, index: number): TvNewsTimeline {
  const shot = timeline.shots[index];
  const fps = Math.max(1, timeline.fps);
  const words = timeline.words
    .filter((word) => word.endFrame > shot.startFrame && word.startFrame < shot.startFrame + shot.durationInFrames)
    .map((word) => ({
      word: word.word,
      startFrame: Math.max(0, word.startFrame - shot.startFrame),
      endFrame: Math.max(1, word.endFrame - shot.startFrame),
    }));
  return {
    ...timeline,
    width: timeline.width,
    height: timeline.height,
    durationInFrames: shot.durationInFrames,
    clockEpochMs: timeline.clockEpochMs + Math.round((shot.startFrame / fps) * 1000),
    shots: [{ ...shot, startFrame: 0 }],
    words,
    audio: { ...timeline.audio, src: null },
  };
}

/**
 * Renders each shot's graphics as a transparent ProRes 4444 chunk when Chrome is already installed.
 * CI and machines without Chrome return null so the ffmpeg graphics path stays the burned file.
 */
export async function tryRemotionOverlays(input: {
  timeline: TvNewsTimeline;
  workDir: string;
  width: number;
  height: number;
}): Promise<{ files: string[] | null; notice: string }> {
  if (process.env.TV_NEWS_CI === "1" || process.env.TV_NEWS_FFMPEG_ONLY === "1") {
    return { files: null, notice: "ffmpeg graphics are baked in. Remotion SSR is skipped in CI and when TV_NEWS_FFMPEG_ONLY=1." };
  }
  const browser = await findChromeExecutable();
  if (!browser) {
    return {
      files: null,
      notice: "missing Chromium: set REMOTION_CHROME_EXECUTABLE. The burned file uses the ffmpeg graphics path (captions, charts, wipes).",
    };
  }
  try {
    const { bundle } = await import("@remotion/bundler");
    const { selectComposition, renderMedia } = await import("@remotion/renderer");
    if (!bundleUrl) {
      bundleUrl = await bundle({
        entryPoint: path.resolve(process.cwd(), "remotion", "index.ts"),
        publicDir: path.resolve(process.cwd(), "public"),
        webpackOverride: (config) => ({
          ...config,
          resolve: {
            ...config.resolve,
            alias: { ...(config.resolve?.alias ?? {}), "@": process.cwd() },
          },
        }),
      });
    }
    const files: string[] = [];
    for (let index = 0; index < input.timeline.shots.length; index += 1) {
      const shotTimeline = isolateShot(input.timeline, index);
      shotTimeline.width = input.width;
      shotTimeline.height = input.height;
      const output = path.join(input.workDir, `overlay-${shotTimeline.shots[0].id}.mov`);
      const inputProps = { timeline: shotTimeline, graphicsOnly: true };
      const composition = await selectComposition({
        serveUrl: bundleUrl,
        id: "HeartlandReport",
        inputProps,
        browserExecutable: browser,
      });
      composition.width = input.width;
      composition.height = input.height;
      composition.durationInFrames = shotTimeline.durationInFrames;
      composition.fps = shotTimeline.fps;
      await renderMedia({
        composition,
        serveUrl: bundleUrl,
        codec: "prores",
        proResProfile: "4444",
        imageFormat: "png",
        pixelFormat: "yuva444p10le",
        outputLocation: output,
        inputProps,
        browserExecutable: browser,
        concurrency: 1,
      });
      files.push(output);
    }
    return { files, notice: "Graphics were rendered with Remotion (ProRes 4444) and composited on the ffmpeg base." };
  } catch (error) {
    return {
      files: null,
      notice: `Remotion overlay fell back to ffmpeg (${error instanceof Error ? error.message.slice(0, 180) : "render failed"}).`,
    };
  }
}
