import { randomUUID } from "crypto";
import { existsSync } from "fs";
import path from "path";
import { mediaBasename } from "@/lib/media-urls";
import { videoAssetsDir } from "@/lib/storage";
import { MuseTalkAvatarProvider } from "@/lib/video/providers/avatar";
import { KokoroTTSProvider } from "@/lib/video/providers/tts";
import { WhisperTranscriptProvider } from "@/lib/video/providers/whisper";
import { renderExplainerMp4 } from "@/lib/video/remotion-render";
import {
  addVideoAsset,
  getVideoProject,
  resolveAssetPublicUrl,
  updateVideoProject,
  upsertVideoJob,
  type ChatMessage,
  type VideoProjectDTO,
} from "@/lib/video/store";
import {
  generateStoryboard,
  type AvatarAssetInput,
  type BackgroundAssetInput,
} from "@/lib/video/storyboard";
import { normalizeTimeline, recomputeSceneFrames } from "@/lib/video/timeline";

function resolveDiskPathFromAsset(storedPath: string | null | undefined): string | null {
  if (!storedPath) return null;
  if (existsSync(storedPath)) return storedPath;
  if (storedPath.startsWith("/video-demo/")) {
    const candidate = path.resolve(process.cwd(), "public", storedPath.replace(/^\/+/, ""));
    if (existsSync(candidate)) return candidate;
  }
  const base = mediaBasename(storedPath);
  if (base) {
    const inAssets = path.join(videoAssetsDir(), base);
    if (existsSync(inAssets)) return inAssets;
  }
  return storedPath;
}

export async function runStoryboardStep(input: {
  projectId: string;
  script?: string;
  instruction?: string;
  appendChat?: boolean;
}): Promise<VideoProjectDTO> {
  const project = await getVideoProject(input.projectId);
  if (!project) throw new Error("Video project not found.");

  await upsertVideoJob({
    projectId: project.id,
    step: "storyboard",
    status: "running",
    progress: 25,
    error: null,
    note: "Storyboarding script and assigning scene layouts...",
  });

  try {
    const bgAssets: BackgroundAssetInput[] = project.assets
      .filter((a) => a.type === "background")
      .sort((a, b) => a.order - b.order)
      .map((a, idx) => ({
        id: a.id,
        src: a.url,
        label: a.label || `Slide ${idx + 1}`,
        order: idx,
      }));

    const avatarAssetRow = project.assets.find((a) => a.type === "avatar");
    const isVideoAvatar =
      avatarAssetRow?.mimeType?.startsWith("video/") ||
      /\.(webm|mp4)$/i.test(avatarAssetRow?.path ?? "");

    const avatarInput: AvatarAssetInput = avatarAssetRow
      ? {
          type: isVideoAvatar ? "video" : "image",
          src: avatarAssetRow.url,
          transparent: /\.webm$/i.test(avatarAssetRow.path) || !isVideoAvatar,
          mode: isVideoAvatar ? "chromakey" : "static-glow",
        }
      : {
          type: project.timeline.avatar.type,
          src: project.timeline.avatar.src,
          transparent: project.timeline.avatar.transparent,
          mode: project.timeline.avatar.mode,
        };

    const nextScript =
      input.script !== undefined && input.script.trim().length > 0
        ? input.script.trim()
        : project.script;

    const result = await generateStoryboard({
      script: nextScript,
      instruction: input.instruction,
      existingTimeline: project.timeline,
      backgrounds: bgAssets.length > 0 ? bgAssets : undefined,
      avatar: avatarInput,
      fps: project.timeline.fps || 30,
    });

    const now = new Date().toISOString();
    const nextChat: ChatMessage[] = [...project.chatHistory];
    if (input.appendChat !== false && (input.instruction?.trim() || input.script?.trim())) {
      const userText = [input.instruction?.trim(), input.script?.trim() ? `Script:\n${input.script.trim()}` : ""]
        .filter(Boolean)
        .join("\n\n");
      nextChat.push({
        id: `msg_${randomUUID().slice(0, 10)}`,
        role: "user",
        content: userText,
        createdAt: now,
      });
      nextChat.push({
        id: `msg_${randomUUID().slice(0, 10)}`,
        role: "assistant",
        content: result.assistantReply,
        createdAt: now,
        fallbackUsed: result.fallbackUsed,
        note: result.note,
      });
    }

    await updateVideoProject(project.id, {
      script: result.script,
      timeline: result.timeline,
      chatHistory: nextChat,
      status: "storyboarded",
    });

    await upsertVideoJob({
      projectId: project.id,
      step: "storyboard",
      status: "done",
      progress: 100,
      error: null,
      fallbackUsed: result.fallbackUsed,
      note: result.note,
    });

    return (await getVideoProject(project.id)) ?? project;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Storyboarding failed.";
    await upsertVideoJob({
      projectId: project.id,
      step: "storyboard",
      status: "failed",
      progress: 0,
      error: message,
    });
    throw error;
  }
}

