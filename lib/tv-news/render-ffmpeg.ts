import { createHash } from "crypto";
import { existsSync, statSync } from "fs";
import { copyFile, mkdir, writeFile } from "fs/promises";
import path from "path";
import { fontFilter, runFfmpeg } from "@/lib/media/ffmpeg";
import { newsBedSource, showMixFilter, whooshSource } from "@/lib/tv-news/audio-graph";
import { brandFor, type StudioBrand } from "@/lib/tv-news/brand";
import { timelineToSrt } from "@/lib/tv-news/captions";
import { spokenText } from "@/lib/tv-news/director";
import { easedKenBurnsX, graphicsPlan, shotGraphicsFilter, shotTransitionFilter } from "@/lib/tv-news/graphics-filters";
import { layoutFor } from "@/lib/tv-news/layout";
import { explainThumbnails, buildTitleOptions } from "@/lib/tv-news/packaging";
import { renderPuppetClip } from "@/lib/tv-news/puppet";
import { tryRemotionOverlays } from "@/lib/tv-news/remotion-layer";
import { isAnchorShot, type TvNewsShot, type TvNewsTimeline } from "@/lib/tv-news/schema";
import { deskBlurSigma, insetBlurSigma, wallBlurSigma } from "@/lib/tv-news/studio-plate";
import { pickShortClips, type ShortClip } from "@/lib/tv-news/shorts";
import { estimateSpeechDurationSeconds, writeMockSpeechWav } from "@/lib/video/providers/tts";

export type RenderProfile = {
  width: number;
  height: number;
  fps: number;
  ci: boolean;
};

export type PackagedShort = ShortClip & { path: string };

export type TvNewsOutputs = {
  landscape: string;
  short: string;
  thumbnail: string;
  srt: string;
  notices: string[];
  thumbnails: string[];
  shorts: PackagedShort[];
  titles: Array<{ text: string; score: number; reasons: string[] }>;
  thumbnailScores: Array<{ id: string; headline: string; score: number; reasons: string[] }>;
  graphics: "remotion" | "ffmpeg";
  baked: string[];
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
        gfx: "v3-plate",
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

async function mapPool<T>(items: T[], limit: number, worker: (item: T, index: number) => Promise<void>): Promise<void> {
  let next = 0;
  const run = async () => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      await worker(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, Math.max(1, items.length)) }, () => run()));
}

