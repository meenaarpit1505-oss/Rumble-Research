import OpenAI from "openai";
import { z } from "zod";
import { getConfig } from "@/lib/env";
import { mineRelatedKeywords } from "@/lib/keywords/explorer";
import { classifyKeyword } from "@/lib/scoring/classifier";
import { isRumbleVideoUrl } from "@/lib/scrapers/channel-parse";
import { normalizeKeyword, primaryKeyword } from "@/lib/scrapers/keywords";
import { clamp, titleCase, unique } from "@/lib/utils";

export type GeneratorInputType = "keyword" | "topic" | "draft_title" | "url";

export type GeneratedTitleOption = {
  title: string;
  ctrScore: number;
  charCount: number;
  angle: string;
  reason: string;
};

export type ScoredTag = {
  tag: string;
  score: number;
  frequency: number;
  avgViews: number;
  reason: string;
};

export type GeneratedSeoPackage = {
  input: string;
  inputType: GeneratorInputType;
  resolvedKeyword: string;
  category: string;
  cpmTier: string;
  provider: "local" | "openai";
  titles: GeneratedTitleOption[];
  description: string;
  tags: ScoredTag[];
  contextTitles: string[];
};

export type CompetingVideoContext = {
  title: string;
  views: number;
  outlierRatio?: number | null;
  channelName?: string | null;
};

const HOOK_POWER_WORDS = /\b(overnight|warning|shift|quietly|numbers|actually|nobody|inside|exposed|breakdown|next|truth|record|urgent|crisis|trap|winner|reversal)\b/i;

export function detectGeneratorInputType(raw: string): GeneratorInputType {
  const trimmed = raw.trim();
  if (isRumbleVideoUrl(trimmed) || /^https?:\/\//i.test(trimmed)) return "url";
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length >= 6 || /[:?!|-]/.test(trimmed)) return "draft_title";
  if (words.length >= 4) return "topic";
  return "keyword";
}

export function resolveKeywordFromInput(raw: string, videoTitle?: string): string {
  const source = videoTitle?.trim() || raw.trim();
  const extracted = primaryKeyword(source);
  if (extracted) return extracted;
  const normalized = normalizeKeyword(source);
  return normalized.split(" ").slice(0, 4).join(" ") || "market shift";
}

export function scoreTitleCtr(
  title: string,
  keyword: string,
  competitorPhrases: string[] = [],
): { ctrScore: number; charCount: number; reason: string } {
  const clean = title.replace(/\s+/g, " ").trim();
  const charCount = clean.length;
  const lower = clean.toLowerCase();
  const normKeyword = normalizeKeyword(keyword);
  const keyWords = normKeyword.split(" ").filter((word) => word.length > 2);

  let score = 54;
  const notes: string[] = [];

  if (charCount >= 46 && charCount <= 76) {
    score += 16;
    notes.push("Ideal 46–76 char length");
  } else if (charCount >= 35 && charCount <= 88) {
    score += 9;
    notes.push("Good scan length");
  } else if (charCount > 95) {
    score -= 12;
    notes.push("Longer than 95 chars (truncates on mobile)");
  } else {
    score -= 6;
    notes.push("Short headline");
  }

  const matchedKeyWords = keyWords.filter((word) => lower.includes(word));
  if (keyWords.length > 0 && matchedKeyWords.length === keyWords.length) {
    score += 12;
    if (lower.indexOf(matchedKeyWords[0]) <= 24) {
      score += 5;
      notes.push("Front-loaded keyword");
    } else {
      notes.push("Exact keyword match");
    }
  } else if (matchedKeyWords.length > 0) {
    score += 6;
  }

  if (HOOK_POWER_WORDS.test(clean)) {
    score += 8;
    notes.push("Curiosity/tension hook");
  }
  if (/\d/.test(clean) || /\$|%/.test(clean)) {
    score += 6;
    notes.push("Specific number/metric");
  }
  if (/[:—\-?]/.test(clean)) {
    score += 4;
  }

  const phraseHit = competitorPhrases.find(
    (phrase) => phrase.length >= 4 && lower.includes(phrase.toLowerCase()),
  );
  if (phraseHit) {
    score += 6;
    notes.push(`Matches "${phraseHit}" demand`);
  }

  const upperLetters = clean.replace(/[^A-Z]/g, "").length;
  const totalLetters = Math.max(1, clean.replace(/[^A-Za-z]/g, "").length);
  if (upperLetters / totalLetters > 0.45) {
    score -= 14;
    notes.push("Too much all-caps");
  }

  return {
    ctrScore: Math.round(clamp(score, 35, 98)),
    charCount,
    reason: notes.slice(0, 3).join(" · ") || "Clear commentary framing",
  };
}