export async function runVoiceAndTimestampsStep(input: {
  projectId: string;
  voice?: string;
}): Promise<VideoProjectDTO> {
  const project = await getVideoProject(input.projectId);
  if (!project) throw new Error("Video project not found.");

  await upsertVideoJob({
    projectId: project.id,
    step: "voice",
    status: "running",
    progress: 20,
    error: null,
    note: "Synthesizing voiceover and extracting word-level timestamps...",
  });

  try {
    const scriptText =
      project.script.trim() ||
      project.timeline.scenes.map((s) => s.narration || s.imageLabel).join(". ");

    const audioFileName = `voice-${project.id.replace(/[^a-zA-Z0-9_-]/g, "")}-${Date.now()}.wav`;
    const audioOutputPath = path.join(videoAssetsDir(), audioFileName);

    const tts = new KokoroTTSProvider();
    const ttsResult = await tts.synthesize({
      text: scriptText,
      outputPath: audioOutputPath,
      voice: input.voice,
      fps: project.timeline.fps || 30,
    });

    await upsertVideoJob({
      projectId: project.id,
      step: "voice",
      status: "running",
      progress: 65,
      error: null,
      fallbackUsed: ttsResult.fallbackUsed,
      note: "Aligning word timestamps with Whisper...",
    });

    const whisper = new WhisperTranscriptProvider();
    const transcriptResult = await whisper.transcribe({
      audioPath: ttsResult.audioPath,
      scriptText,
      durationSeconds: ttsResult.durationSeconds,
      fps: project.timeline.fps || 30,
    });

    // Scale scenes proportionally to match synthesized voiceover frame count
    const currentFrames =
      project.timeline.scenes.reduce((acc, s) => acc + s.durationInFrames, 0) || 1;
    const targetFrames = Math.max(30, ttsResult.durationInFrames);
    const ratio = targetFrames / currentFrames;
    const scaledScenes = project.timeline.scenes.map((scene) => ({
      ...scene,
      durationInFrames: Math.max(30, Math.round(scene.durationInFrames * ratio)),
    }));
    const { scenes, durationInFrames } = recomputeSceneFrames(scaledScenes);

    const audioUrl = resolveAssetPublicUrl(ttsResult.audioPath);
    const updatedTimeline = normalizeTimeline({
      ...project.timeline,
      durationInFrames,
      audio: {
        src: audioUrl,
        durationInFrames,
        kind: ttsResult.provider.startsWith("kokoro") ? "kokoro" : "mock",
      },
      scenes,
      words: transcriptResult.words,
    });

    await addVideoAsset({
      projectId: project.id,
      type: "audio",
      path: ttsResult.audioPath,
      label: `Voiceover (${Math.round(ttsResult.durationSeconds)}s)`,
      mimeType: "audio/wav",
    });

    await updateVideoProject(project.id, {
      timeline: updatedTimeline,
      status: "voiced",
    });

    const combinedNote = `${ttsResult.note} ${transcriptResult.note}`;
    await upsertVideoJob({
      projectId: project.id,
      step: "voice",
      status: "done",
      progress: 100,
      error: null,
      outputPath: ttsResult.audioPath,
      fallbackUsed: ttsResult.fallbackUsed || transcriptResult.fallbackUsed,
      note: combinedNote,
    });

    return (await getVideoProject(project.id)) ?? project;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Voice generation failed.";
    await upsertVideoJob({
      projectId: project.id,
      step: "voice",
      status: "failed",
      progress: 0,
      error: message,
    });
    throw error;
  }
}