async function renderShot(input: {
  shot: TvNewsShot;
  index: number;
  timeline: TvNewsTimeline;
  profile: RenderProfile;
  wallPng: string;
  deskPng: string;
  avatarPng: string;
  avatarVideo: string | null;
  bakeGraphics: boolean;
  workDir: string;
  dest: string;
}): Promise<void> {
  if (existsSync(input.dest) && statSync(input.dest).size > 512) return;
  const { shot, timeline, profile } = input;
  const brand = brandFor(timeline.preset);
  const layout = layoutFor(profile.width, profile.height);
  const seconds = Math.max(0.4, shot.durationInFrames / timeline.fps);
  const plate = path.join(input.workDir, `plate-${shot.id}.png`);
  const card = shot.type === "DATA_CARD" || shot.type === "QUOTE_CARD";
  const visual = card ? "" : resolveStill(shot.visual?.src, "");
  if (visual && existsSync(visual) && !visual.endsWith(".svg")) {
    await raster(visual, plate, profile.width, profile.height).catch(async () => {
      await ensurePlate(plate, shot.keywords || shot.headline || "Heartland", brand, profile.width, profile.height);
    });
  } else if (visual.endsWith(".svg")) {
    await raster(visual, plate, profile.width, profile.height);
  } else {
    await ensurePlate(plate, card ? " " : shot.keywords || shot.headline || "Heartland", brand, profile.width, profile.height);
  }

  const anchor = isAnchorShot(shot.type) || shot.type === "OTS_BOX" || shot.type === "SPLIT_SCREEN";
  const ots = shot.type === "OTS_BOX" || shot.type === "SPLIT_SCREEN";
  const wallW = shot.type === "FULLSCREEN_BROLL" ? profile.width : ots ? Math.round(profile.width * 0.46) : layout.videoWall.w;
  const wallH = shot.type === "FULLSCREEN_BROLL" ? profile.height : ots ? Math.round(profile.height * 0.42) : layout.videoWall.h;
  const wallX = shot.type === "FULLSCREEN_BROLL" ? 0 : ots ? Math.round(profile.width * 0.5) : layout.videoWall.x;
  const wallY = shot.type === "FULLSCREEN_BROLL" ? 0 : ots ? Math.round(profile.height * 0.16) : layout.videoWall.y;
  const avW = Math.round(profile.width * (shot.type === "OTS_BOX" || shot.type === "SPLIT_SCREEN" ? 0.42 : 0.34) * (anchor && isAnchorShot(shot.type) ? shot.scale : 1));
  const avX = shot.type === "OTS_BOX" || shot.type === "SPLIT_SCREEN" ? Math.round(profile.width * 0.04) : Math.round((profile.width - avW) / 2);
  const avY = Math.round(profile.height * (isAnchorShot(shot.type) ? 0.08 : 0.16) - Math.max(0, shot.scale - 1) * profile.height * 0.08);
  const zoomW = Math.max(wallW + 8, Math.round(wallW * 1.12));
  const zoomH = Math.max(wallH + 8, Math.round(wallH * 1.12));
  const grade = shot.type === "FULLSCREEN_BROLL" ? ",eq=contrast=1.05:saturation=0.92,vignette=PI/5" : `,gblur=sigma=${insetBlurSigma(profile.width).toFixed(2)}`;
  const showDesk = isAnchorShot(shot.type);
  const showAvatar = anchor && shot.type !== "COLD_OPEN";
  const graphics = input.bakeGraphics ? shotGraphicsFilter({ shot, timeline, layout, brand, seconds }) : "";
  const transition = input.bakeGraphics ? shotTransitionFilter(shot, input.index, brand) : "format=yuv420p";
  const tail = [graphics, transition, "format=yuv420p"].filter(Boolean).join(",");
  const push = `((t/${seconds.toFixed(3)})*(t/${seconds.toFixed(3)})*(3-2*(t/${seconds.toFixed(3)})))`;
  const chain = [
    `[1:v]scale=${profile.width}:${profile.height},gblur=sigma=${wallBlurSigma(profile.width).toFixed(2)}[wall]`,
    `[2:v]scale=${zoomW}:${zoomH}:force_original_aspect_ratio=increase,crop=${wallW}:${wallH}:x=${easedKenBurnsX(seconds)}:y='(in_h-out_h)*0.3'${grade}[broll]`,
    `[3:v]scale=w='max(2\\,${Math.max(2, avW)}*(1+0.045*${push}))':h=-1:eval=frame${process.env.AVATAR_KEY_COLOR?.trim() ? `,colorkey=${process.env.AVATAR_KEY_COLOR.trim().startsWith("0x") ? process.env.AVATAR_KEY_COLOR.trim() : `0x${process.env.AVATAR_KEY_COLOR.trim().replace("#", "")}`}:0.18:0.08` : ""}[avatar]`,
    `[4:v]scale=${profile.width}:${profile.height}${deskBlurSigma() > 0 ? `,gblur=sigma=${deskBlurSigma()}` : ""}[desk]`,
    `[0:v][wall]overlay=0:0:format=auto[a]`,
    `[a][broll]overlay=${wallX}:${wallY}:format=auto[b]`,
    showAvatar
      ? `[b][avatar]overlay=${avX}:${Math.max(0, avY)}:format=auto[c]`
      : `[b][avatar]overlay=0:0:enable=0:format=auto[c]`,
    showDesk ? `[c][desk]overlay=0:0:format=auto[d]` : `[c][desk]overlay=0:0:enable=0:format=auto[d]`,
    `[d]${tail}[v]`,
  ].join(";");

  const avatarArgs = input.avatarVideo
    ? ["-ss", (shot.startFrame / timeline.fps).toFixed(3), "-stream_loop", "-1", "-t", seconds.toFixed(3), "-i", input.avatarVideo]
    : ["-loop", "1", "-i", input.avatarPng];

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
    ...avatarArgs,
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
    profile.ci ? "ultrafast" : "veryfast",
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

  const overlay = await tryRemotionOverlays({
    timeline: input.timeline,
    workDir: input.workDir,
    width: profile.width,
    height: profile.height,
  });
  if (overlay.notice) notices.push(overlay.notice);
  const bakeGraphics = !overlay.files;
  const baked = new Set<string>();
  input.timeline.shots.forEach((shot, index) => {
    const plan = graphicsPlan(shot, index);
    if (plan.captions) baked.add("captions");
    if (plan.dataCard) baked.add("data-card");
    if (plan.quoteCard) baked.add("quote-card");
    baked.add("transition");
  });
  if (!bakeGraphics) baked.add("remotion-overlay");

  let avatarVideo: string | null = null;
  const provided = input.timeline.avatar.animatorSrc || input.timeline.avatar.lipsyncSrc;
  if (provided && existsSync(provided)) avatarVideo = provided;
  else if (!profile.ci && process.env.TV_NEWS_PUPPET !== "0") {
    const puppetDest = path.join(input.workDir, "puppet.mp4");
    const seconds = input.timeline.durationInFrames / input.timeline.fps;
    const puppet = await renderPuppetClip({
      avatarPath: avatarPng,
      dest: puppetDest,
      seconds,
      width: 480,
      height: 640,
      fps: profile.fps,
    }).catch((error: unknown) => {
      notices.push(`CPU puppet was skipped (${error instanceof Error ? error.message.slice(0, 140) : "ffmpeg"}).`);
      return null;
    });
    if (puppet) {
      avatarVideo = puppet.path;
      notices.push(puppet.notice);
    }
  }

  const total = input.timeline.shots.length;
  const clips = new Array<string>(total);
  const parallel = Math.max(1, Math.min(3, Number(process.env.TV_NEWS_PARALLEL || "2") || 2));
  await mapPool(input.timeline.shots, parallel, async (shot, index) => {
    const dest = path.join(input.workDir, `clip-${shot.id}-${clipCacheKey(shot, profile)}.mp4`);
    await input.onScene?.(index, total, shot);
    await renderShot({
      shot,
      index,
      timeline: input.timeline,
      profile,
      wallPng,
      deskPng,
      avatarPng,
      avatarVideo,
      bakeGraphics,
      workDir: input.workDir,
      dest,
    });
    if (overlay.files?.[index] && existsSync(overlay.files[index])) {
      const mixed = path.join(input.workDir, `mix-${shot.id}.mp4`);
      await runFfmpeg([
        "-i",
        dest,
        "-i",
        overlay.files[index],
        "-filter_complex",
        "[0:v][1:v]overlay=0:0:format=auto,format=yuv420p[v]",
        "-map",
        "[v]",
        "-c:v",
        "libx264",
        "-preset",
        profile.ci ? "ultrafast" : "veryfast",
        "-pix_fmt",
        "yuv420p",
        "-an",
        mixed,
      ]);
      clips[index] = mixed;
      return;
    }
    clips[index] = dest;
  });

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

  const picked = pickShortClips(input.timeline);
  const shortWidth = profile.ci ? 360 : 1080;
  const shortHeight = profile.ci ? 640 : 1920;
  const shorts: PackagedShort[] = [];
  for (let index = 0; index < picked.length; index += 1) {
    const clip = picked[index];
    const shortPath = path.join(input.outDir, index === 0 ? `${base}-9x16.mp4` : `${base}-short-${index + 1}.mp4`);
    const cache = path.join(input.workDir, `short-${clip.startFrame}-${clip.endFrame}-${shortWidth}.mp4`);
    if (!existsSync(cache)) {
      await renderVertical({
        landscape,
        dest: cache,
        start: clip.startFrame / input.timeline.fps,
        duration: Math.max(0.5, (clip.endFrame - clip.startFrame) / input.timeline.fps),
        width: shortWidth,
        height: shortHeight,
        hook: clip.hook,
        brand,
        ci: profile.ci,
      });
    }
    if (cache !== shortPath) await copyFile(cache, shortPath);
    shorts.push({ ...clip, path: shortPath });
  }
  const shortPath = shorts[0]?.path || path.join(input.outDir, `${base}-9x16.mp4`);

  const variants = explainThumbnails(input.timeline, input.timeline.shots.find((shot) => shot.headline)?.headline || "");
  const titles = buildTitleOptions(input.timeline.shots.find((shot) => shot.type !== "COLD_OPEN")?.headline || "Heartland Report");
  const thumbnails: string[] = [];
  const positions = [820, 40, 430];
  for (let index = 0; index < variants.length; index += 1) {
    const variant = variants[index];
    const thumb = path.join(input.outDir, index === 0 ? `${base}-thumbnail.jpg` : `${base}-thumbnail-${variant.id}.jpg`);
    const headline = safeText(variant.headline, 28);
    const x = positions[index] ?? 820;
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
      `[1:v]scale=460:-1[av];[0:v][av]overlay=${x}:40:format=auto,drawbox=x=36:y=36:w=300:h=64:color=${ffmpegHex(variant.tag === "EXCLUSIVE" ? brand.accent : brand.danger)}:t=fill,${thumbText(variant.tag, 58, 48, 28, "white")},${thumbText(headline, 48, 300, variant.fontSizeAt1280 > 100 ? 72 : 60, "white")},${thumbText("HEARTLAND REPORT", 48, 520, 28, ffmpegHex(brand.gold))}`,
      "-frames:v",
      "1",
      "-update",
      "1",
      thumb,
    ]);
    thumbnails.push(thumb);
  }

  const srtPath = path.join(input.outDir, `${base}.srt`);
  await writeFile(srtPath, timelineToSrt(input.timeline), "utf8");
  await writeFile(
    path.join(input.outDir, `${base}-package.json`),
    JSON.stringify({ titles, thumbnails: variants, shorts: shorts.map(({ path: file, title, description, tags, hook }) => ({ path: file, title, description, tags, hook })) }, null, 2),
    "utf8",
  );
  return {
    landscape,
    short: shortPath,
    thumbnail: thumbnails[0] || path.join(input.outDir, `${base}-thumbnail.jpg`),
    srt: srtPath,
    notices,
    thumbnails,
    shorts,
    titles,
    thumbnailScores: variants.map((variant) => ({
      id: variant.id,
      headline: variant.headline,
      score: variant.score,
      reasons: variant.reasons,
    })),
    graphics: bakeGraphics ? "ffmpeg" : "remotion",
    baked: [...baked],
  };
}