export function generateTagsWithScores(
  keyword: string,
  videos: CompetingVideoContext[],
  category: string,
): ScoredTag[] {
  const normKeyword = normalizeKeyword(keyword);
  const baselineViews =
    videos.length > 0
      ? Math.max(1, videos.reduce((sum, item) => sum + item.views, 0) / videos.length)
      : 2500;

  const mined = mineRelatedKeywords(normKeyword, videos, 24);
  const tagMap = new Map<string, ScoredTag>();

  const countPhraseInVideos = (phrase: string) => {
    const p = normalizeKeyword(phrase);
    if (!p) return { count: 0, avgViews: 0 };
    const matched = videos.filter((video) => ` ${normalizeKeyword(video.title)} `.includes(` ${p} `));
    const avg = matched.length
      ? Math.round(matched.reduce((sum, v) => sum + v.views, 0) / matched.length)
      : Math.round(baselineViews);
    return { count: matched.length, avgViews: avg };
  };

  const addTag = (rawTag: string, baseBonus = 0, fallbackReason = "Search & topic match") => {
    const clean = normalizeKeyword(rawTag);
    if (!clean || clean.length < 3 || clean.length > 36) return;
    if (tagMap.has(clean)) return;

    const stats = countPhraseInVideos(clean);
    const freqPart = Math.min(45, stats.count * 12);
    const ratio = stats.avgViews / Math.max(1, baselineViews);
    const perfPart = stats.count > 0 ? clamp(Math.log2(ratio + 0.5) * 18 + 20, 10, 42) : 22;
    const score = Math.round(clamp(freqPart + perfPart + baseBonus, 38, 98));
    const reason =
      stats.count > 0
        ? `Appears in ${stats.count} top result${stats.count === 1 ? "" : "s"} · avg ${stats.avgViews.toLocaleString("en-US")} views`
        : fallbackReason;

    tagMap.set(clean, {
      tag: clean,
      score,
      frequency: stats.count,
      avgViews: stats.avgViews,
      reason,
    });
  };

  addTag(normKeyword, 26, "Primary target keyword");

  const tokens = normKeyword.split(" ").filter((word) => word.length >= 3);
  for (const token of tokens) {
    addTag(token, 14, "Core keyword term");
  }
  if (tokens.length >= 2) {
    addTag(tokens.slice(0, 2).join(" "), 18, "Core two-word phrase");
  }

  for (const item of mined) {
    addTag(item.keyword, 8, "Mined from competing Rumble titles");
  }

  const categoryPacks: Record<string, string[]> = {
    Finance: [
      "economy",
      "markets",
      "investing",
      "interest rates",
      "inflation",
      "wall street",
      "personal finance",
      "economic news",
      "financial analysis",
      "money",
    ],
    Politics: [
      "breaking news",
      "us politics",
      "political commentary",
      "washington",
      "policy analysis",
      "current events",
      "election update",
      "independent media",
    ],
    News: [
      "breaking news",
      "news analysis",
      "current events",
      "daily update",
      "independent journalism",
      "media analysis",
      "world news",
      "commentary",
    ],
    Tech: [
      "technology",
      "tech news",
      "artificial intelligence",
      "silicon valley",
      "innovation",
      "tech analysis",
      "future tech",
      "industry update",
    ],
    Crypto: [
      "cryptocurrency",
      "bitcoin news",
      "crypto market",
      "digital assets",
      "blockchain",
      "macro economics",
      "sound money",
      "market update",
    ],
    Other: [
      "rumble",
      "commentary",
      "news analysis",
      "deep dive",
      "explained",
      "current events",
      "independent commentary",
      "daily briefing",
    ],
  };

  const verticalTags = [
    ...(categoryPacks[category] ?? categoryPacks.Other),
    `${normKeyword} analysis`,
    `${normKeyword} explained`,
    `${normKeyword} update`,
    `${normKeyword} news`,
    `what ${normKeyword} means`,
    category.toLowerCase(),
    "rumble commentary",
    "independent analysis",
    "news breakdown",
  ];

  for (const extra of verticalTags) {
    if (tagMap.size >= 24) break;
    addTag(extra, 4, `${category} vertical discovery tag`);
  }

  const fallbackPool = [
    "rumble",
    "commentary",
    "trending",
    "analysis",
    "explained",
    "breaking",
    "update",
    "deep dive",
    "spotlight",
    "report",
  ];
  for (const item of fallbackPool) {
    if (tagMap.size >= 18) break;
    addTag(`${normKeyword} ${item}`, 2, "Long-tail search modifier");
  }

  return [...tagMap.values()]
    .sort((a, b) => b.score - a.score || b.frequency - a.frequency || b.avgViews - a.avgViews)
    .slice(0, 22);
}