export async function runAvatarSyncStep(input: {
  projectId: string;
  chromaKeyColor?: string;
}): Promise<VideoProjectDTO> {
  const project = await getVideoProject(input.projectId);
  if (!project) throw new Error("Video project not found.");

  await upsertVideoJob({
    projectId: project.id,
    step: "avatar",
    status: "running",
    progress: 30,
    error: null,
    note: "Syncing talking avatar & preparing alpha overlay...",
  });

  try {
    const avatarAsset = project.assets.find((a) => a.type === "avatar");
    const audioAsset = project.assets.find((a) => a.type === "audio");

    const avatarDiskPath = resolveDiskPathFromAsset(
      avatarAsset?.path ?? project.timeline.avatar.src,
    );
    const audioDiskPath = resolveDiskPathFromAsset(
      audioAsset?.path ?? project.timeline.audio.src,
    );

    const isVideo =
      avatarAsset?.mimeType?.startsWith("video/") ||
      /\.(webm|mp4)$/i.test(avatarDiskPath ?? "") ||
      project.timeline.avatar.type === "video";

    const provider = new MuseTalkAvatarProvider();
    const avatarResult = await provider.prepareAvatar({
      avatarAssetPath: avatarDiskPath,
      avatarType: isVideo ? "video" : "image",
      audioPath: audioDiskPath,
      outputDir: videoAssetsDir(),
      chromaKeyColor: input.chromaKeyColor,
    });

    const publicAvatarUrl = resolveAssetPublicUrl(avatarResult.outputPath);
    const updatedTimeline = normalizeTimeline({
      ...project.timeline,
      avatar: {
        type: avatarResult.type,
        src: publicAvatarUrl,
        transparent: avatarResult.transparent,
        mode: avatarResult.mode,
      },
    });

    await updateVideoProject(project.id, {
      timeline: updatedTimeline,
      status: "ready",
    });

    await upsertVideoJob({
      projectId: project.id,
      step: "avatar",
      status: "done",
      progress: 100,
      error: null,
      outputPath: avatarResult.outputPath,
      fallbackUsed: avatarResult.fallbackUsed,
      note: avatarResult.note,
    });

    return (await getVideoProject(project.id)) ?? project;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Avatar sync failed.";
    await upsertVideoJob({
      projectId: project.id,
      step: "avatar",
      status: "failed",
      progress: 0,
      error: message,
    });
    throw error;
  }
}

const activeProjectRenders = new Set<string>();

export async function runRenderStep(input: {
  projectId: string;
}): Promise<VideoProjectDTO> {
  const project = await getVideoProject(input.projectId);
  if (!project) throw new Error("Video project not found.");

  if (activeProjectRenders.has(project.id)) {
    return project;
  }

  const tvShow = await import("@/lib/tv-news/store")
    .then((mod) => mod.getTvNewsShowByProject(project.id))
    .catch(() => null);
  if (tvShow) {
    activeProjectRenders.add(project.id);
    try {
      const { renderTvNewsProject } = await import("@/lib/tv-news/pipeline");
      return await renderTvNewsProject(project.id);
    } finally {
      activeProjectRenders.delete(project.id);
    }
  }

  activeProjectRenders.add(project.id);

  await upsertVideoJob({
    projectId: project.id,
    step: "render",
    status: "running",
    progress: 5,
    error: null,
    note: "Bundling Remotion composition & rendering 1920x1080 H.264 MP4...",
  });

  try {
    // Ensure audio track exists before rendering
    let currentProject = project;
    if (!currentProject.timeline.audio.src) {
      currentProject = await runVoiceAndTimestampsStep({ projectId: project.id });
    }

    const renderResult = await renderExplainerMp4({
      projectId: currentProject.id,
      timeline: currentProject.timeline,
      onProgress: async (percent) => {
        await upsertVideoJob({
          projectId: currentProject.id,
          step: "render",
          status: "running",
          progress: percent,
          error: null,
          note: `Rendering 1080p MP4 (${percent}%)...`,
        });
      },
    });

    await addVideoAsset({
      projectId: currentProject.id,
      type: "render",
      path: renderResult.publishedPath,
      label: "Rendered 1080p MP4 (Rumble Ready)",
      mimeType: "video/mp4",
    });

    await updateVideoProject(currentProject.id, {
      status: "completed",
    });

    await upsertVideoJob({
      projectId: currentProject.id,
      step: "render",
      status: "done",
      progress: 100,
      error: null,
      outputPath: renderResult.publishedPath,
      fallbackUsed: renderResult.renderer !== "remotion",
      note: renderResult.note,
    });

    return (await getVideoProject(currentProject.id)) ?? currentProject;
  } catch (error) {
    const message = error instanceof Error ? error.message : "1080p MP4 render failed.";
    await upsertVideoJob({
      projectId: project.id,
      step: "render",
      status: "failed",
      progress: 0,
      error: message,
    });
    throw error;
  } finally {
    activeProjectRenders.delete(project.id);
  }
}

export async function runFullPreparationPipeline(input: {
  projectId: string;
  script?: string;
  instruction?: string;
  chromaKeyColor?: string;
}): Promise<VideoProjectDTO> {
  await runStoryboardStep({
    projectId: input.projectId,
    script: input.script,
    instruction: input.instruction,
    appendChat: true,
  });
  await runVoiceAndTimestampsStep({ projectId: input.projectId });
  return await runAvatarSyncStep({
    projectId: input.projectId,
    chromaKeyColor: input.chromaKeyColor,
  });
}
