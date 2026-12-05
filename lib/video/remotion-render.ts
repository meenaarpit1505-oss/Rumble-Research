import { createReadStream, existsSync, readFileSync } from "fs";
import { mkdir, stat } from "fs/promises";
import { createServer, type Server } from "http";
import type { AddressInfo } from "net";
import os from "os";
import path from "path";
import { mediaBasename } from "@/lib/media-urls";
import { runFfmpeg, writeSilentAudio } from "@/lib/media/ffmpeg";
import { contentTypeFor, publishMedia, rendersDir, videoAssetsDir } from "@/lib/storage";
import type { Timeline } from "@/lib/video/timeline";

let cachedBundleUrl: string | null = null;

async function findBrowserExecutable(): Promise<string | null> {
  try {
    const { chromium } = await import("playwright");
    const execPath = chromium.executablePath();
    if (execPath && existsSync(execPath)) {
      return execPath;
    }
  } catch {
    // Fall through to system browsers
  }

  const systemCandidates = [
    process.env.REMOTION_CHROME_EXECUTABLE,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
  ].filter((item): item is string => Boolean(item));

  for (const candidate of systemCandidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

async function startEphemeralAssetServer(): Promise<{ server: Server; baseUrl: string }> {
  const dirs = Array.from(
    new Set([
      videoAssetsDir(),
      rendersDir(),
      path.resolve(process.cwd(), "public", "video-demo"),
      path.resolve(process.cwd(), "public"),
    ]),
  );

  const server = createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
      const rawPath = decodeURIComponent(reqUrl.pathname).replace(/^\/+/, "");
      const safeName = mediaBasename(rawPath);
      if (!safeName) {
        res.writeHead(400);
        res.end("Invalid file");
        return;
      }

      let foundFile: string | null = null;
      for (const dir of dirs) {
        const root = path.resolve(dir);
        const candidate = path.resolve(root, safeName);
        if (candidate.startsWith(`${root}${path.sep}`) && existsSync(candidate)) {
          foundFile = candidate;
          break;
        }
      }

      if (!foundFile) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }

      const info = await stat(foundFile);
      const contentType = contentTypeFor(safeName);
      const range = req.headers.range;

      if (range && range.startsWith("bytes=")) {
        const [startStr, endStr] = range.replace(/bytes=/, "").split("-");
        const start = Math.max(0, Number.parseInt(startStr, 10) || 0);
        const end = endStr ? Math.min(info.size - 1, Number.parseInt(endStr, 10)) : info.size - 1;
        res.writeHead(206, {
          "Content-Type": contentType,
          "Content-Length": end - start + 1,
          "Content-Range": `bytes ${start}-${end}/${info.size}`,
          "Accept-Ranges": "bytes",
          "Access-Control-Allow-Origin": "*",
        });
        createReadStream(foundFile, { start, end }).pipe(res);
        return;
      }

      res.writeHead(200, {
        "Content-Type": contentType,
        "Content-Length": info.size,
        "Accept-Ranges": "bytes",
        "Access-Control-Allow-Origin": "*",
        "Cross-Origin-Resource-Policy": "cross-origin",
      });
      createReadStream(foundFile).pipe(res);
    } catch {
      res.writeHead(500);
      res.end("Server error");
    }
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address() as AddressInfo;
  return {
    server,
    baseUrl: `http://127.0.0.1:${address.port}`,
  };
}

