import { existsSync } from "fs";
import { mkdir, readFile } from "fs/promises";
import path from "path";
import { getConfig } from "@/lib/env";
import { videoAssetsDir } from "@/lib/storage";
import { prepareAnchor, loudnessFromWav } from "@/lib/tv-news/avatar";
import { ensureAnimeReference, loadChannelAvatarStyle } from "@/lib/tv-news/avatar-style";
import { downloadBroll, searchBroll, writeGeneratedPlate } from "@/lib/tv-news/broll";
import { spokenText } from "@/lib/tv-news/director";
import { alignCuesToWords, cuesForShots } from "@/lib/tv-news/emphasis";
import { assertTrackedAsset } from "@/lib/tv-news/license";
import { renderTvNewsFiles } from "@/lib/tv-news/render-ffmpeg";
import { assessShowRisk } from "@/lib/tv-news/risk-gate";
import {
  addTvNewsAsset,
  getTvNewsShowByProject,
  saveTvNewsShow,
  type TvNewsShowDTO,
} from "@/lib/tv-news/store";
import { isCardShot, parseTvNewsTimeline, type VisualAsset } from "@/lib/tv-news/schema";
import { estimateLipSyncCost, nvidiaPresent, renderGpuLipSync, renderHostedLipSync, selectLipSyncProvider } from "@/lib/tv-news/lipsync";
import { estimateAnimatorCost, renderTalkingUpperBody, selectAnimatorProvider } from "@/lib/tv-news/animator";
import { blinkFrames as blinkSchedule } from "@/lib/tv-news/motion";
import { nodFrameIndexes, readPcm16Mono, analyzeProsody } from "@/lib/tv-news/prosody";
import { synthesizeNarration } from "@/lib/tv-news/voice-provider";
import { writeV2 } from "@/lib/tv-news/v2-store";
import { addVideoAsset, getVideoProject, updateVideoProject, upsertVideoJob, type VideoProjectDTO } from "@/lib/video/store";