function thumbText(text: string, x: number, y: number, size: number, color: string): string {
  const body = safeText(text, 32);
  if (!body) return "null";
  return `drawtext=${fontFilter()}text='${body}':fontcolor=${color}:fontsize=${size}:x=${x}:y=${y}`;
}

async function renderVertical(input: {
  landscape: string;
  dest: string;
  start: number;
  duration: number;
  width: number;
  height: number;
  hook: string;
  brand: StudioBrand;
  ci: boolean;
}): Promise<void> {
  const topH = Math.round(input.height * 0.42);
  const midH = Math.round(input.height * 0.28);
  const hook = safeText(input.hook, 42);
  const endCard = "Full video on my channel";
  await runFfmpeg([
    "-ss",
    input.start.toFixed(3),
    "-t",
    input.duration.toFixed(3),
    "-i",
    input.landscape,
    "-filter_complex",
    `[0:v]split=3[bg][top][mid];[bg]scale=${input.width}:${input.height}:force_original_aspect_ratio=increase,crop=${input.width}:${input.height},boxblur=8:1[b];[top]crop=iw:ih*0.42:0:0,scale=${input.width}:${topH}[t];[mid]crop=iw:ih*0.46:0:ih*0.2,scale=${input.width}:${midH}[m];[b][t]overlay=0:16[x];[x][m]overlay=0:${topH + 24}[y];[y]drawbox=x=${Math.round(input.width * 0.55)}:y=24:w=${Math.round(input.width * 0.4)}:h=${Math.max(28, Math.round(input.height * 0.045))}:color=${ffmpegHex(input.brand.gold)}:t=fill,${thumbText("HEARTLAND", Math.round(input.width * 0.58), 30, Math.max(14, Math.round(input.height * 0.02)), "0x071426")},${thumbText(hook, Math.round(input.width * 0.08), Math.round(input.height * 0.72), Math.max(22, Math.round(input.height * 0.035)), "white")}:enable='lte(t\\,1)',${thumbText(endCard, Math.round(input.width * 0.08), Math.round(input.height * 0.9), Math.max(16, Math.round(input.height * 0.024)), ffmpegHex(input.brand.gold))}:enable='gte(t\\,${Math.max(0.2, input.duration - 1.2).toFixed(2)}')[v]`,
    "-map",
    "[v]",
    "-map",
    "0:a",
    "-c:v",
    "libx264",
    "-profile:v",
    "high",
    "-preset",
    input.ci ? "ultrafast" : "veryfast",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "160k",
    "-shortest",
    input.dest,
  ]);
}
