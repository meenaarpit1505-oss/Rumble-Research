import { z } from "zod";
import { STUDIO_PRESETS } from "@/lib/tv-news/brand";
import { WordTimingSchema, type WordTiming } from "@/lib/video/timeline";

export const SHOT_TYPES = [
  "ANCHOR_WIDE",
  "ANCHOR_MEDIUM",
  "ANCHOR_CLOSE",
  "OTS_BOX",
  "FULLSCREEN_BROLL",
  "QUOTE_CARD",
  "DATA_CARD",
  "SPLIT_SCREEN",
  "COLD_OPEN",
  "COMING_UP",
  "OUTRO",
] as const;

export type ShotType = (typeof SHOT_TYPES)[number];

export const ANCHOR_SHOTS = ["ANCHOR_WIDE", "ANCHOR_MEDIUM", "ANCHOR_CLOSE"] as const;
export type AnchorShotType = (typeof ANCHOR_SHOTS)[number];

export const TAGS = ["BREAKING", "COMING UP", "LIVE", "ANALYSIS", "EXCLUSIVE"] as const;
export type NewsTag = (typeof TAGS)[number];

export const CARD_SHOTS = new Set<ShotType>([
  "OTS_BOX",
  "FULLSCREEN_BROLL",
  "QUOTE_CARD",
  "DATA_CARD",
  "SPLIT_SCREEN",
  "COLD_OPEN",
  "COMING_UP",
  "OUTRO",
]);

export const MAX_SHOT_SECONDS = 8;
export const MIN_SHOT_SECONDS = 3;

export function isAnchorShot(type: ShotType): type is AnchorShotType {
  return (ANCHOR_SHOTS as readonly string[]).includes(type);
}

export function isCardShot(type: ShotType): boolean {
  return CARD_SHOTS.has(type);
}

export const VisualAssetSchema = z.object({
  id: z.string().min(1),
  src: z.string().min(1),
  provider: z.enum(["pexels", "pixabay", "wikimedia", "upload", "generated"]),
  license: z.string().min(1),
  licenseUrl: z.string().default(""),
  author: z.string().default(""),
  sourceUrl: z.string().default(""),
  attribution: z.string().default(""),
  requiresCredit: z.boolean().default(false),
  keywords: z.string().default(""),
});

export type VisualAsset = z.infer<typeof VisualAssetSchema>;

export const QuoteCardSchema = z.object({
  text: z.string().min(1),
  speaker: z.string().default("Source"),
  date: z.string().default(""),
  source: z.string().default(""),
});

export type QuoteCard = z.infer<typeof QuoteCardSchema>;

export const DataPointSchema = z.object({
  label: z.string().min(1),
  value: z.number(),
  raw: z.string().min(1),
});

export const DataCardSchema = z.object({
  kind: z.enum(["bar", "line", "bignum"]),
  label: z.string().default(""),
  unit: z.string().default(""),
  sourceUrl: z.string().default(""),
  points: z.array(DataPointSchema).min(1),
});

export type DataCard = z.infer<typeof DataCardSchema>;

export const KenBurnsMotionSchema = z.object({
  zoomFrom: z.number().min(1).max(1.4).default(1),
  zoomTo: z.number().min(1).max(1.45).default(1.08),
  panX: z.number().min(-1).max(1).default(0.2),
  panY: z.number().min(-1).max(1).default(0.08),
});

export const TvNewsShotSchema = z.object({
  id: z.string().min(1),
  type: z.enum(SHOT_TYPES),
  startFrame: z.number().int().min(0),
  durationInFrames: z.number().int().min(1),
  narration: z.string().default(""),
  headline: z.string().default(""),
  subhead: z.string().default(""),
  tag: z.enum(TAGS).nullable().default(null),
  scale: z.number().min(1).max(2).default(1),
  paragraphStart: z.boolean().default(false),
  deskInFront: z.boolean().default(false),
  nameStrap: z.boolean().default(false),
  locked: z.boolean().default(false),
  highlight: z.string().default(""),
  keywords: z.string().default(""),
  visual: VisualAssetSchema.nullable().default(null),
  quote: QuoteCardSchema.nullable().default(null),
  data: DataCardSchema.nullable().default(null),
  verified: z.boolean().default(true),
  supportUrl: z.string().default(""),
  supportSnippet: z.string().default(""),
  kenBurns: KenBurnsMotionSchema.default({
    zoomFrom: 1,
    zoomTo: 1.08,
    panX: 0.2,
    panY: 0.08,
  }),
});

export type TvNewsShot = z.infer<typeof TvNewsShotSchema>;

export const TvNewsTimelineSchema = z
  .object({
    format: z.literal("tv-news"),
    version: z.literal(1),
    fps: z.number().int().min(10).max(60).default(30),
    width: z.number().int().min(320).max(3840).default(1920),
    height: z.number().int().min(180).max(2160).default(1080),
    durationInFrames: z.number().int().min(1),
    preset: z.enum(STUDIO_PRESETS).default("heartland-prime"),
    anchorName: z.string().default("Arpit Meena"),
    manual: z.boolean().default(false),
    audio: z
      .object({
        src: z.string().nullable().default(null),
        durationInFrames: z.number().int().min(0).default(0),
        kind: z.enum(["kokoro", "edge-tts", "upload", "mock", "chatterbox", "openvoice", "elevenlabs"]).default("mock"),
      })
      .default({ src: null, durationInFrames: 0, kind: "mock" }),
    avatar: z
      .object({
        src: z.string().nullable().default(null),
        cutoutSrc: z.string().nullable().default(null),
        halfBodySrc: z.string().nullable().default(null),
        tier: z.enum(["A", "B"]).default("A"),
        transparent: z.boolean().default(false),
        lipsyncSrc: z.string().nullable().default(null),
        lipsyncProvider: z.enum(["none", "replicate", "sync", "gpu", "puppet"]).default("none"),
      })
      .default({
        src: null,
        cutoutSrc: null,
        halfBodySrc: null,
        tier: "A",
        transparent: false,
        lipsyncSrc: null,
        lipsyncProvider: "none",
      }),
    captionsEnabled: z.boolean().default(true),
    allowPaidLipsync: z.boolean().default(false),
    neutralTone: z.boolean().default(false),
    clockEpochMs: z.number().int().default(0),
    shots: z.array(TvNewsShotSchema).min(1),
    words: z.array(WordTimingSchema).default([]),
    loudness: z.array(z.number().min(0).max(1)).default([]),
    blinkFrames: z.array(z.number().int().min(0)).default([]),
    sources: z.array(z.object({ url: z.string().min(1), title: z.string().default("") })).default([]),
  })
  .superRefine((timeline, ctx) => {
    const maxFrames = Math.round(MAX_SHOT_SECONDS * timeline.fps);
    for (const shot of timeline.shots) {
      if (shot.durationInFrames > maxFrames) {
        ctx.addIssue({
          code: "custom",
          message: `${shot.id} is longer than ${MAX_SHOT_SECONDS}s`,
          path: ["shots"],
        });
      }
      if (isAnchorShot(shot.type) && !shot.deskInFront) {
        ctx.addIssue({
          code: "custom",
          message: `${shot.id} anchor must sit behind the desk`,
          path: ["shots"],
        });
      }
    }
  });

export type TvNewsTimeline = z.infer<typeof TvNewsTimelineSchema>;

export function parseTvNewsTimeline(input: unknown): TvNewsTimeline {
  return TvNewsTimelineSchema.parse(input);
}

export function safeParseTvNewsTimeline(input: unknown) {
  return TvNewsTimelineSchema.safeParse(input);
}

export type { WordTiming };
