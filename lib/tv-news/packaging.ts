import { patternsFromTitles } from "@/lib/tv-news/grounding";
import { thumbnailWords, wordsOf } from "@/lib/tv-news/director";
import type { TvNewsTimeline } from "@/lib/tv-news/schema";

export type ScoreExplanation = { score: number; reasons: string[] };

export function contrastRatio(hexA: string, hexB: string): number {
  const lum = (hex: string) => {
    const raw = hex.replace("#", "");
    const channels = [0, 2, 4].map((index) => {
      const value = Number.parseInt(raw.slice(index, index + 2), 16) / 255;
      return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  };
  const lighter = Math.max(lum(hexA), lum(hexB));
  const darker = Math.min(lum(hexA), lum(hexB));
  return (lighter + 0.05) / (darker + 0.05);
}

export function previewFontPx(fontSizeAt1280: number): number {
  return Math.round(fontSizeAt1280 * (160 / 1280));
}

export function scoreThumbnail(input: {
  headline: string;
  hasFace: boolean;
  contrast: number;
  fontSizeAt1280: number;
  tag?: string;
  patternHit?: boolean;
}): ScoreExplanation {
  const reasons: string[] = [];
  let score = 0;
  const words = wordsOf(input.headline);
  if (words.length >= 2 && words.length <= 4) {
    score += 25;
    reasons.push(`${words.length} words. Two to four words stay readable on a small thumbnail.`);
  } else if (words.length === 1) {
    score += 12;
    reasons.push("One word is bold but thin on meaning.");
  } else {
    score += 6;
    reasons.push(`${words.length} words is crowded at thumbnail size.`);
  }
  if (input.contrast >= 4.5) {
    score += 25;
    reasons.push(`Contrast ${input.contrast.toFixed(1)}:1 clears WCAG AA.`);
  } else if (input.contrast >= 3) {
    score += 12;
    reasons.push(`Contrast ${input.contrast.toFixed(1)}:1 is only large-text AA.`);
  } else {
    reasons.push(`Contrast ${input.contrast.toFixed(1)}:1 is hard to read.`);
  }
  const preview = previewFontPx(input.fontSizeAt1280);
  if (preview >= 14) {
    score += 20;
    reasons.push(`At 160px wide the type is about ${preview}px.`);
  } else if (preview >= 10) {
    score += 10;
    reasons.push(`At 160px wide the type is about ${preview}px, which is tight.`);
  } else {
    score += 4;
    reasons.push(`At 160px wide the type is about ${preview}px and will blur.`);
  }
  if (input.hasFace) {
    score += 15;
    reasons.push("The anchor face is in the frame.");
  } else {
    reasons.push("No face in this variant.");
  }
  if (input.tag === "BREAKING" || input.tag === "EXCLUSIVE") {
    score += 10;
    reasons.push(`${input.tag} adds a curiosity tag.`);
  }
  if (input.patternHit) {
    score += 5;
    reasons.push("Headline shares a word with a competitor outlier pattern.");
  }
  return { score: Math.max(0, Math.min(100, score)), reasons };
}

export function scoreTitle(input: { title: string; patterns: string[] }): ScoreExplanation {
  const reasons: string[] = [];
  let score = 0;
  const length = input.title.trim().length;
  if (length >= 40 && length <= 70) {
    score += 40;
    reasons.push(`${length} characters sits in the 40 to 70 range.`);
  } else if (length >= 30 && length <= 85) {
    score += 18;
    reasons.push(`${length} characters is just outside 40 to 70.`);
  } else {
    score += 6;
    reasons.push(`${length} characters is outside the working range.`);
  }
  const matched = input.patterns.filter((pattern) => {
    if (pattern === "number") return /\d/.test(input.title);
    if (pattern === "question") return input.title.includes("?");
    if (pattern === "here's what") return /here'?s what/i.test(input.title);
    if (pattern === "finally admits") return /finally admits/i.test(input.title);
    return input.title.toLowerCase().includes(pattern.toLowerCase());
  });
  if (matched.length > 0) {
    score += Math.min(40, matched.length * 20);
    reasons.push(`Matches competitor pattern${matched.length > 1 ? "s" : ""}: ${matched.join(", ")}.`);
  } else {
    reasons.push("No stored competitor pattern matched. Built-in news shapes were still used.");
  }
  if (/\d/.test(input.title)) {
    score += 10;
    reasons.push("A number is in the title.");
  }
  if (/\?|here'?s what|finally admits|why|how/i.test(input.title)) {
    score += 10;
    reasons.push("Curiosity shape: a question, a number lead, or an admission frame.");
  }
  return { score: Math.max(0, Math.min(100, score)), reasons };
}

export function buildTitleOptions(topic: string, titlesFromRadar: string[] = []): Array<{ text: string; score: number; reasons: string[] }> {
  const patterns = patternsFromTitles(titlesFromRadar);
  const active = patterns.length > 0 ? patterns : ["finally admits", "number", "here's what", "question"];
  const subject = (topic.trim() || "this story").replace(/\s+/g, " ");
  const clipped = subject.length > 42 ? `${subject.slice(0, 40).trim()}…` : subject;
  const drafts = [
    `They finally admit what ${clipped} changes`,
    `3 numbers inside ${clipped} that got buried`,
    `Here's what ${clipped} actually says`,
    `Why is ${clipped} back in the headlines?`,
    `${clipped}: the record, not the nickname`,
  ];
  return drafts.slice(0, 5).map((text) => {
    const scored = scoreTitle({ title: text, patterns: active });
    return { text, score: scored.score, reasons: scored.reasons };
  });
}

export type ThumbVariant = {
  id: string;
  headline: string;
  tag: "BREAKING" | "EXCLUSIVE" | "LIVE";
  expression: "neutral" | "emphasis" | "blink";
  fontSizeAt1280: number;
};

export function thumbnailVariants(timeline: TvNewsTimeline, topic = ""): ThumbVariant[] {
  const base = thumbnailWords(timeline);
  const words = wordsOf(base).slice(0, 4);
  const headline = (words.length >= 2 ? words : wordsOf(topic || "Heartland Report").slice(0, 3)).join(" ").toUpperCase();
  const alt = wordsOf(timeline.shots.find((shot) => shot.type === "DATA_CARD")?.headline || headline)
    .slice(0, 3)
    .join(" ")
    .toUpperCase();
  const third = wordsOf(topic || headline).slice(0, 4).join(" ").toUpperCase();
  return [
    { id: "a", headline: headline || "HEARTLAND REPORT", tag: "BREAKING", expression: "emphasis", fontSizeAt1280: 108 },
    { id: "b", headline: alt || headline || "THE RECORD", tag: "EXCLUSIVE", expression: "neutral", fontSizeAt1280: 96 },
    { id: "c", headline: third || headline || "TONIGHT", tag: "LIVE", expression: "blink", fontSizeAt1280: 92 },
  ];
}

export function explainThumbnails(timeline: TvNewsTimeline, topic = "", patterns: string[] = []): Array<ThumbVariant & ScoreExplanation> {
  const contrast = contrastRatio("#f7f1e4", "#071426");
  return thumbnailVariants(timeline, topic).map((variant) => {
    const scored = scoreThumbnail({
      headline: variant.headline,
      hasFace: true,
      contrast,
      fontSizeAt1280: variant.fontSizeAt1280,
      tag: variant.tag,
      patternHit: patterns.some((pattern) => variant.headline.toLowerCase().includes(pattern.toLowerCase())),
    });
    return { ...variant, ...scored };
  });
}