export async function renderTvNewsProject(projectId: string): Promise<VideoProjectDTO> {
  const show = await getTvNewsShowByProject(projectId);
  if (!show) throw new Error("This project is not a TV News show.");
  const project = await getVideoProject(projectId);
  if (!project) throw new Error("Video project not found.");

  await upsertVideoJob({
    projectId,
    step: "render",
    status: "running",
    progress: 4,
    error: null,
    note: "Directing Heartland Report",
  });

  try {
    const notices = [...show.notices];
    const withStills = await attachStills(show, notices);
    const anchor = await prepareAnchor(withStills.timeline.avatar.src);
    notices.push(anchor.note);
    const voice = await synthesizeVoice(withStills, notices);
    const config = getConfig();
    const gpu = await nvidiaPresent();
    const seconds = withStills.timeline.durationInFrames / Math.max(1, withStills.timeline.fps);
    const profile = await loadChannelAvatarStyle();
    const style = withStills.timeline.avatar.style || profile.style;
    let stillPath = anchor.halfBodyPath;
    if (style === "anime") {
      const anime = await ensureAnimeReference(anchor.halfBodyPath).catch(() => null);
      if (anime) {
        stillPath = anime;
        notices.push("Anime plate reused from the cached reference for this photo.");
      } else {
        notices.push("Anime reference could not be built. The realistic cutout is used.");
      }
    }
    const leadFrames = (() => {
      let frames = 0;
      for (const shot of withStills.timeline.shots) {
        if (shot.narration.trim()) break;
        frames += shot.durationInFrames;
      }
      return frames;
    })();
    const words =
      voice && voice.words.length > 0
        ? voice.words.map((word) => ({
            word: word.word,
            startFrame: word.startFrame + leadFrames,
            endFrame: word.endFrame + leadFrames,
          }))
        : withStills.timeline.words;
    const cues = alignCuesToWords(cuesForShots(withStills.timeline.shots, withStills.timeline.fps), words);
    const blinks = blinkSchedule(withStills.timeline.durationInFrames, withStills.timeline.fps);
    let loudness = withStills.timeline.loudness;
    let nodFrames: number[] = cues.filter((cue) => cue.kind === "stress").map((cue) => cue.startFrame);
    if (voice?.path && existsSync(voice.path)) {
      loudness = await loudnessFromWav(voice.path, withStills.timeline.fps);
      const pcm = readPcm16Mono(await readFile(voice.path));
      if (pcm) {
        const prosody = analyzeProsody(pcm.samples, pcm.sampleRate, withStills.timeline.fps);
        nodFrames = nodFrameIndexes(prosody, nodFrames);
      }
    }
    const animatorChoice = selectAnimatorProvider({
      requested: withStills.timeline.animatorRequest,
      allowPaid: withStills.timeline.allowPaidAnimator,
      replicateKey: config.replicateToken,
      falKey: config.falKey,
      gpu,
      sidecarUrl: config.avatarAnimatorUrl,
    });
    const animatorEstimate = estimateAnimatorCost({
      provider: animatorChoice.provider,
      seconds,
      model: animatorChoice.model,
    });
    notices.push(`${animatorEstimate.note} About $${animatorEstimate.usd.toFixed(2)} for this video.`);
    const animated = await renderTalkingUpperBody({
      stillPath,
      audioPath: voice?.path ?? null,
      shots: withStills.timeline.shots,
      fps: withStills.timeline.fps,
      style: style === "anime" ? "anime" : "realistic",
      cues,
      blinkFrames: blinks,
      nodFrames,
      requested: withStills.timeline.animatorRequest,
      allowPaid: withStills.timeline.allowPaidAnimator,
    });
    notices.push(animated.notice);
    if (animated.qa && !animated.qa.passed && process.env.TV_NEWS_CI !== "1") {
      const failed = parseTvNewsTimeline({
        ...withStills.timeline,
        words,
        loudness,
        blinkFrames: blinks,
        cues,
        motionQa: animated.qa,
        avatar: {
          ...withStills.timeline.avatar,
          style,
          cutoutSrc: anchor.cutoutPath,
          halfBodySrc: anchor.halfBodyPath,
          animeRefSrc: style === "anime" ? stillPath : withStills.timeline.avatar.animeRefSrc,
          animatorSrc: animated.path,
          animatorProvider: animated.provider,
        },
      });
      await saveTvNewsShow(show.id, { timeline: failed, notices });
      throw new Error(animated.qa.report);
    }
    if (!animated.path && process.env.TV_NEWS_CI !== "1") {
      throw new Error(animated.notice || "The anchor clip was not created.");
    }
    let lipsyncSrc: string | null = null;
    let lipsyncProvider: "none" | "replicate" | "sync" | "gpu" | "puppet" = "none";
    if (withStills.timeline.latentsyncPost) {
      const lipsyncChoice = selectLipSyncProvider({
        allowPaid: withStills.timeline.allowPaidLipsync,
        replicateKey: config.replicateToken,
        syncKey: config.syncApiKey,
        gpu,
        sidecarUrl: config.lipsyncUrl,
      });
      const hostedEstimate = estimateLipSyncCost(
        config.replicateToken ? "replicate" : config.syncApiKey ? "sync" : lipsyncChoice.provider,
        seconds,
      );
      notices.push(
        hostedEstimate.usd > 0
          ? `LatentSync post-pass. ${hostedEstimate.note} About $${hostedEstimate.usd.toFixed(2)} for this video.`
          : `LatentSync post-pass. ${lipsyncChoice.notice}`,
      );
      if ((lipsyncChoice.provider === "replicate" || lipsyncChoice.provider === "sync") && voice?.path && (animated.path || stillPath)) {
        const hosted = await renderHostedLipSync({
          provider: lipsyncChoice.provider,
          avatarPath: animated.path || stillPath,
          audioPath: voice.path,
          durationSeconds: seconds,
        });
        notices.push(hosted.notice);
        lipsyncSrc = hosted.path;
        lipsyncProvider = hosted.path ? lipsyncChoice.provider : "puppet";
      } else if (lipsyncChoice.provider === "gpu" && voice?.path) {
        const dest = path.join(videoAssetsDir(), "tv-cache", `gpu-${show.id}.mp4`);
        await mkdir(path.dirname(dest), { recursive: true });
        const gpuResult = await renderGpuLipSync(animated.path || stillPath, voice.path, dest);
        notices.push(gpuResult.notice);
        lipsyncSrc = gpuResult.path;
        lipsyncProvider = gpuResult.path ? "gpu" : "puppet";
      }
    } else {
      notices.push("LatentSync post-pass is off.");
    }
    const playable = lipsyncSrc || animated.path;
    const timeline = parseTvNewsTimeline({
      ...withStills.timeline,
      words,
      loudness,
      blinkFrames: blinks,
      cues,
      motionQa: animated.qa,
      avatar: {
        ...withStills.timeline.avatar,
        src: withStills.timeline.avatar.src,
        cutoutSrc: anchor.cutoutPath,
        halfBodySrc: anchor.halfBodyPath,
        tier: anchor.tier,
        transparent: anchor.transparent,
        style,
        animeRefSrc: style === "anime" ? stillPath : withStills.timeline.avatar.animeRefSrc,
        animatorSrc: playable,
        animatorProvider: animated.provider,
        lipsyncSrc,
        lipsyncProvider,
      },
      audio: voice
        ? {
            src: voice.path,
            durationInFrames: withStills.timeline.durationInFrames,
            kind: voice.kind,
          }
        : withStills.timeline.audio,
    });
    await saveTvNewsShow(show.id, {
      timeline,
      avatarTier: anchor.tier,
      voiceKind: voice?.kind ?? show.voiceKind,
      voicePath: voice?.path ?? show.voicePath,
      notices,
    });

    const safeId = projectId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 24);
    const outputs = await renderTvNewsFiles({
      timeline,
      outDir: videoAssetsDir(),
      workDir: path.join(videoAssetsDir(), "tv-work", safeId),
      avatarPath: anchor.halfBodyPath,
      voicePath: voice?.path ?? null,
      basename: `heartland-${safeId}`,
      onScene: async (index, total, shot) => {
        const progress = Math.min(92, Math.round(8 + (index / Math.max(1, total)) * 80));
        await saveTvNewsShow(show.id, { progressScene: `${shot.type} ${shot.id}` });
        await upsertVideoJob({
          projectId,
          step: "render",
          status: "running",
          progress,
          error: null,
          note: `Scene ${index + 1}/${total}: ${shot.type}`,
        });
      },
    });
    notices.push(...outputs.notices);
    await writeV2(show.id, {
      thumbnails: outputs.thumbnails,
      shorts: outputs.shorts.map((clip) => ({
        path: clip.path,
        title: clip.title,
        description: clip.description,
        tags: clip.tags,
        hook: clip.hook,
      })),
      titles: outputs.titles,
      thumbnailScores: outputs.thumbnailScores,
      graphics: outputs.graphics,
      baked: outputs.baked,
    });

    await addVideoAsset({
      projectId,
      type: "render",
      path: outputs.landscape,
      label: "Heartland Report 1080p",
      mimeType: "video/mp4",
    });
    await updateVideoProject(projectId, { status: "completed", timeline: project.timeline });

    const saved = await saveTvNewsShow(show.id, {
      notices,
      outputLandscape: outputs.landscape,
      outputShort: outputs.short,
      outputThumbnail: outputs.thumbnail,
      outputSrt: outputs.srt,
      progressScene: null,
    });
    const risk = await assessShowRisk(saved ?? show);
    await saveTvNewsShow(show.id, {
      riskScore: risk.score,
      riskDetail: `${risk.source}: ${risk.detail}`,
      riskBlocked: risk.blocked,
    });
    const uploadNote = risk.blocked
      ? `Render finished. Upload is blocked because the risk score is ${risk.score}.`
      : `Render finished. Risk score ${risk.score}.`;
    await upsertVideoJob({
      projectId,
      step: "render",
      status: "done",
      progress: 100,
      error: null,
      outputPath: outputs.landscape,
      note: `Scene ${timeline.shots.length}/${timeline.shots.length}: done. ${uploadNote}`,
    });
    return (await getVideoProject(projectId)) ?? project;
  } catch (error) {
    const message = error instanceof Error ? error.message : "TV News render failed.";
    await upsertVideoJob({
      projectId,
      step: "render",
      status: "failed",
      progress: 0,
      error: message,
      note: message,
    });
    throw error;
  }
}

