import { z } from "zod";

export const KenBurnsSchema = z.object({
  zoomFrom: z.number().min(0.8).max(1.5).default(1),
  zoomTo: z.number().min(0.8).max(1.5).default(1.05),
  panX: z.number().min(-120).max(120).default(0),
  panY: z.number().min(-120).max(120).default(0),
});

export type KenBurns = z.infer<typeof KenBurnsSchema>;

export const PipCornerSchema = z.enum(["bottom-right", "bottom-left", "right", "left"]);
export type PipCorner = z.infer<typeof PipCornerSchema>;

export const PipShapeSchema = z.enum(["circle", "rounded"]);
export type PipShape = z.infer<typeof PipShapeSchema>;

export const AvatarLayoutSchema = z.enum(["hero", "pip"]);
export type AvatarLayout = z.infer<typeof AvatarLayoutSchema>;

export const TimelineSceneSchema = z.object({
  id: z.string().min(1),
  startFrame: z.number().int().min(0),
  durationInFrames: z.number().int().min(1),
  imageId: z.string().nullable().default(null),
  imageSrc: z.string().nullable().optional(),
  imageLabel: z.string().default(""),
  narration: z.string().optional(),
  avatarLayout: AvatarLayoutSchema.default("pip"),
  pipCorner: PipCornerSchema.default("bottom-right"),
  pipShape: PipShapeSchema.default("circle"),
  pipScale: z.number().min(0.4).max(2).default(1),
  captionsEnabled: z.boolean().default(true),
  kenBurns: KenBurnsSchema.default({
    zoomFrom: 1,
    zoomTo: 1.05,
    panX: -12,
    panY: -8,
  }),
});

export type TimelineScene = z.infer<typeof TimelineSceneSchema>;

export const WordTimingSchema = z
  .object({
    word: z.string().min(1),
    startFrame: z.number().int().min(0),
    endFrame: z.number().int().min(1),
  })
  .refine((item) => item.endFrame >= item.startFrame, {
    message: "endFrame must be greater than or equal to startFrame",
  });

export type WordTiming = z.infer<typeof WordTimingSchema>;

export const TimelineAudioSchema = z.object({
  src: z.string().nullable().default(null),
  durationInFrames: z.number().int().min(0).default(0),
  kind: z.enum(["kokoro", "mock", "silent"]).optional(),
});

export type TimelineAudio = z.infer<typeof TimelineAudioSchema>;

export const TimelineAvatarSchema = z.object({
  type: z.enum(["image", "video"]).default("image"),
  src: z.string().nullable().default(null),
  transparent: z.boolean().default(false),
  mode: z.enum(["musetalk", "chromakey", "static-glow"]).optional(),
});

export type TimelineAvatar = z.infer<typeof TimelineAvatarSchema>;

export const CaptionStyleSchema = z.object({
  enabled: z.boolean().default(true),
  fontSize: z.number().min(20).max(96).default(44),
  highlightColor: z.string().default("#c6f25a"),
  textColor: z.string().default("#f4f9f0"),
  backgroundColor: z.string().default("rgba(9, 12, 9, 0.84)"),
  maxWordsPerPhrase: z.number().int().min(2).max(10).default(5),
  bottomOffsetPx: z.number().int().min(20).max(320).default(76),
});

export type CaptionStyle = z.infer<typeof CaptionStyleSchema>;

export const TimelineSchema = z.object({
  fps: z.number().int().min(15).max(60).default(30),
  width: z.number().int().min(640).max(3840).default(1920),
  height: z.number().int().min(360).max(2160).default(1080),
  durationInFrames: z.number().int().min(1).default(900),
  audio: TimelineAudioSchema.default({
    src: null,
    durationInFrames: 900,
    kind: "mock",
  }),
  avatar: TimelineAvatarSchema.default({
    type: "image",
    src: "/video-demo/avatar-presenter.svg",
    transparent: false,
    mode: "static-glow",
  }),
  scenes: z.array(TimelineSceneSchema).min(1),
  words: z.array(WordTimingSchema).default([]),
  captionStyle: CaptionStyleSchema.default({
    enabled: true,
    fontSize: 44,
    highlightColor: "#c6f25a",
    textColor: "#f4f9f0",
    backgroundColor: "rgba(9, 12, 9, 0.84)",
    maxWordsPerPhrase: 5,
    bottomOffsetPx: 76,
  }),
});

export type Timeline = z.infer<typeof TimelineSchema>;

export type CaptionPhrase = {
  index: number;
  startFrame: number;
  endFrame: number;
  words: WordTiming[];
};

const KEN_BURNS_PRESETS: KenBurns[] = [
  { zoomFrom: 1.0, zoomTo: 1.055, panX: -18, panY: -10 },
  { zoomFrom: 1.05, zoomTo: 1.0, panX: 16, panY: -8 },
  { zoomFrom: 1.0, zoomTo: 1.05, panX: 14, panY: 10 },
  { zoomFrom: 1.045, zoomTo: 1.0, panX: -14, panY: 12 },
];

export function defaultKenBurnsForIndex(index: number): KenBurns {
  const preset = KEN_BURNS_PRESETS[Math.abs(index) % KEN_BURNS_PRESETS.length];
  return { ...preset };
}

