import { generateObject } from "ai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { z } from "zod";
import { getConfig } from "@/lib/env";
import {
  defaultKenBurnsForIndex,
  normalizeTimeline,
  recomputeSceneFrames,
  secondsToFrames,
  type AvatarLayout,
  type PipCorner,
  type PipShape,
  type Timeline,
  type TimelineScene,
} from "@/lib/video/timeline";
import { estimateSpeechDurationSeconds } from "@/lib/video/providers/tts";
import { estimateWordTimings } from "@/lib/video/providers/whisper";

export type BackgroundAssetInput = {
  id: string;
  src: string;
  label: string;
  order: number;
};

export type AvatarAssetInput = {
  type: "image" | "video";
  src: string | null;
  transparent: boolean;
  mode?: "musetalk" | "chromakey" | "static-glow";
};

export const DirectorScenePlanSchema = z.object({
  narration: z.string().min(1),
  durationSeconds: z.number().min(3).max(60),
  imageIndex: z.number().int().min(0),
  imageLabel: z.string(),
  avatarLayout: z.enum(["hero", "pip"]),
  pipCorner: z.enum(["bottom-right", "bottom-left"]),
  pipShape: z.enum(["circle", "rounded"]),
  pipScale: z.number().min(0.5).max(1.6),
  captionsEnabled: z.boolean(),
});

export const DirectorPlanSchema = z.object({
  assistantReply: z.string(),
  updatedScript: z.string(),
  captionsEnabled: z.boolean(),
  scenes: z.array(DirectorScenePlanSchema).min(1).max(20),
});

export type StoryboardResult = {
  timeline: Timeline;
  script: string;
  assistantReply: string;
  provider: "llm" | "local-fallback";
  fallbackUsed: boolean;
  note: string;
};

const DEFAULT_DEMO_BACKGROUNDS: BackgroundAssetInput[] = [
  {
    id: "demo-bg-1",
    src: "/video-demo/slide-1-architecture.svg",
    label: "1. Local-First Render Architecture",
    order: 0,
  },
  {
    id: "demo-bg-2",
    src: "/video-demo/slide-2-benchmarks.svg",
    label: "2. Throughput & Latency Benchmarks",
    order: 1,
  },
  {
    id: "demo-bg-3",
    src: "/video-demo/slide-3-remotion-pipeline.svg",
    label: "3. Remotion + Worker Frame Pipeline",
    order: 2,
  },
  {
    id: "demo-bg-4",
    src: "/video-demo/slide-4-rumble-growth.svg",
    label: "4. Rumble 1080p CPM & Retention Curve",
    order: 3,
  },
];

