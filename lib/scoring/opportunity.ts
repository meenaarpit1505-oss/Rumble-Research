import { clamp } from "@/lib/utils";

export const SCORE_WEIGHTS = {
  velocity: 0.34,
  outlier: 0.33,
  cpm: 0.18,
  saturation: 0.15,
} as const;

export type ScoreBreakdown = {
  velocity: number;
  outlier: number;
  cpm: number;
  saturation: number;
  weights: typeof SCORE_WEIGHTS;
  cpmMultiplier: number;
  modelTier: string | null;
  appliedTier: string;
  smallChannelWins: number;
  raw: number;
  nudge: number;
  final: number;
};

export function logOutlier(ratio: number): number {
  if (!Number.isFinite(ratio) || ratio <= 0) return 0;
  const score = Math.log10(ratio + 0.2) * 48 + 28;
  return clamp(score, 0, 100);
}

export function cpmComponent(multiplier: number): number {
  if (multiplier >= 1.5) return 100;
  if (multiplier >= 1) return 66;
  return 36;
}

export function saturationComponent(saturation24h: number): number {
  return clamp(100 - Math.max(0, saturation24h) * 14, 0, 100);
}

export function computeOpportunityScore(input: {
  velocity: number;
  avgOutlier: number;
  maxOutlier: number;
  saturation24h: number;
  cpmMultiplier: number;
  smallChannelWins: number;
  modelTier?: string | null;
  appliedTier: string;
}): { score: number; breakdown: ScoreBreakdown } {
  const velocity = clamp(input.velocity, 0, 100);
  const outlierSignal =
    logOutlier(input.maxOutlier) * 0.65 + logOutlier(input.avgOutlier) * 0.35;
  const outlier = clamp(outlierSignal + Math.min(12, Math.max(0, input.smallChannelWins) * 4), 0, 100);
  const cpm = cpmComponent(input.cpmMultiplier);
  const saturation = saturationComponent(input.saturation24h);
  const raw =
    velocity * SCORE_WEIGHTS.velocity +
    outlier * SCORE_WEIGHTS.outlier +
    cpm * SCORE_WEIGHTS.cpm +
    saturation * SCORE_WEIGHTS.saturation;
  const nudge = 0.82 + 0.18 * (input.cpmMultiplier / 1.5);
  const final = Math.round(clamp(raw * nudge, 1, 100));
  return {
    score: final,
    breakdown: {
      velocity: round1(velocity),
      outlier: round1(outlier),
      cpm: round1(cpm),
      saturation: round1(saturation),
      weights: SCORE_WEIGHTS,
      cpmMultiplier: input.cpmMultiplier,
      modelTier: input.modelTier ?? null,
      appliedTier: input.appliedTier,
      smallChannelWins: input.smallChannelWins,
      raw: round1(raw),
      nudge: round1(nudge),
      final,
    },
  };
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}
