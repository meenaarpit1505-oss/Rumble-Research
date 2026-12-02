import { createHash } from "crypto";
import { existsSync, statSync } from "fs";
import { mkdir, writeFile } from "fs/promises";
import path from "path";
import { fontFilter, runFfmpeg } from "@/lib/media/ffmpeg";
import { newsBedSource, showMixFilter, whooshSource } from "@/lib/tv-news/audio-graph";
import { brandFor, type StudioBrand } from "@/lib/tv-news/brand";
import { timelineToSrt } from "@/lib/tv-news/captions";
import { spokenText, strongestShortRange, thumbnailWords } from "@/lib/tv-news/director";
import { layoutFor, type NewsLayout } from "@/lib/tv-news/layout";
import { isAnchorShot, type TvNewsShot, type TvNewsTimeline } from "@/lib/tv-news/schema";
import { estimateSpeechDurationSeconds, writeMockSpeechWav } from "@/lib/video/providers/tts";

export type RenderProfile = {
  width: number;
  height: number;
  fps: number;
  ci: boolean;
};

export type TvNewsOutputs = {
  landscape: string;
  short: string;
  thumbnail: string;
  srt: string;
  notices: string[];
};

export function renderProfileFromEnv(): RenderProfile {
  if (process.env.TV_NEWS_CI === "1") {
    return { width: 640, height: 360, fps: 15, ci: true };
  }
  return { width: 1920, height: 1080, fps: 30, ci: false };
}

export function clipCacheKey(shot: TvNewsShot, profile: RenderProfile): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        id: shot.id,
        type: shot.type,
        dur: shot.durationInFrames,
        headline: shot.headline,
        subhead: shot.subhead,
        narration: shot.narration,
        tag: shot.tag,
        scale: shot.scale,
        src: shot.visual?.src ?? "",
        credit: shot.visual?.attribution ?? "",
        w: profile.width,
        h: profile.height,
        fps: profile.fps,
      }),
    )
    .digest("hex")
    .slice(0, 16);
}

