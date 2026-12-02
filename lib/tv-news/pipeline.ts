import { existsSync } from "fs";
import { mkdir } from "fs/promises";
import path from "path";
import { getConfig } from "@/lib/env";
import { videoAssetsDir } from "@/lib/storage";
import { prepareAnchor } from "@/lib/tv-news/avatar";
import { downloadBroll, searchBroll, writeGeneratedPlate } from "@/lib/tv-news/broll";
import { spokenText } from "@/lib/tv-news/director";
import { assertTrackedAsset } from "@/lib/tv-news/license";
import { renderTvNewsFiles } from "@/lib/tv-news/render-ffmpeg";
import { assessShowRisk } from "@/lib/tv-news/risk-gate";
import {
  addTvNewsAsset,
  getTvNewsShowByProject,
  saveTvNewsShow,
  type TvNewsShowDTO,
} from "@/lib/tv-news/store";
import { isCardShot, type VisualAsset } from "@/lib/tv-news/schema";
import { estimateLipSyncCost, nvidiaPresent, renderGpuLipSync, renderHostedLipSync, selectLipSyncProvider } from "@/lib/tv-news/lipsync";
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
    const lipsyncChoice = selectLipSyncProvider({
      allowPaid: withStills.timeline.allowPaidLipsync,
      replicateKey: config.replicateToken,
      syncKey: config.syncApiKey,
      gpu,
      sidecarUrl: config.lipsyncUrl,
    });
    const hostedEstimate = estimateLipSyncCost(config.replicateToken ? "replicate" : config.syncApiKey ? "sync" : lipsyncChoice.provider, seconds);
    notices.push(hostedEstimate.usd > 0 ? `${hostedEstimate.note} About $${hostedEstimate.usd.toFixed(2)} for this video.` : lipsyncChoice.notice);
    let lipsyncSrc: string | null = withStills.timeline.avatar.lipsyncSrc;
    let lipsyncProvider = lipsyncChoice.provider;
    if ((lipsyncChoice.provider === "replicate" || lipsyncChoice.provider === "sync") && voice?.path && anchor.halfBodyPath) {
      const hosted = await renderHostedLipSync({
        provider: lipsyncChoice.provider,
        avatarPath: anchor.halfBodyPath,
        audioPath: voice.path,
        durationSeconds: seconds,
      });
      notices.push(hosted.notice);
      lipsyncSrc = hosted.path;
      if (!hosted.path) lipsyncProvider = "puppet";
    } else if (lipsyncChoice.provider === "gpu" && voice?.path && anchor.halfBodyPath) {
      const dest = path.join(videoAssetsDir(), "tv-cache", `gpu-${show.id}.mp4`);
      await mkdir(path.dirname(dest), { recursive: true });
      const gpuResult = await renderGpuLipSync(anchor.halfBodyPath, voice.path, dest);
      notices.push(gpuResult.notice);
      lipsyncSrc = gpuResult.path;
      if (!gpuResult.path) lipsyncProvider = "puppet";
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
    const timeline = {
      ...withStills.timeline,
      words,
      avatar: {
        ...withStills.timeline.avatar,
        src: withStills.timeline.avatar.src,
        cutoutSrc: anchor.cutoutPath,
        halfBodySrc: anchor.halfBodyPath,
        tier: anchor.tier,
        transparent: anchor.transparent,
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
    };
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