export function splitScriptIntoSections(script: string, targetScenes = 5): string[] {
  const clean = script.replace(/\r\n/g, "\n").trim();
  if (!clean) return [];

  const paragraphs = clean
    .split(/\n\s*\n+/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  if (paragraphs.length >= 3 && paragraphs.length <= 12) {
    return paragraphs;
  }

  const sentences = clean
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (sentences.length <= 1) {
    return [clean];
  }

  if (sentences.length <= targetScenes) {
    return sentences;
  }

  const desiredCount = Math.min(8, Math.max(3, targetScenes));
  const perGroup = Math.ceil(sentences.length / desiredCount);
  const grouped: string[] = [];
  for (let i = 0; i < sentences.length; i += perGroup) {
    grouped.push(sentences.slice(i, i + perGroup).join(" "));
  }
  return grouped;
}

export function parseInstructionHints(instruction: string): {
  pipCorner?: PipCorner;
  pipShape?: PipShape;
  pipScale?: number;
  captionsEnabled?: boolean;
  targetDurationSeconds?: number;
  introHero?: boolean;
  outroHero?: boolean;
  allHero?: boolean;
  allPip?: boolean;
  sceneOverrides: Array<{ sceneNumber: number; avatarLayout?: AvatarLayout; pipCorner?: PipCorner; pipShape?: PipShape; captionsEnabled?: boolean }>;
} {
  const lower = instruction.toLowerCase();
  let pipCorner: PipCorner | undefined;
  if (lower.includes("bottom-left") || lower.includes("bottom left") || /\bleft\s+(corner|pip)\b/.test(lower)) {
    pipCorner = "bottom-left";
  } else if (lower.includes("bottom-right") || lower.includes("bottom right") || /\bright\s+(corner|pip)\b/.test(lower)) {
    pipCorner = "bottom-right";
  }

  let pipShape: PipShape | undefined;
  if (lower.includes("rounded") || lower.includes("rectangle") || lower.includes("square")) {
    pipShape = "rounded";
  } else if (lower.includes("circle") || lower.includes("circular")) {
    pipShape = "circle";
  }

  let pipScale: number | undefined;
  if (lower.includes("larger pip") || lower.includes("bigger pip") || lower.includes("large pip")) {
    pipScale = 1.25;
  } else if (lower.includes("smaller pip") || lower.includes("small pip") || lower.includes("tiny pip")) {
    pipScale = 0.8;
  }

  let captionsEnabled: boolean | undefined;
  if (lower.includes("no caption") || lower.includes("captions off") || lower.includes("hide caption") || lower.includes("disable caption")) {
    captionsEnabled = false;
  } else if (lower.includes("captions on") || lower.includes("enable caption") || lower.includes("show caption")) {
    captionsEnabled = true;
  }

  let targetDurationSeconds: number | undefined;
  const minMatch = lower.match(/(\d+(?:\.\d+)?)\s*(?:-|\s)?(?:minute|min)\b/);
  const secMatch = lower.match(/(\d+)\s*(?:-|\s)?(?:second|sec|s)\b/);
  if (minMatch) {
    targetDurationSeconds = Math.round(Number(minMatch[1]) * 60);
  } else if (secMatch) {
    targetDurationSeconds = Number(secMatch[1]);
  }

  const allHero = /\ball\s+hero\b|\bhero\s+everywhere\b/.test(lower);
  const allPip = /\ball\s+pip\b|\bno\s+hero\b/.test(lower);
  const introHero = lower.includes("intro") && (lower.includes("big") || lower.includes("hero") || lower.includes("center")) ? true : undefined;
  const outroHero = lower.includes("outro") && (lower.includes("big") || lower.includes("hero") || lower.includes("center")) ? true : undefined;

  const sceneOverrides: Array<{
    sceneNumber: number;
    avatarLayout?: AvatarLayout;
    pipCorner?: PipCorner;
    pipShape?: PipShape;
    captionsEnabled?: boolean;
  }> = [];

  const sceneRegex = /scene\s+(\d+)[^.!?\n]*/gi;
  let match: RegExpExecArray | null;
  while ((match = sceneRegex.exec(instruction)) !== null) {
    const clause = match[0].toLowerCase();
    const num = Number(match[1]);
    if (!Number.isFinite(num) || num < 1) continue;
    sceneOverrides.push({
      sceneNumber: num,
      avatarLayout: clause.includes("hero") || clause.includes("big") || clause.includes("full")
        ? "hero"
        : clause.includes("pip") || clause.includes("corner")
          ? "pip"
          : undefined,
      pipCorner: clause.includes("left") ? "bottom-left" : clause.includes("right") ? "bottom-right" : undefined,
      pipShape: clause.includes("rounded") ? "rounded" : clause.includes("circle") ? "circle" : undefined,
      captionsEnabled: clause.includes("no caption") || clause.includes("caption off") ? false : undefined,
    });
  }

  return {
    pipCorner,
    pipShape,
    pipScale,
    captionsEnabled,
    targetDurationSeconds,
    introHero,
    outroHero,
    allHero,
    allPip,
    sceneOverrides,
  };
}

export function isEditOnlyInstruction(message: string, hasExistingTimeline: boolean): boolean {
  if (!hasExistingTimeline) return false;
  const trimmed = message.trim();
  const wordCount = trimmed.split(/\s+/).length;
  const looksLikeCommand =
    /\b(make|change|switch|move|set|use|update|turn|scene\s+\d+|pip|hero|corner|circle|rounded|caption|shorter|longer|outro|intro)\b/i.test(
      trimmed,
    );
  return wordCount <= 36 && looksLikeCommand;
}

export function buildLocalStoryboard(input: {
  script: string;
  instruction?: string;
  existingTimeline?: Timeline | null;
  backgrounds?: BackgroundAssetInput[];
  avatar?: AvatarAssetInput;
  fps?: number;
}): StoryboardResult {
  const fps = input.fps ?? 30;
  const backgrounds =
    input.backgrounds && input.backgrounds.length > 0
      ? [...input.backgrounds].sort((a, b) => a.order - b.order)
      : DEFAULT_DEMO_BACKGROUNDS;
  const avatar: AvatarAssetInput = input.avatar ?? {
    type: "image",
    src: "/video-demo/avatar-presenter.svg",
    transparent: true,
    mode: "static-glow",
  };

  const combinedInstruction = `${input.instruction ?? ""} ${input.script ?? ""}`.trim();
  const hints = parseInstructionHints(combinedInstruction);

  // Follow-up edit on existing timeline without replacing the script
  if (
    input.existingTimeline &&
    input.existingTimeline.scenes.length > 0 &&
    input.instruction &&
    isEditOnlyInstruction(input.instruction, true)
  ) {
    const prev = input.existingTimeline;
    const updatedScenes: TimelineScene[] = prev.scenes.map((scene, index) => {
      const bg = backgrounds[index % backgrounds.length];
      let avatarLayout: AvatarLayout = scene.avatarLayout;
      if (hints.allHero) avatarLayout = "hero";
      else if (hints.allPip) avatarLayout = "pip";
      else if (index === 0 && hints.introHero !== undefined) avatarLayout = hints.introHero ? "hero" : "pip";
      else if (index === prev.scenes.length - 1 && hints.outroHero !== undefined) {
        avatarLayout = hints.outroHero ? "hero" : "pip";
      }

      let pipCorner: PipCorner = hints.pipCorner ?? scene.pipCorner;
      let pipShape: PipShape = hints.pipShape ?? scene.pipShape;
      const pipScale = hints.pipScale ?? scene.pipScale;
      let captionsEnabled = hints.captionsEnabled ?? scene.captionsEnabled;

      for (const override of hints.sceneOverrides) {
        if (override.sceneNumber === index + 1) {
          if (override.avatarLayout) avatarLayout = override.avatarLayout;
          if (override.pipCorner) pipCorner = override.pipCorner;
          if (override.pipShape) pipShape = override.pipShape;
          if (override.captionsEnabled !== undefined) captionsEnabled = override.captionsEnabled;
        }
      }

      return {
        ...scene,
        imageId: scene.imageId ?? bg?.id ?? null,
        imageSrc: scene.imageSrc ?? bg?.src ?? null,
        imageLabel: scene.imageLabel || bg?.label || `Scene ${index + 1}`,
        avatarLayout,
        pipCorner,
        pipShape,
        pipScale,
        captionsEnabled,
      };
    });

    if (hints.targetDurationSeconds && hints.targetDurationSeconds >= 6) {
      const targetFrames = secondsToFrames(hints.targetDurationSeconds, fps);
      const currentTotal = updatedScenes.reduce((sum, s) => sum + s.durationInFrames, 0) || 1;
      const ratio = targetFrames / currentTotal;
      for (const scene of updatedScenes) {
        scene.durationInFrames = Math.max(30, Math.round(scene.durationInFrames * ratio));
      }
    }

    const { scenes, durationInFrames } = recomputeSceneFrames(updatedScenes);
    const durationSeconds = durationInFrames / fps;
    const scriptText =
      input.script.trim() ||
      scenes.map((s) => s.narration || s.imageLabel).join(" ");
    const words = estimateWordTimings(scriptText, durationSeconds, fps);

    const timeline = normalizeTimeline({
      ...prev,
      fps,
      durationInFrames,
      audio: {
        ...prev.audio,
        durationInFrames,
      },
      avatar: {
        type: avatar.type,
        src: avatar.src ?? prev.avatar.src,
        transparent: avatar.transparent,
        mode: avatar.mode ?? prev.avatar.mode ?? "static-glow",
      },
      scenes,
      words,
      captionStyle: {
        ...prev.captionStyle,
        enabled: hints.captionsEnabled ?? prev.captionStyle.enabled,
      },
    });

    return {
      timeline,
      script: scriptText,
      assistantReply: `Updated the existing ${scenes.length}-scene storyboard based on your instructions (${Math.round(durationSeconds)}s total).`,
      provider: "local-fallback",
      fallbackUsed: true,
      note: "Applied follow-up layout edits with the deterministic local storyboarder.",
    };
  }

  // Fresh storyboard from script
  const effectiveScript =
    input.script.trim() ||
    "Welcome back to the channel. Today we are breaking down our local-first technical architecture step by step. First, we inspect the system topology and bottlenecks. Next, we benchmark throughput across worker nodes. Finally, we package a crisp 1080p explainer ready for Rumble.";

  const sections = splitScriptIntoSections(effectiveScript, Math.max(4, backgrounds.length));
  const rawSectionDurations = sections.map((sec) => Math.max(4, estimateSpeechDurationSeconds(sec)));
  const naturalTotalSeconds = rawSectionDurations.reduce((a, b) => a + b, 0);
  const scaleFactor =
    hints.targetDurationSeconds && hints.targetDurationSeconds >= 8
      ? hints.targetDurationSeconds / Math.max(1, naturalTotalSeconds)
      : 1;

  const draftScenes: TimelineScene[] = sections.map((narration, index) => {
    const bg = backgrounds[index % backgrounds.length];
    const isIntro = index === 0;
    const isOutro = sections.length >= 3 && index === sections.length - 1;

    let avatarLayout: AvatarLayout = isIntro || isOutro ? "hero" : "pip";
    if (hints.allHero) avatarLayout = "hero";
    if (hints.allPip) avatarLayout = "pip";
    if (isIntro && hints.introHero === false) avatarLayout = "pip";
    if (isOutro && hints.outroHero === false) avatarLayout = "pip";

    let pipCorner: PipCorner = hints.pipCorner ?? (index % 2 === 1 ? "bottom-right" : "bottom-left");
    if (hints.pipCorner) pipCorner = hints.pipCorner;
    let pipShape: PipShape = hints.pipShape ?? (index % 2 === 1 ? "circle" : "rounded");
    let captionsEnabled = hints.captionsEnabled ?? true;

    for (const override of hints.sceneOverrides) {
      if (override.sceneNumber === index + 1) {
        if (override.avatarLayout) avatarLayout = override.avatarLayout;
        if (override.pipCorner) pipCorner = override.pipCorner;
        if (override.pipShape) pipShape = override.pipShape;
        if (override.captionsEnabled !== undefined) captionsEnabled = override.captionsEnabled;
      }
    }

    const durationSec = Math.max(3, rawSectionDurations[index] * scaleFactor);
    return {
      id: `scene-${index + 1}`,
      startFrame: 0,
      durationInFrames: secondsToFrames(durationSec, fps),
      imageId: bg?.id ?? null,
      imageSrc: bg?.src ?? null,
      imageLabel: bg?.label || `Slide ${index + 1}`,
      narration,
      avatarLayout,
      pipCorner,
      pipShape,
      pipScale: hints.pipScale ?? 1,
      captionsEnabled,
      kenBurns: defaultKenBurnsForIndex(index),
    };
  });

  const { scenes, durationInFrames } = recomputeSceneFrames(draftScenes);
  const totalSeconds = durationInFrames / fps;
  const words = estimateWordTimings(effectiveScript, totalSeconds, fps);

  const timeline = normalizeTimeline({
    fps,
    width: 1920,
    height: 1080,
    durationInFrames,
    audio: {
      src: input.existingTimeline?.audio.src ?? null,
      durationInFrames,
      kind: input.existingTimeline?.audio.kind ?? "mock",
    },
    avatar: {
      type: avatar.type,
      src: avatar.src,
      transparent: avatar.transparent,
      mode: avatar.mode ?? "static-glow",
    },
    scenes,
    words,
    captionStyle: {
      enabled: hints.captionsEnabled ?? true,
      fontSize: 44,
      highlightColor: "#c6f25a",
      textColor: "#f4f9f0",
      backgroundColor: "rgba(9, 12, 9, 0.84)",
      maxWordsPerPhrase: 5,
      bottomOffsetPx: 76,
    },
  });

  return {
    timeline,
    script: effectiveScript,
    assistantReply: `Built a ${scenes.length}-scene 1080p storyboard (${Math.round(totalSeconds)}s at ${fps}fps). Intro and outro use the Hero avatar layout with PiP transitions in between.`,
    provider: "local-fallback",
    fallbackUsed: true,
    note: "No local LLM reachable at VIDEO_LLM_BASE_URL — used the deterministic local storyboarder.",
  };
}

async function isLlmEndpointReachable(baseUrl: string): Promise<boolean> {
  try {
    const clean = baseUrl.replace(/\/$/, "");
    const response = await fetch(`${clean}/models`, {
      method: "GET",
      signal: AbortSignal.timeout(1800),
    });
    return response.ok || response.status === 401;
  } catch {
    return false;
  }
}

export async function generateStoryboard(input: {
  script: string;
  instruction?: string;
  existingTimeline?: Timeline | null;
  backgrounds?: BackgroundAssetInput[];
  avatar?: AvatarAssetInput;
  fps?: number;
}): Promise<StoryboardResult> {
  const config = getConfig();
  const fps = input.fps ?? 30;
  const backgrounds =
    input.backgrounds && input.backgrounds.length > 0
      ? [...input.backgrounds].sort((a, b) => a.order - b.order)
      : DEFAULT_DEMO_BACKGROUNDS;
  const avatar: AvatarAssetInput = input.avatar ?? {
    type: "image",
    src: "/video-demo/avatar-presenter.svg",
    transparent: true,
    mode: "static-glow",
  };

  const baseUrl = config.videoLlmBaseUrl;
  const reachable = baseUrl ? await isLlmEndpointReachable(baseUrl) : false;

  if (reachable) {
    try {
      const provider = createOpenAICompatible({
        name: "video-llm",
        baseURL: baseUrl,
        apiKey: config.videoLlmApiKey || "ollama",
        supportsStructuredOutputs: true,
      });

      const bgSummary = backgrounds
        .map((bg, idx) => `[${idx}] id=${bg.id} label="${bg.label}"`)
        .join("\n");

      const currentSummary = input.existingTimeline
        ? JSON.stringify(
            input.existingTimeline.scenes.map((s, i) => ({
              scene: i + 1,
              narration: s.narration,
              durationSeconds: Math.round(s.durationInFrames / fps),
              avatarLayout: s.avatarLayout,
              pipCorner: s.pipCorner,
              pipShape: s.pipShape,
            })),
          )
        : "none";

      const { object } = await generateObject({
        model: provider(config.videoLlmModel),
        schema: DirectorPlanSchema,
        prompt: [
          "You are an AI Video Director for a 1080p 30fps technical explainer channel on Rumble.",
          "Split or update the script into 3 to 8 clear scenes, assign background images by index, and choose avatar layouts ('hero' for intro/outro or emphasis, 'pip' for technical walkthrough slides).",
          `Available background images:\n${bgSummary}`,
          `Existing storyboard scenes: ${currentSummary}`,
          `Current script:\n${input.script}`,
          `User chat instruction:\n${input.instruction || "Create a balanced technical explainer storyboard."}`,
        ].join("\n\n"),
      });

      const scenesDraft: TimelineScene[] = object.scenes.map((scene, idx) => {
        const bg = backgrounds[scene.imageIndex % backgrounds.length] ?? backgrounds[idx % backgrounds.length];
        return {
          id: `scene-${idx + 1}`,
          startFrame: 0,
          durationInFrames: secondsToFrames(scene.durationSeconds, fps),
          imageId: bg?.id ?? null,
          imageSrc: bg?.src ?? null,
          imageLabel: scene.imageLabel || bg?.label || `Scene ${idx + 1}`,
          narration: scene.narration,
          avatarLayout: scene.avatarLayout,
          pipCorner: scene.pipCorner,
          pipShape: scene.pipShape,
          pipScale: scene.pipScale,
          captionsEnabled: scene.captionsEnabled,
          kenBurns: defaultKenBurnsForIndex(idx),
        };
      });

      const { scenes, durationInFrames } = recomputeSceneFrames(scenesDraft);
      const fullScript = object.updatedScript.trim() || scenes.map((s) => s.narration).join(" ");
      const words = estimateWordTimings(fullScript, durationInFrames / fps, fps);

      const timeline = normalizeTimeline({
        fps,
        width: 1920,
        height: 1080,
        durationInFrames,
        audio: {
          src: input.existingTimeline?.audio.src ?? null,
          durationInFrames,
          kind: input.existingTimeline?.audio.kind ?? "mock",
        },
        avatar: {
          type: avatar.type,
          src: avatar.src,
          transparent: avatar.transparent,
          mode: avatar.mode ?? "static-glow",
        },
        scenes,
        words,
        captionStyle: {
          enabled: object.captionsEnabled,
          fontSize: 44,
          highlightColor: "#c6f25a",
          textColor: "#f4f9f0",
          backgroundColor: "rgba(9, 12, 9, 0.84)",
          maxWordsPerPhrase: 5,
          bottomOffsetPx: 76,
        },
      });

      return {
        timeline,
        script: fullScript,
        assistantReply: object.assistantReply,
        provider: "llm",
        fallbackUsed: false,
        note: `Storyboard generated by AI Director (${config.videoLlmModel} at ${baseUrl}).`,
      };
    } catch {
      // Fall back to deterministic local storyboarder
    }
  }

  return buildLocalStoryboard(input);
}