function findLocalAssetDiskPath(url: string | null | undefined): string | null {
  if (!url || /^https?:\/\//i.test(url) || url.startsWith("data:")) return null;
  const safeName = mediaBasename(url);
  if (!safeName) return null;
  const dirs = [
    videoAssetsDir(),
    rendersDir(),
    path.resolve(process.cwd(), "public", "video-demo"),
    path.resolve(process.cwd(), "public"),
  ];
  for (const dir of dirs) {
    const candidate = path.resolve(dir, safeName);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function rewriteImageUrlAsDataUri(url: string | null | undefined, baseUrl: string): string | null {
  if (!url) return null;
  if (url.startsWith("data:") || /^https?:\/\//i.test(url)) return url;
  const diskPath = findLocalAssetDiskPath(url);
  if (diskPath) {
    try {
      const mime = contentTypeFor(diskPath);
      if (mime.startsWith("image/")) {
        const bytes = readFileSync(diskPath);
        return `data:${mime};base64,${bytes.toString("base64")}`;
      }
    } catch {
      // Fall back to HTTP URL
    }
  }
  return rewriteAssetUrl(url, baseUrl);
}

function rewriteAssetUrl(url: string | null | undefined, baseUrl: string): string | null {
  if (!url) return null;
  if (/^https?:\/\//i.test(url) || url.startsWith("data:")) return url;
  const name = mediaBasename(url);
  if (!name) return url;
  return `${baseUrl}/${encodeURIComponent(name)}`;
}

function resolveTimelineUrlsForWorker(timeline: Timeline, baseUrl: string): Timeline {
  return {
    ...timeline,
    audio: {
      ...timeline.audio,
      src: rewriteAssetUrl(timeline.audio.src, baseUrl),
    },
    avatar: {
      ...timeline.avatar,
      src:
        timeline.avatar.type === "image"
          ? rewriteImageUrlAsDataUri(timeline.avatar.src, baseUrl)
          : rewriteAssetUrl(timeline.avatar.src, baseUrl),
    },
    scenes: timeline.scenes.map((scene) => ({
      ...scene,
      imageSrc: rewriteImageUrlAsDataUri(
        scene.imageSrc || "/video-demo/slide-1-architecture.svg",
        baseUrl,
      ),
    })),
  };
}

async function getOrCreateRemotionBundle(): Promise<string> {
  if (cachedBundleUrl) return cachedBundleUrl;
  const { bundle } = await import("@remotion/bundler");
  const entryPoint = path.resolve(process.cwd(), "remotion", "index.ts");
  const publicDir = path.resolve(process.cwd(), "public");
  cachedBundleUrl = await bundle({
    entryPoint,
    publicDir,
    webpackOverride: (config) => ({
      ...config,
      resolve: {
        ...config.resolve,
        alias: {
          ...(config.resolve?.alias ?? {}),
          "@": process.cwd(),
        },
      },
    }),
  });
  return cachedBundleUrl;
}

async function renderFallbackFfmpegMp4(
  timeline: Timeline,
  outputPath: string,
  onProgress?: (pct: number) => Promise<void> | void,
): Promise<void> {
  const workDir = path.join(videoAssetsDir(), `ffmpeg-fallback-${Date.now()}`);
  await mkdir(workDir, { recursive: true });
  const durationSec = Math.max(4, Math.round(timeline.durationInFrames / (timeline.fps || 30)));
  await onProgress?.(35);

  let audioFile: string | null = null;
  if (timeline.audio.src) {
    const base = mediaBasename(timeline.audio.src);
    if (base) {
      const candidate = path.join(videoAssetsDir(), base);
      if (existsSync(candidate)) audioFile = candidate;
    }
  }
  if (!audioFile) {
    audioFile = path.join(workDir, "silent.m4a");
    await writeSilentAudio(audioFile, durationSec);
  }

  await onProgress?.(75);
  await runFfmpeg([
    "-f",
    "lavfi",
    "-i",
    `color=c=0x121812:s=1920x1080:r=30:d=${durationSec}`,
    "-i",
    audioFile,
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-shortest",
    "-movflags",
    "+faststart",
    outputPath,
  ]);
  await onProgress?.(100);
}

export async function renderExplainerMp4(input: {
  projectId: string;
  timeline: Timeline;
  onProgress?: (percent: number) => Promise<void> | void;
}): Promise<{
  outputPath: string;
  publishedPath: string;
  renderer: "remotion" | "ffmpeg-fallback";
  note: string;
}> {
  const outDir = videoAssetsDir();
  await mkdir(outDir, { recursive: true });
  const fileName = `explainer-${input.projectId.replace(/[^a-zA-Z0-9_-]/g, "")}-${Date.now()}.mp4`;
  const outputPath = path.join(outDir, fileName);

  const { server, baseUrl } = await startEphemeralAssetServer();
  try {
    await input.onProgress?.(8);
    const serveUrl = await getOrCreateRemotionBundle();
    await input.onProgress?.(20);

    const { selectComposition, renderMedia } = await import("@remotion/renderer");
    const browserExecutable = await findBrowserExecutable();
    const resolvedTimeline = resolveTimelineUrlsForWorker(input.timeline, baseUrl);
    const inputProps = { timeline: resolvedTimeline };

    const composition = await selectComposition({
      serveUrl,
      id: "ExplainerVideo",
      inputProps,
      browserExecutable,
    });

    let lastReported = 20;
    const cpuCount = Math.max(2, Math.min(6, os.cpus().length));
    await renderMedia({
      composition,
      serveUrl,
      codec: "h264",
      audioCodec: "aac",
      pixelFormat: "yuv420p",
      concurrency: cpuCount,
      outputLocation: outputPath,
      inputProps,
      browserExecutable,
      onProgress: ({ progress }) => {
        const pct = Math.min(98, Math.max(22, Math.round(20 + progress * 78)));
        if (pct >= lastReported + 5) {
          lastReported = pct;
          void input.onProgress?.(pct);
        }
      },
    });

    await input.onProgress?.(100);
    const publishedPath = await publishMedia(outputPath).catch(() => outputPath);
    return {
      outputPath,
      publishedPath,
      renderer: "remotion",
      note: `Rendered 1920x1080@${resolvedTimeline.fps}fps H.264 MP4 via Remotion (${Math.round(resolvedTimeline.durationInFrames / resolvedTimeline.fps)}s).`,
    };
  } catch (remotionError) {
    const reason = remotionError instanceof Error ? remotionError.message : "Remotion render failed";
    console.warn(`[warn] Remotion render fell back to ffmpeg (${reason}).`);
    await renderFallbackFfmpegMp4(input.timeline, outputPath, input.onProgress);
    const publishedPath = await publishMedia(outputPath).catch(() => outputPath);
    return {
      outputPath,
      publishedPath,
      renderer: "ffmpeg-fallback",
      note: `Rendered 1920x1080 H.264 MP4 via local ffmpeg fallback (${reason.slice(0, 120)}).`,
    };
  } finally {
    server.close();
  }
}