async function attachStills(show: TvNewsShowDTO, notices: string[]): Promise<TvNewsShowDTO> {
  const shots = [...show.timeline.shots];
  let fetched = 0;
  for (const shot of shots) {
    if (shot.visual?.src || !isCardShot(shot.type) || fetched >= 8) continue;
    if (shot.type === "COLD_OPEN" || shot.type === "COMING_UP" || shot.type === "OUTRO" || shot.type === "QUOTE_CARD") {
      continue;
    }
    const query = shot.keywords || shot.headline;
    const found = await searchBroll(query);
    notices.push(...found.notices.filter((notice) => !notices.includes(notice)));
    const hit = found.hits[0];
    let localPath: string | null = null;
    let record = hit;
    if (hit) {
      localPath = await downloadBroll(hit).catch(() => null);
    }
    if (!localPath) {
      const plate = await writeGeneratedPlate(shot.headline || query, query);
      localPath = plate.path;
      record = plate.hit;
    }
    if (!record || !localPath) continue;
    const asset: VisualAsset = {
      id: `vis-${shot.id}`,
      src: localPath,
      provider: record.provider,
      license: record.license,
      licenseUrl: record.licenseUrl,
      author: record.author,
      sourceUrl: record.sourceUrl,
      attribution: record.attribution,
      requiresCredit: record.requiresCredit,
      keywords: query,
    };
    try {
      assertTrackedAsset({
        provider: asset.provider,
        license: asset.license,
        author: asset.author,
        sourceUrl: asset.sourceUrl,
        attribution: asset.attribution,
        requiresCredit: asset.requiresCredit,
        localPath,
      });
    } catch (error) {
      notices.push(error instanceof Error ? error.message : "Skipped a still.");
      continue;
    }
    shot.visual = asset;
    await addTvNewsAsset(show.id, {
      role: "broll",
      provider: asset.provider,
      license: asset.license,
      licenseUrl: asset.licenseUrl,
      author: asset.author,
      sourceUrl: asset.sourceUrl,
      attribution: asset.attribution,
      localPath,
      keywords: query,
      requiresCredit: asset.requiresCredit,
    });
    fetched += 1;
  }
  const timeline = { ...show.timeline, shots };
  await saveTvNewsShow(show.id, { timeline, notices });
  return { ...show, timeline, notices };
}

async function synthesizeVoice(
  show: TvNewsShowDTO,
  notices: string[],
): Promise<{ path: string; kind: "kokoro" | "edge-tts" | "upload" | "mock" | "chatterbox" | "openvoice" | "elevenlabs"; words: import("@/lib/tv-news/schema").WordTiming[] } | null> {
  const text = spokenText(show.timeline);
  if (!text.trim() && !(show.voiceKind === "upload" && show.voicePath && existsSync(show.voicePath))) return null;
  const dest = path.join(videoAssetsDir(), `tv-voice-${show.id}.wav`);
  const result = await synthesizeNarration({
    text,
    dest,
    fps: show.timeline.fps,
    requested: show.voiceKind,
    uploadPath: show.voicePath,
  });
  notices.push(result.notice);
  if (!result.path || !existsSync(result.path)) return null;
  const kind = result.engine;
  return { path: result.path, kind, words: result.words };
}