export function buildLocalDescription(input: {
  keyword: string;
  category: string;
  topTitle: string;
  relatedPhrases: string[];
  tags: ScoredTag[];
}): string {
  const topic = titleCase(input.keyword);
  const relatedLine =
    input.relatedPhrases.length > 0
      ? `We also connect the dots on ${input.relatedPhrases.slice(0, 4).join(", ")} and what the mainstream recap leaves out.`
      : `We break down the primary data, the incentives behind the move, and what to watch over the next 48 hours.`;

  const hashtags = input.tags
    .slice(0, 6)
    .map((item) => `#${item.tag.replace(/[^a-z0-9]/gi, "")}`)
    .filter((tag) => tag.length > 2)
    .join(" ");

  return [
    `${ input.topTitle } — here is the full ${topic} breakdown, the numbers that actually moved, and what happens next.`,
    relatedLine,
    [
      `In this video, we cover:`,
      `- Why ${topic} is accelerating right now and who benefits most`,
      `- The key numbers and signals most commentators skipped over`,
      `- What would confirm or invalidate this trend in the coming week`,
    ].join("\n"),
    [
      `Timestamps:`,
      `00:00 — Opening Hook & Headline Context`,
      `01:15 — What Actually Changed (${topic})`,
      `03:30 — The Numbers, Outliers & Incentives`,
      `06:10 — What to Watch Over the Next 48 Hours`,
      `08:45 — Final Take & Question for the Comments`,
    ].join("\n"),
    `If this breakdown helped you see past the headline, hit the Rumble button, follow the channel, and drop your read in the comments below: Where do you see ${topic} heading next?`,
    hashtags,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function buildLocalSeoPackage(input: {
  rawInput: string;
  inputType?: GeneratorInputType;
  resolvedKeyword?: string;
  draftTitle?: string;
  categoryHint?: string;
  videos?: CompetingVideoContext[];
}): GeneratedSeoPackage {
  const inputType = input.inputType ?? detectGeneratorInputType(input.rawInput);
  const resolvedKeyword = input.resolvedKeyword || resolveKeywordFromInput(input.rawInput, input.draftTitle);
  const classification = classifyKeyword(resolvedKeyword, input.categoryHint);
  const videos = input.videos ?? [];
  const mined = mineRelatedKeywords(resolvedKeyword, videos, 10);
  const phrases = mined.map((item) => item.keyword);

  const topic = titleCase(resolvedKeyword);
  const subAngle1 = phrases[0] ? titleCase(phrases[0]) : "The Real Numbers";
  const subAngle2 = phrases[1] ? titleCase(phrases[1]) : "What Comes Next";

  const templates: Array<{ angle: string; text: string }> = [
    {
      angle: "Investigative",
      text: `${topic}: What the Headlines Leave Out About ${subAngle1}`,
    },
    {
      angle: "Overnight Shift",
      text: `The ${topic} Shift That Landed Overnight (Full Breakdown)`,
    },
    {
      angle: "Data & Numbers",
      text: `${topic} by the Numbers: Why ${subAngle1} Changes the Math`,
    },
    {
      angle: "Contrarian Read",
      text: `Everyone Is Misreading ${topic} — Here Is What Actually Moved`,
    },
    {
      angle: "Stakes & Winners",
      text: `Who Actually Wins From ${topic}? Follow the Incentives`,
    },
    {
      angle: "Warning / Risk",
      text: `The Quiet ${topic} Warning Nobody on Cable Is Pricing In`,
    },
    {
      angle: "Direct Question",
      text: `Is ${topic} a Turning Point or a Trap? The ${subAngle2} Test`,
    },
    {
      angle: "Timeline / Next 48h",
      text: `${topic} Just Entered Phase Two: What to Watch Next`,
    },
    {
      angle: "Plain-English Explainer",
      text: `${topic} Explained in 8 Minutes: Facts, Stakes, and ${subAngle2}`,
    },
    {
      angle: input.draftTitle ? "Polished Draft" : "Insider Breakdown",
      text: input.draftTitle
        ? `${input.draftTitle.replace(/\s+/g, " ").trim().slice(0, 58)}: The ${subAngle1} Angle`
        : `Inside the ${topic} Playbook: Why This Week Matters`,
    },
  ];

  const titles: GeneratedTitleOption[] = templates.map((item) => {
    const cleanTitle = item.text.replace(/\s+/g, " ").trim().slice(0, 90);
    const scored = scoreTitleCtr(cleanTitle, resolvedKeyword, phrases);
    return {
      title: cleanTitle,
      ctrScore: scored.ctrScore,
      charCount: scored.charCount,
      angle: item.angle,
      reason: scored.reason,
    };
  });

  titles.sort((a, b) => b.ctrScore - a.ctrScore);

  const tags = generateTagsWithScores(resolvedKeyword, videos, classification.category);
  const description = buildLocalDescription({
    keyword: resolvedKeyword,
    category: classification.category,
    topTitle: titles[0]?.title ?? topic,
    relatedPhrases: phrases,
    tags,
  });

  return {
    input: input.rawInput.trim(),
    inputType,
    resolvedKeyword,
    category: classification.category,
    cpmTier: classification.cpmTier,
    provider: "local",
    titles,
    description,
    tags,
    contextTitles: unique(videos.map((v) => v.title)).slice(0, 12),
  };
}

const OpenAiSeoSchema = z.object({
  titles: z
    .array(
      z.object({
        title: z.string(),
        angle: z.string(),
      }),
    )
    .min(10)
    .max(12),
  description: z.string(),
  extraTags: z.array(z.string()).optional(),
});

export async function generateSeoPackage(input: {
  rawInput: string;
  inputType?: GeneratorInputType;
  resolvedKeyword?: string;
  draftTitle?: string;
  categoryHint?: string;
  videos?: CompetingVideoContext[];
}): Promise<GeneratedSeoPackage> {
  const local = buildLocalSeoPackage(input);
  const config = getConfig();
  if (!config.openaiKey) return local;

  try {
    const openai = new OpenAI({
      apiKey: config.openaiKey,
      timeout: 35_000,
      ...(config.openaiBaseUrl ? { baseURL: config.openaiBaseUrl } : {}),
    });

    const competingList =
      local.contextTitles.length > 0
        ? local.contextTitles.map((t, i) => `${i + 1}. ${t}`).join("\n")
        : "None scraped yet.";

    const completion = await openai.chat.completions.create({
      model: config.openaiModel,
      temperature: 0.7,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: [
            "You are a Rumble video SEO & packaging strategist.",
            "Return a JSON object with:",
            "- `titles`: array of 10 distinct, high-CTR Rumble titles (each 46-78 chars, no all-caps spam, no emoji, specific and compelling) with an `angle` label.",
            "- `description`: a complete SEO video description including a strong 2-sentence hook, bullet summary, a `Timestamps:` block starting at `00:00`, a call to action, and 5 hashtags.",
            "- `extraTags`: array of 10 high-intent search tags.",
          ].join(" "),
        },
        {
          role: "user",
          content: [
            `Input: ${input.rawInput}`,
            `Target keyword: ${local.resolvedKeyword}`,
            `Category: ${local.category} (${local.cpmTier} CPM)`,
            `Current top Rumble titles for context:\n${competingList}`,
          ].join("\n\n"),
        },
      ],
    });

    const raw = completion.choices[0]?.message?.content ?? "";
    const parsed = OpenAiSeoSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return local;

    const phrases = mineRelatedKeywords(local.resolvedKeyword, input.videos ?? [], 10).map((item) => item.keyword);
    const aiTitles: GeneratedTitleOption[] = parsed.data.titles.slice(0, 10).map((item) => {
      const cleanTitle = item.title.replace(/\s+/g, " ").trim().slice(0, 90);
      const scored = scoreTitleCtr(cleanTitle, local.resolvedKeyword, phrases);
      return {
        title: cleanTitle,
        ctrScore: scored.ctrScore,
        charCount: scored.charCount,
        angle: item.angle || "Commentary",
        reason: scored.reason,
      };
    });
    aiTitles.sort((a, b) => b.ctrScore - a.ctrScore);

    return {
      ...local,
      provider: "openai",
      titles: aiTitles,
      description: parsed.data.description.trim() || local.description,
    };
  } catch {
    return local;
  }
}
