import OpenAI from "openai";
import { zodResponseFormat } from "openai/helpers/zod";
import { z } from "zod";
import { getConfig } from "@/lib/env";
import {
  CPM_CATEGORIES,
  classifyKeyword,
  multiplierForTier,
  normalizeCategory,
  tierFromCategory,
  type CpmCategory,
  type CpmTier,
} from "@/lib/scoring/classifier";
import { computeOpportunityScore, type ScoreBreakdown } from "@/lib/scoring/opportunity";
import { localVariants, type VariantPair } from "@/lib/ai/variants";

const ClassificationSchema = z.object({
  category: z.enum(CPM_CATEGORIES),
  cpmTier: z.enum(["High", "Medium", "Low"]),
  reasoning: z.string(),
});

const CreativeSchema = z.object({
  titles: z.array(z.string()).length(5),
  thumbnailBrief: z.string(),
});

const VariantSchema = z.object({
  aTitle: z.string(),
  aBrief: z.string(),
  bTitle: z.string(),
  bBrief: z.string(),
});

export type ScoreInput = {
  keyword: string;
  categoryHint: string;
  velocity: number;
  saturation24h: number;
  avgViews: number;
  medianViews: number;
  avgOutlierRatio: number;
  maxOutlierRatio: number;
  smallChannelWins: number;
  sampleTitles: string[];
  patternNotes?: string;
};

export type ScoreResult = {
  category: CpmCategory;
  cpmTier: CpmTier;
  cpmMultiplier: number;
  opportunityScore: number;
  scoreBreakdown: ScoreBreakdown;
  reasoning: string;
  titles: string[];
  thumbnailBrief: string | null;
  variants: VariantPair | null;
};

function twoSentences(value: string): string {
  const parts = value
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[.!?])\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "";
  return parts.slice(0, 2).join(" ");
}

function client(): OpenAI {
  const config = getConfig();
  return new OpenAI({
    apiKey: config.openaiKey,
    timeout: 45_000,
    ...(config.openaiBaseUrl ? { baseURL: config.openaiBaseUrl } : {}),
  });
}

async function parseModel<T>(schema: z.ZodType<T>, name: string, messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[], temperature: number): Promise<T> {
  const openai = client();
  const model = getConfig().openaiModel;
  try {
    const completion = await openai.chat.completions.parse({
      model,
      temperature,
      messages,
      response_format: zodResponseFormat(schema, name),
    });
    const parsed = completion.choices[0]?.message?.parsed;
    if (!parsed) throw new Error("The model returned an empty structured response.");
    return schema.parse(parsed);
  } catch (error) {
    const completion = await openai.chat.completions.create({
      model,
      temperature,
      messages: [
        ...messages,
        {
          role: "system",
          content: "Return one JSON object only. Do not wrap it in markdown.",
        },
      ],
      response_format: { type: "json_object" },
    });
    const raw = completion.choices[0]?.message?.content ?? "";
    const parsed = schema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      const reason = error instanceof Error ? error.message : "structured output failed";
      throw new Error(reason);
    }
    return parsed.data;
  }
}

function metricBlock(input: ScoreInput): string {
  const samples = input.sampleTitles.slice(0, 8).map((title) => `- ${title}`).join("\n");
  return [
    `Keyword: ${input.keyword}`,
    `Feed category hint: ${input.categoryHint || "unknown"}`,
    `Trend velocity (0-100): ${Math.round(input.velocity)}`,
    `Rumble results considered: ${input.sampleTitles.length}`,
    `Average views: ${Math.round(input.avgViews)}`,
    `Median views: ${Math.round(input.medianViews)}`,
    `Average breakout outlier ratio: ${input.avgOutlierRatio.toFixed(2)}`,
    `Max breakout outlier ratio: ${input.maxOutlierRatio.toFixed(2)}`,
    `Uploads in the last 24 hours among the top results: ${input.saturation24h}`,
    `Small-channel wins (under 25k audience and at least 3x outlier): ${input.smallChannelWins}`,
    samples ? `Competing titles:\n${samples}` : "Competing titles: none returned.",
  ].join("\n");
}

async function classifyWithModel(input: ScoreInput): Promise<{ category: CpmCategory; modelTier: CpmTier; reasoning: string }> {
  const parsed = await parseModel(
    ClassificationSchema,
    "niche_classification",
    [
      {
        role: "system",
        content: [
          "You classify video topics for a solo Rumble publisher.",
          "Choose the category that best matches advertiser demand.",
          "Use Finance, News, Politics, or Tech for topics that pay like those verticals.",
          "Use Gaming or Memes for entertainment and low-CPM topics.",
          "Use Crypto, Sports, Health, Lifestyle, or Other otherwise.",
          "The cpmTier should follow that category: High for Finance/News/Politics/Tech, Low for Gaming/Memes, Medium otherwise.",
          "Reason in 2 to 4 sentences about whether the topic is worth filming this week. Be specific. Do not invent view counts.",
        ].join(" "),
      },
      { role: "user", content: metricBlock(input) },
    ],
    0.2,
  );
  return {
    category: normalizeCategory(parsed.category),
    modelTier: parsed.cpmTier,
    reasoning: parsed.reasoning.trim(),
  };
}