export function secondsToFrames(seconds: number, fps = 30): number {
  return Math.max(1, Math.round(seconds * fps));
}

export function framesToSeconds(frames: number, fps = 30): number {
  if (fps <= 0) return 0;
  return Number((frames / fps).toFixed(2));
}

export function normalizePipCorner(corner: PipCorner): "bottom-left" | "bottom-right" {
  if (corner === "left" || corner === "bottom-left") return "bottom-left";
  return "bottom-right";
}

export function recomputeSceneFrames(scenes: TimelineScene[]): {
  scenes: TimelineScene[];
  durationInFrames: number;
} {
  let cursor = 0;
  const normalized = scenes.map((scene, idx) => {
    const durationInFrames = Math.max(15, Math.round(scene.durationInFrames || 90));
    const startFrame = cursor;
    cursor += durationInFrames;
    return {
      ...scene,
      id: scene.id || `scene-${idx + 1}`,
      startFrame,
      durationInFrames,
      kenBurns: scene.kenBurns ?? defaultKenBurnsForIndex(idx),
    };
  });
  return {
    scenes: normalized,
    durationInFrames: Math.max(30, cursor),
  };
}

export function normalizeTimeline(input: Timeline): Timeline {
  const parsed = TimelineSchema.parse(input);
  const { scenes, durationInFrames } = recomputeSceneFrames(parsed.scenes);
  const totalFrames = Math.max(durationInFrames, parsed.audio.durationInFrames || 0, 30);

  if (scenes.length > 0 && totalFrames > durationInFrames) {
    const last = scenes[scenes.length - 1];
    last.durationInFrames += totalFrames - durationInFrames;
  }

  return {
    ...parsed,
    durationInFrames: totalFrames,
    audio: {
      ...parsed.audio,
      durationInFrames: parsed.audio.durationInFrames > 0 ? parsed.audio.durationInFrames : totalFrames,
    },
    scenes,
  };
}

export function findSceneAtFrame(
  scenes: TimelineScene[],
  frame: number,
): {
  current: TimelineScene;
  currentIndex: number;
  previous: TimelineScene | null;
  localFrame: number;
} {
  if (scenes.length === 0) {
    const fallback: TimelineScene = {
      id: "scene-1",
      startFrame: 0,
      durationInFrames: 90,
      imageId: null,
      imageSrc: null,
      imageLabel: "Scene 1",
      avatarLayout: "hero",
      pipCorner: "bottom-right",
      pipShape: "circle",
      pipScale: 1,
      captionsEnabled: true,
      kenBurns: defaultKenBurnsForIndex(0),
    };
    return { current: fallback, currentIndex: 0, previous: null, localFrame: 0 };
  }

  const clamped = Math.max(0, frame);
  for (let i = 0; i < scenes.length; i += 1) {
    const scene = scenes[i];
    const end = scene.startFrame + scene.durationInFrames;
    if (clamped >= scene.startFrame && clamped < end) {
      return {
        current: scene,
        currentIndex: i,
        previous: i > 0 ? scenes[i - 1] : null,
        localFrame: clamped - scene.startFrame,
      };
    }
  }

  const lastIndex = scenes.length - 1;
  const last = scenes[lastIndex];
  return {
    current: last,
    currentIndex: lastIndex,
    previous: lastIndex > 0 ? scenes[lastIndex - 1] : null,
    localFrame: Math.max(0, Math.min(last.durationInFrames - 1, clamped - last.startFrame)),
  };
}

export function groupWordsIntoPhrases(
  words: WordTiming[],
  maxWordsPerPhrase = 5,
  maxGapFrames = 18,
): CaptionPhrase[] {
  if (words.length === 0) return [];
  const cap = Math.max(2, Math.min(10, Math.round(maxWordsPerPhrase)));
  const phrases: CaptionPhrase[] = [];
  let bucket: WordTiming[] = [];

  const flush = () => {
    if (bucket.length === 0) return;
    phrases.push({
      index: phrases.length,
      startFrame: bucket[0].startFrame,
      endFrame: bucket[bucket.length - 1].endFrame,
      words: bucket,
    });
    bucket = [];
  };

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    const prev = bucket[bucket.length - 1];
    if (prev && word.startFrame - prev.endFrame > maxGapFrames) {
      flush();
    }
    bucket.push(word);
    const endsSentence = /[.!?;:]$/.test(word.word.trim());
    if (bucket.length >= cap || (endsSentence && bucket.length >= 2)) {
      flush();
    }
  }
  flush();
  return phrases;
}

export function findActiveCaptionPhrase(
  phrases: CaptionPhrase[],
  frame: number,
): { phrase: CaptionPhrase; activeWordIndex: number } | null {
  for (const phrase of phrases) {
    if (frame >= phrase.startFrame && frame <= phrase.endFrame + 4) {
      let activeWordIndex = 0;
      for (let i = 0; i < phrase.words.length; i += 1) {
        const w = phrase.words[i];
        if (frame >= w.startFrame && frame <= w.endFrame) {
          activeWordIndex = i;
          break;
        }
        if (frame > w.endFrame) {
          activeWordIndex = i;
        }
      }
      return { phrase, activeWordIndex };
    }
  }
  return null;
}