function safeText(text: string, max = 80): string {
  return text
    .replace(/[\\'%:[\]]/g, " ")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function ffmpegHex(hex: string): string {
  return `0x${hex.replace("#", "")}`;
}

function studioNames(preset: string): { wall: string; desk: string } {
  if (preset === "heartland-night") return { wall: "night-wall.svg", desk: "night-desk.svg" };
  if (preset === "heartland-desk") return { wall: "desk-wall.svg", desk: "desk-desk.svg" };
  return { wall: "prime-wall.svg", desk: "prime-desk.svg" };
}

function publicFile(name: string): string {
  return path.join(process.cwd(), "public", "tv-news", name);
}

async function raster(source: string, dest: string, width: number, height: number): Promise<void> {
  if (existsSync(dest)) return;
  await mkdir(path.dirname(dest), { recursive: true });
  await runFfmpeg(["-i", source, "-vf", `scale=${width}:${height}:flags=lanczos`, "-frames:v", "1", dest]);
}

async function ensurePlate(file: string, label: string, brand: StudioBrand, width: number, height: number): Promise<void> {
  if (existsSync(file)) return;
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="100%" height="100%" fill="${brand.wall2}"/>
  <rect x="24" y="24" width="${width - 48}" height="${height - 48}" fill="none" stroke="${brand.gold}" stroke-width="6"/>
  <text x="48" y="${Math.round(height / 2)}" fill="${brand.ink}" font-size="${Math.max(18, Math.round(height / 12))}" font-family="sans-serif">${safeText(label, 42)}</text>
</svg>`;
  const svgPath = file.replace(/\.png$/i, ".svg");
  await writeFile(svgPath, svg, "utf8");
  await raster(svgPath, file, width, height);
}

function resolveStill(src: string | null | undefined, fallback: string): string {
  if (!src) return fallback;
  if (existsSync(src)) return src;
  if (src.startsWith("/")) {
    const fromPublic = path.join(process.cwd(), "public", src.replace(/^\/+/, ""));
    if (existsSync(fromPublic)) return fromPublic;
  }
  return fallback;
}

function clockLabel(timeline: TvNewsTimeline, shot: TvNewsShot): string {
  const when = new Date(timeline.clockEpochMs + (shot.startFrame / Math.max(1, timeline.fps)) * 1000);
  const format = (timeZone: string) =>
    new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(when);
  try {
    return `${format("America/New_York").replace(":", ".")} ET  ${format("Asia/Kolkata").replace(":", ".")} IST`;
  } catch {
    return "ET / IST";
  }
}

function draw(text: string, x: number, y: number, size: number, color: string): string {
  const body = safeText(text);
  if (!body) return "";
  return `drawtext=${fontFilter()}text='${body}':fontcolor=${color}:fontsize=${size}:x=${x}:y=${y}`;
}

function graphicsChain(shot: TvNewsShot, layout: NewsLayout, brand: StudioBrand, timeline: TvNewsTimeline): string {
  const accent = ffmpegHex(shot.tag === "BREAKING" || shot.tag === "LIVE" || shot.tag === "EXCLUSIVE" ? brand.danger : brand.accent);
  const ink = ffmpegHex(brand.ink);
  const parts: string[] = [];
  if (shot.tag) {
    parts.push(
      `drawbox=x=${layout.tag.x}:y=${layout.tag.y}:w=${layout.tag.w}:h=${layout.tag.h}:color=${accent}:t=fill`,
    );
    parts.push(draw(shot.tag, layout.tag.x + 16, layout.tag.y + Math.round(layout.tag.h * 0.22), Math.max(14, Math.round(layout.tag.h * 0.46)), "white"));
  }
  parts.push(
    `drawbox=x=${layout.bug.x}:y=${layout.bug.y}:w=${layout.bug.w}:h=${layout.bug.h}:color=${ffmpegHex(brand.gold)}:t=fill`,
  );
  parts.push(
    draw("HEARTLAND REPORT", layout.bug.x + 14, layout.bug.y + Math.round(layout.bug.h * 0.28), Math.max(12, Math.round(layout.bug.h * 0.34)), "0x071426"),
  );
  if (shot.nameStrap) {
    parts.push(
      `drawbox=x=${layout.nameStrap.x}:y=${layout.nameStrap.y}:w=${layout.nameStrap.w}:h=${layout.nameStrap.h}:color=${ffmpegHex(brand.gold)}:t=fill`,
    );
    parts.push(
      draw(
        `${timeline.anchorName} | Heartland Report`,
        layout.nameStrap.x + 12,
        layout.nameStrap.y + 10,
        Math.max(12, Math.round(layout.nameStrap.h * 0.46)),
        "0x071426",
      ),
    );
  }
  parts.push(
    `drawbox=x=${layout.lowerThird.x}:y=${layout.lowerThird.y}:w=${layout.lowerThird.w}:h=${layout.lowerThird.h}:color=${ffmpegHex(brand.ticker)}@0.92:t=fill`,
  );
  parts.push(
    draw(shot.headline || "Heartland Report", layout.lowerThird.x + 18, layout.lowerThird.y + 12, Math.max(16, Math.round(layout.lowerThird.h * 0.28)), ink),
  );
  parts.push(
    draw(shot.subhead || "Heartland Report", layout.lowerThird.x + 18, layout.lowerThird.y + Math.round(layout.lowerThird.h * 0.55), Math.max(12, Math.round(layout.lowerThird.h * 0.2)), ffmpegHex(brand.gold)),
  );
  if (timeline.captionsEnabled && shot.narration.trim()) {
    parts.push(
      draw(shot.narration, layout.captions.x, layout.captions.y + 8, Math.max(14, Math.round(layout.captions.h * 0.28)), "white"),
    );
  }
  const credit = shot.visual?.requiresCredit ? shot.visual.attribution || shot.visual.author : "";
  if (credit) {
    parts.push(draw(credit, 16, layout.ticker.y + 8, Math.max(12, Math.round(layout.ticker.h * 0.28)), ffmpegHex(brand.gold)));
  }
  parts.push(
    `drawbox=x=${layout.ticker.x}:y=${layout.ticker.y}:w=${layout.ticker.w}:h=${layout.ticker.h}:color=black@0.72:t=fill`,
  );
  const crawl = safeText(`${shot.headline}  ·  FOLLOW ON RUMBLE`, 90);
  if (crawl) {
    parts.push(
      `drawtext=${fontFilter()}text='${crawl}':fontcolor=white:fontsize=${Math.max(12, Math.round(layout.ticker.h * 0.32))}:y=${layout.ticker.y + 10}:x='w-mod(t*40\\,w+tw)'`,
    );
  }
  parts.push(
    `drawbox=x=${layout.clock.x}:y=${layout.clock.y}:w=${layout.clock.w}:h=${layout.clock.h}:color=${ffmpegHex(brand.danger)}:t=fill`,
  );
  parts.push(draw(clockLabel(timeline, shot), layout.clock.x + 10, layout.clock.y + 16, Math.max(11, Math.round(layout.clock.h * 0.26)), "white"));
  return parts.filter(Boolean).join(",");
}

async function renderShot(input: {
  shot: TvNewsShot;
  timeline: TvNewsTimeline;
  profile: RenderProfile;
  wallPng: string;
  deskPng: string;
  avatarPng: string;
  workDir: string;
  dest: string;
}): Promise<void> {
  if (existsSync(input.dest) && statSync(input.dest).size > 512) return;
  const { shot, timeline, profile } = input;
  const brand = brandFor(timeline.preset);
  const layout = layoutFor(profile.width, profile.height);
  const seconds = Math.max(0.4, shot.durationInFrames / timeline.fps);
  const plate = path.join(input.workDir, `plate-${shot.id}.png`);
  const visual = resolveStill(shot.visual?.src, "");
  if (visual && existsSync(visual) && !visual.endsWith(".svg")) {
    await raster(visual, plate, profile.width, profile.height).catch(async () => {
      await ensurePlate(plate, shot.keywords || shot.headline || "Heartland", brand, profile.width, profile.height);
    });
  } else if (visual.endsWith(".svg")) {
    await raster(visual, plate, profile.width, profile.height);
  } else {
    await ensurePlate(plate, shot.keywords || shot.headline || "Heartland", brand, profile.width, profile.height);
  }

  const anchor = isAnchorShot(shot.type) || shot.type === "OTS_BOX" || shot.type === "SPLIT_SCREEN";
  const ots = shot.type === "OTS_BOX" || shot.type === "SPLIT_SCREEN";
  const wallW = shot.type === "FULLSCREEN_BROLL" ? profile.width : ots ? Math.round(profile.width * 0.46) : layout.videoWall.w;
  const wallH = shot.type === "FULLSCREEN_BROLL" ? profile.height : ots ? Math.round(profile.height * 0.42) : layout.videoWall.h;
  const wallX = shot.type === "FULLSCREEN_BROLL" ? 0 : ots ? Math.round(profile.width * 0.5) : layout.videoWall.x;
  const wallY = shot.type === "FULLSCREEN_BROLL" ? 0 : ots ? Math.round(profile.height * 0.16) : layout.videoWall.y;
  const avW = Math.round(profile.width * (shot.type === "OTS_BOX" || shot.type === "SPLIT_SCREEN" ? 0.42 : 0.34) * (anchor && isAnchorShot(shot.type) ? shot.scale : 1));
  const avX = shot.type === "OTS_BOX" || shot.type === "SPLIT_SCREEN" ? Math.round(profile.width * 0.04) : Math.round((profile.width - avW) / 2);
  const avY = Math.round(profile.height * (isAnchorShot(shot.type) ? 0.12 : 0.18) - Math.max(0, shot.scale - 1) * profile.height * 0.08);
  const zoomW = Math.max(wallW + 8, Math.round(wallW * 1.12));
  const zoomH = Math.max(wallH + 8, Math.round(wallH * 1.12));
  const grade = shot.type === "FULLSCREEN_BROLL" ? ",eq=contrast=1.05:saturation=0.92,vignette=PI/5" : "";
  const showDesk = isAnchorShot(shot.type);
  const showAvatar = anchor && shot.type !== "COLD_OPEN";
  const chain = [
    `[1:v]scale=${profile.width}:${profile.height}[wall]`,
    `[2:v]scale=${zoomW}:${zoomH}:force_original_aspect_ratio=increase,crop=${wallW}:${wallH}:x='(in_w-out_w)*t/${seconds.toFixed(2)}':y='(in_h-out_h)*0.3'${grade}[broll]`,
    `[3:v]scale=${Math.max(2, avW)}:-1[avatar]`,
    `[4:v]scale=${profile.width}:${profile.height}[desk]`,
    `[0:v][wall]overlay=0:0:format=auto[a]`,
    `[a][broll]overlay=${wallX}:${wallY}:format=auto[b]`,
    showAvatar
      ? `[b][avatar]overlay=${avX}:${Math.max(0, avY)}:format=auto[c]`
      : `[b][avatar]overlay=0:0:enable=0:format=auto[c]`,
    showDesk ? `[c][desk]overlay=0:0:format=auto[d]` : `[c][desk]overlay=0:0:enable=0:format=auto[d]`,
    `[d]${graphicsChain(shot, layout, brand, timeline)},format=yuv420p[v]`,
  ].join(";");

  await runFfmpeg([
    "-f",
    "lavfi",
    "-t",
    seconds.toFixed(3),
    "-i",
    `color=c=${brand.wallHex}:s=${profile.width}x${profile.height}:r=${profile.fps}`,
    "-loop",
    "1",
    "-i",
    input.wallPng,
    "-loop",
    "1",
    "-i",
    plate,
    "-loop",
    "1",
    "-i",
    input.avatarPng,
    "-loop",
    "1",
    "-i",
    input.deskPng,
    "-filter_complex",
    chain,
    "-map",
    "[v]",
    "-t",
    seconds.toFixed(3),
    "-c:v",
    "libx264",
    "-profile:v",
    "high",
    "-preset",
    "veryfast",
    "-pix_fmt",
    "yuv420p",
    "-an",
    input.dest,
  ]);
}

export async function renderTvNewsFiles(input: {
  timeline: TvNewsTimeline;
  outDir: string;
  workDir: string;
  avatarPath?: string | null;
  voicePath?: string | null;
  basename?: string;
  onScene?: (index: number, total: number, shot: TvNewsShot) => Promise<void> | void;
}): Promise<TvNewsOutputs> {
  const profile = renderProfileFromEnv();
  const notices: string[] = [];
  if (profile.ci) notices.push("CI render is 640x360 at 15 fps. A normal render is 1920x1080 at 30 fps.");
  await mkdir(input.outDir, { recursive: true });
  await mkdir(input.workDir, { recursive: true });
  const brand = brandFor(input.timeline.preset);
  const names = studioNames(input.timeline.preset);
  const wallPng = path.join(input.workDir, `wall-${profile.width}.png`);
  const deskPng = path.join(input.workDir, `desk-${profile.width}.png`);
  const avatarPng = path.join(input.workDir, "avatar.png");
  await raster(publicFile(names.wall), wallPng, profile.width, profile.height);
  await raster(publicFile(names.desk), deskPng, profile.width, profile.height);
  const avatarSource = resolveStill(input.avatarPath || input.timeline.avatar.halfBodySrc || input.timeline.avatar.cutoutSrc, publicFile("anchor.svg"));
  await raster(avatarSource, avatarPng, 720, 960);

  const clips: string[] = [];
  const total = input.timeline.shots.length;
  for (let index = 0; index < total; index += 1) {
    const shot = input.timeline.shots[index];
    const dest = path.join(input.workDir, `clip-${shot.id}-${clipCacheKey(shot, profile)}.mp4`);
    await input.onScene?.(index, total, shot);
    await renderShot({
      shot,
      timeline: input.timeline,
      profile,
      wallPng,
      deskPng,
      avatarPng,
      workDir: input.workDir,
      dest,
    });
    clips.push(dest);
  }

  const listPath = path.join(input.workDir, "clips.txt");
  await writeFile(listPath, clips.map((clip) => `file '${clip.replace(/'/g, "'\\''")}'`).join("\n"), "utf8");
  const silentVideo = path.join(input.workDir, "picture.mp4");
  await runFfmpeg(["-f", "concat", "-safe", "0", "-i", listPath, "-c", "copy", silentVideo]);

  const seconds = input.timeline.durationInFrames / input.timeline.fps;
  const leadFrames = (() => {
    let frames = 0;
    for (const shot of input.timeline.shots) {
      if (shot.narration.trim()) break;
      frames += shot.durationInFrames;
    }
    return frames;
  })();
  const leadSeconds = leadFrames / input.timeline.fps;
  const voiceSeconds = Math.max(0.4, seconds - leadSeconds);
  let voicePath = input.voicePath && existsSync(input.voicePath) ? input.voicePath : "";
  if (!voicePath) {
    voicePath = path.join(input.workDir, "voice.wav");
    const spoken = spokenText(input.timeline) || "Heartland Report";
    const mockSeconds = Math.max(voiceSeconds, estimateSpeechDurationSeconds(spoken));
    await writeMockSpeechWav(voicePath, mockSeconds, spoken);
    notices.push("Kokoro and edge-tts were not used for this pass. A local speech-cadence track stands in.");
  }
  const outro = input.timeline.shots.find((shot) => shot.type === "OUTRO");
  const outroMs = Math.round(((outro?.startFrame ?? 0) / input.timeline.fps) * 1000);
  const base = (input.basename || "heartland-report").replace(/[^a-zA-Z0-9_-]/g, "");
  const landscape = path.join(input.outDir, `${base}-1080p.mp4`);
  const whoosh = path.join(input.workDir, "whoosh.wav");
  await runFfmpeg(["-f", "lavfi", "-i", whooshSource(), "-t", "0.35", whoosh]);
  try {
    await runFfmpeg([
      "-i",
      silentVideo,
      "-f",
      "lavfi",
      "-t",
      seconds.toFixed(3),
      "-i",
      newsBedSource(seconds),
      "-i",
      voicePath,
      "-i",
      whoosh,
      "-filter_complex",
      showMixFilter({
        leadMs: Math.round(leadSeconds * 1000),
        voiceSeconds,
        totalSeconds: seconds,
        outroMs,
      }),
      "-map",
      "0:v",
      "-map",
      "[out]",
      "-c:v",
      "copy",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-t",
      seconds.toFixed(3),
      "-movflags",
      "+faststart",
      landscape,
    ]);
  } catch (error) {
    const reason = error instanceof Error ? error.message.slice(0, 180) : "mix failed";
    notices.push(`Loudness mix fell back to a simple voice join (${reason}).`);
    await runFfmpeg([
      "-i",
      silentVideo,
      "-i",
      voicePath,
      "-c:v",
      "copy",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-shortest",
      "-movflags",
      "+faststart",
      landscape,
    ]);
  }

  const range = strongestShortRange(input.timeline);
  const shortWidth = profile.ci ? 360 : 1080;
  const shortHeight = profile.ci ? 640 : 1920;
  const shortPath = path.join(input.outDir, `${base}-9x16.mp4`);
  const start = range.startFrame / input.timeline.fps;
  const duration = Math.max(0.5, (range.endFrame - range.startFrame) / input.timeline.fps);
  const topH = Math.round(shortHeight * 0.42);
  const midH = Math.round(shortHeight * 0.34);
  await runFfmpeg([
    "-ss",
    start.toFixed(3),
    "-t",
    duration.toFixed(3),
    "-i",
    landscape,
    "-filter_complex",
    `[0:v]split=3[bg][top][mid];[bg]scale=${shortWidth}:${shortHeight}:force_original_aspect_ratio=increase,crop=${shortWidth}:${shortHeight},boxblur=8:1[b];[top]crop=iw:ih*0.42:0:0,scale=${shortWidth}:${topH}[t];[mid]crop=iw:ih*0.46:0:ih*0.2,scale=${shortWidth}:${midH}[m];[b][t]overlay=0:16[x];[x][m]overlay=0:${topH + 32}[v]`,
    "-map",
    "[v]",
    "-map",
    "0:a",
    "-c:v",
    "libx264",
    "-profile:v",
    "high",
    "-preset",
    "veryfast",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-shortest",
    shortPath,
  ]);

  const thumb = path.join(input.outDir, `${base}-thumbnail.jpg`);
  const headline = safeText(thumbnailWords(input.timeline), 28);
  await runFfmpeg([
    "-f",
    "lavfi",
    "-i",
    `color=c=${brand.wallHex}:s=1280x720:d=1`,
    "-loop",
    "1",
    "-i",
    avatarPng,
    "-filter_complex",
    `[1:v]scale=460:-1[av];[0:v][av]overlay=820:40:format=auto,drawbox=x=36:y=36:w=280:h=64:color=${ffmpegHex(brand.danger)}:t=fill,${draw("BREAKING", 58, 50, 32, "white")},${draw(headline, 48, 360, 64, "white")},${draw("HEARTLAND REPORT", 48, 460, 28, ffmpegHex(brand.gold))}`,
    "-frames:v",
    "1",
    thumb,
  ]);

  const srtPath = path.join(input.outDir, `${base}.srt`);
  await writeFile(srtPath, timelineToSrt(input.timeline), "utf8");
  return { landscape, short: shortPath, thumbnail: thumb, srt: srtPath, notices };
}