async function writeCreative(input: ScoreInput, category: string): Promise<{ titles: string[]; thumbnailBrief: string }> {
  const parsed = await parseModel(
    CreativeSchema,
    "rumble_creative",
    [
      {
        role: "system",
        content: [
          "Write packaging for a solo commentator on Rumble.",
          "Return exactly 5 titles. Each title is under 90 characters, specific, and accurate to the keyword.",
          "No all-caps spam, no emoji, no false claims, no fake death or arrest claims.",
          "The thumbnail brief is exactly two sentences.",
          "Sentence one describes the frame: subject, crop, and one prop or chart.",
          "Sentence two gives a 3 to 5 word text overlay and the emotion on the face or in the graphic.",
        ].join(" "),
      },
      {
        role: "user",
        content: `${metricBlock(input)}\nCategory: ${category}`,
      },
    ],
    0.7,
  );
  const titles = parsed.titles.map((title) => title.replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 5);
  return { titles, thumbnailBrief: twoSentences(parsed.thumbnailBrief) };
}

async function writeVariants(input: ScoreInput, category: string, patternNotes: string): Promise<VariantPair> {
  const parsed = await parseModel(
    VariantSchema,
    "title_variants",
    [
      {
        role: "system",
        content: [
          "Write two different Rumble packages for the same topic.",
          "Each title is under 90 characters, specific, and accurate.",
          "No all-caps spam, no emoji, no false claims.",
          "Each brief is exactly two sentences and should follow the homepage visual pattern when one is provided.",
          "Variant A and Variant B must not share the same overlay text.",
        ].join(" "),
      },
      { role: "user", content: `${metricBlock(input)}\nCategory: ${category}\nVisual pattern: ${patternNotes}` },
    ],
    0.7,
  );
  return {
    a: { title: parsed.aTitle.replace(/\s+/g, " ").trim().slice(0, 90), thumbnailBrief: twoSentences(parsed.aBrief) },
    b: { title: parsed.bTitle.replace(/\s+/g, " ").trim().slice(0, 90), thumbnailBrief: twoSentences(parsed.bBrief) },
  };
}

export async function scoreNiche(input: ScoreInput): Promise<ScoreResult> {
  const config = getConfig();
  const fallback = classifyKeyword(input.keyword, input.categoryHint);
  let category = fallback.category;
  let modelTier: CpmTier | null = null;
  let reasoning = fallback.reasoning;
  let source: "model" | "keywords" = "keywords";

  if (config.openaiKey) {
    try {
      const model = await classifyWithModel(input);
      category = model.category;
      modelTier = model.modelTier;
      reasoning = model.reasoning;
      source = "model";
    } catch (error) {
      const message = error instanceof Error ? error.message : "model request failed";
      reasoning = `${fallback.reasoning} The model call failed (${message}), so the keyword classifier was used.`;
    }
  }

  const appliedTier = tierFromCategory(category);
  const cpmMultiplier = multiplierForTier(appliedTier);
  const scored = computeOpportunityScore({
    velocity: input.velocity,
    avgOutlier: input.avgOutlierRatio,
    maxOutlier: input.maxOutlierRatio,
    saturation24h: input.saturation24h,
    cpmMultiplier,
    smallChannelWins: input.smallChannelWins,
    modelTier,
    appliedTier,
  });

  let titles: string[] = [];
  let thumbnailBrief: string | null = null;
  let variants: VariantPair | null = null;
  const patternNotes = input.patternNotes?.trim() || "Tight crop, high contrast, three to five words of overlay.";
  if (scored.score >= config.variantScoreThreshold) {
    if (config.openaiKey) {
      try {
        variants = await writeVariants(input, category, patternNotes);
      } catch (error) {
        const message = error instanceof Error ? error.message : "model request failed";
        variants = localVariants(input.keyword, patternNotes);
        reasoning = `${reasoning} Variant generation failed (${message}), so local A/B packaging was used.`;
      }
    } else {
      variants = localVariants(input.keyword, patternNotes);
      reasoning = `${reasoning} Variant A and Variant B were written locally because OPENAI_API_KEY is not set.`;
    }
    titles = [variants.a.title, variants.b.title];
    thumbnailBrief = variants.a.thumbnailBrief;
  } else if (scored.score > config.titleScoreThreshold) {
    if (config.openaiKey) {
      try {
        const creative = await writeCreative(input, category);
        titles = creative.titles;
        thumbnailBrief = creative.thumbnailBrief || null;
      } catch (error) {
        const message = error instanceof Error ? error.message : "model request failed";
        reasoning = `${reasoning} Title generation failed (${message}).`;
      }
    } else {
      reasoning = `${reasoning} Title generation was skipped because OPENAI_API_KEY is not set.`;
    }
  }

  if (source === "keywords") {
    reasoning = `${reasoning} Velocity ${Math.round(input.velocity)}, 24h saturation ${input.saturation24h}, peak outlier ${input.maxOutlierRatio.toFixed(2)}x.`;
  }

  return {
    category,
    cpmTier: appliedTier,
    cpmMultiplier,
    opportunityScore: scored.score,
    scoreBreakdown: scored.breakdown,
    reasoning: reasoning.trim(),
    titles,
    thumbnailBrief,
    variants,
  };
}
