import * as cheerio from "cheerio";
import { extractFigures, extractQuote, splitSentences, wordsOf } from "@/lib/tv-news/director";
import { injectEmphasis } from "@/lib/tv-news/emphasis";
import { getConfig } from "@/lib/env";

export type SourcePage = { url: string; title?: string; text: string };

export type GroundedClaim = {
  kind: "quote" | "number";
  text: string;
  verified: boolean;
  url: string;
  snippet: string;
};

const MEDICAL = [/cures?\s+(cancer|covid|autism)/i, /vaccines?\s+cause\s+autism/i, /miracle\s+cure/i];
const ELECTION = [/stolen\s+election/i, /ballots?\s+were\s+(dumped|destroyed|switched)/i, /votes?\s+were\s+(switched|flipped)/i];
const CONSPIRACY = [/chemtrails/i, /crisis\s+actors?/i, /flat\s+earth/i, /microchips?\s+in\s+(the\s+)?vaccines?/i];

export function extractReadableText(html: string): string {
  const $ = cheerio.load(html);
  $("script,style,nav,footer,header,noscript,svg").remove();
  const parts: string[] = [];
  $("h1,h2,p,li,blockquote").each((_, el) => {
    const text = $(el).text().replace(/\s+/g, " ").trim();
    if (text.length > 40) parts.push(text);
  });
  return parts.join("\n");
}

export function safetyFlags(text: string): string[] {
  const flags: string[] = [];
  if (MEDICAL.some((pattern) => pattern.test(text))) flags.push("medical misinformation");
  if (ELECTION.some((pattern) => pattern.test(text))) flags.push("election misinformation");
  if (CONSPIRACY.some((pattern) => pattern.test(text))) flags.push("unverified conspiracy claim");
  return flags;
}

export function applySafety(script: string): { script: string; flags: string[] } {
  const sentences = splitSentences(script);
  const flags: string[] = [];
  const kept = sentences.map((sentence) => {
    const hit = safetyFlags(sentence);
    if (hit.length === 0) return sentence;
    flags.push(...hit.map((flag) => `${flag}: ${sentence.slice(0, 90)}`));
    return "A line was removed by the safety check because it was not a sourced, neutral claim.";
  });
  return { script: kept.join(" "), flags };
}

export function applyNeutralTone(script: string): string {
  return script
    .replace(/\b(shocking|destroys|bombshell|insane|unbelievable)\b/gi, "")
    .replace(/they don't want you to know/gi, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.!?])/g, "$1")
    .trim();
}

function snippetAround(text: string, needle: string): string {
  const index = text.toLowerCase().indexOf(needle.toLowerCase());
  if (index < 0) return "";
  const start = Math.max(0, index - 48);
  const end = Math.min(text.length, index + needle.length + 48);
  return text.slice(start, end).replace(/\s+/g, " ").trim();
}

export function groundScript(script: string, sources: SourcePage[]): { script: string; claims: GroundedClaim[] } {
  const claims: GroundedClaim[] = [];
  let next = script;
  const sentences = splitSentences(script.replace(/\n+/g, " "));
  for (const sentence of sentences) {
    const items: Array<{ kind: "quote" | "number"; text: string }> = [];
    const quote = extractQuote(sentence);
    if (quote) items.push({ kind: "quote", text: quote.text });
    for (const figure of extractFigures(sentence)) items.push({ kind: "number", text: figure.raw });
    let missing = false;
    for (const item of items) {
      const page = sources.find((source) => source.text.toLowerCase().includes(item.text.toLowerCase()));
      if (page) {
        claims.push({
          kind: item.kind,
          text: item.text,
          verified: true,
          url: page.url,
          snippet: snippetAround(page.text, item.text),
        });
      } else {
        missing = true;
        claims.push({ kind: item.kind, text: item.text, verified: false, url: "", snippet: "" });
      }
    }
    if (missing && !sentence.includes("UNVERIFIED") && next.includes(sentence)) {
      const flagged = /[.!?]\s*$/.test(sentence)
        ? sentence.replace(/([.!?])\s*$/, " UNVERIFIED$1")
        : `${sentence} UNVERIFIED`;
      next = next.replace(sentence, flagged);
    }
  }
  return { script: next, claims };
}

export type RadarHint = {
  outliers: Array<{ title: string; views: number; outlierScore: number; channel: string }>;
  patterns: string[];
  angles: string[];
  notice: string;
};

export function patternsFromTitles(titles: string[]): string[] {
  const rules: Array<{ id: string; pattern: RegExp }> = [
    { id: "finally admits", pattern: /finally admits/i },
    { id: "number", pattern: /\d/ },
    { id: "here's what", pattern: /here'?s what/i },
    { id: "question", pattern: /\?/ },
  ];
  return rules.filter((rule) => titles.some((title) => rule.pattern.test(title))).map((rule) => rule.id);
}

export function suggestAngles(topic: string, titles: string[]): string[] {
  const subject = topic.trim() || "the story";
  const angles = [
    `What the sourced record actually says about ${subject}`,
    `The number in the document, not the nickname`,
    `Who is quoted, and the page the quote came from`,
  ];
  if (titles.some((title) => /finally admits/i.test(title))) {
    angles.push(`Competitors used "finally admits" on this theme. Stick to the sentence the source printed.`);
  }
  if (titles.some((title) => /\?/.test(title))) {
    angles.push(`A question title is common here. Answer it only with a fetched sentence.`);
  }
  return angles.slice(0, 5);
}

export function buildLocalSourcedScript(input: {
  topic: string;
  pages: SourcePage[];
  angles?: string[];
  neutral?: boolean;
}): { script: string; notices: string[]; wordCount: number } {
  const notices: string[] = [];
  const topic = input.topic.trim() || "the story";
  const pages = input.pages.filter((page) => page.text.trim() && page.url.trim());
  if (pages.length === 0) {
    return {
      script: `I will not invent a report about ${topic}. Add source URLs and this desk will only use the text it can fetch.`,
      notices: ["No source text was fetched, so no facts were written."],
      wordCount: 0,
    };
  }
  const sourced: string[] = [];
  for (const page of pages) {
    for (const sentence of splitSentences(page.text)) {
      if (sentence.length < 40) continue;
      const withUrl = sentence.includes(page.url) ? sentence : `${sentence} Source: ${page.url}.`;
      sourced.push(withUrl);
    }
  }
  if (sourced.length === 0) {
    return {
      script: `The pages for ${topic} did not contain readable sentences. Nothing was invented.`,
      notices: ["Readability extraction found no sentences long enough to cite."],
      wordCount: 0,
    };
  }
  const hook = wordsOf(sourced[0]).slice(0, 40).join(" ");
  const segmentCount = Math.min(5, Math.max(4, Math.ceil(sourced.length / 3)));
  const size = Math.ceil(sourced.length / segmentCount);
  const segments: string[] = [];
  for (let index = 0; index < segmentCount; index += 1) {
    const slice = sourced.slice(index * size, (index + 1) * size);
    if (slice.length === 0) continue;
    segments.push(`Segment ${index + 1}.\n\n${slice.join(" ")}`);
  }
  let script = [
    `Good evening. Tonight on Heartland Report, the sourced record on ${topic}.`,
    hook,
    ...segments,
    input.angles && input.angles.length > 0 ? `Angles already performing on competitor desks: ${input.angles[0]}` : "",
    "Follow Heartland Report on Rumble for the next briefing.",
    `Sources:\n${pages.map((page) => page.url).join("\n")}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  if (input.neutral) script = applyNeutralTone(script);
  const safe = applySafety(script);
  script = safe.script;
  notices.push(...safe.flags);
  let count = wordsOf(script).length;
  if (count < 900) {
    notices.push(
      `The fetched pages produced ${count} words. A 900 to 1,150 word script was not padded with unsourced lines.`,
    );
  }
  if (count > 1150) {
    const sentences = splitSentences(script);
    while (wordsOf(sentences.join(" ")).length > 1150 && sentences.length > 6) sentences.pop();
    script = sentences.join(" ");
    count = wordsOf(script).length;
    notices.push("The draft was trimmed to stay under 1,150 words.");
  }
  return { script, notices, wordCount: count };
}

export async function fetchSourcePage(url: string): Promise<SourcePage> {
  const response = await fetch(url, {
    headers: { "User-Agent": "HeartlandReport/2.0 (local video research tool)" },
    signal: AbortSignal.timeout(12_000),
    redirect: "follow",
  });
  if (!response.ok) throw new Error(`${url} returned ${response.status}`);
  const html = await response.text();
  const text = extractReadableText(html);
  const title = cheerio.load(html)("title").first().text().replace(/\s+/g, " ").trim();
  return { url, title, text };
}

export async function loadRadarContext(topic: string): Promise<RadarHint> {
  try {
    const { prisma } = await import("@/lib/db");
    const videos = await prisma.competitorVideo.findMany({
      orderBy: { outlierScore: "desc" },
      take: 24,
      select: {
        title: true,
        views: true,
        outlierScore: true,
        competitor: { select: { name: true } },
      },
    });
    const titles = videos.map((video) => video.title);
    return {
      outliers: videos.slice(0, 8).map((video) => ({
        title: video.title,
        views: video.views,
        outlierScore: video.outlierScore,
        channel: video.competitor?.name || "",
      })),
      patterns: patternsFromTitles(titles),
      angles: suggestAngles(topic, titles),
      notice: videos.length === 0 ? "No competitor videos are stored yet." : `${videos.length} competitor titles were read.`,
    };
  } catch {
    return {
      outliers: [],
      patterns: [],
      angles: suggestAngles(topic, []),
      notice: "Competitor tables are unavailable. Title patterns fall back to the built-in set.",
    };
  }
}

async function llmDraft(topic: string, pages: SourcePage[], angles: string[]): Promise<string | null> {
  const config = getConfig();
  if (!config.llmApiKey || !config.llmBaseUrl || !config.llmModel) return null;
  const corpus = pages.map((page) => `URL: ${page.url}\n${page.text.slice(0, 6000)}`).join("\n\n");
  const response = await fetch(`${config.llmBaseUrl.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.llmApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: config.llmModel,
      temperature: 0.2,
      messages: [
        {
          role: "system",
          content:
            "Write a Heartland Report anchor script of 900 to 1150 words: a 15 second hook, then 4 or 5 segments, quote cards, data cards, a follow call to action, and a sources list. Every quotation and every number must appear verbatim in the fetched source text and must keep that source URL in the same sentence. If a fact is not in the fetched text, leave it out. Neutral and factual. No medical misinformation, no election misinformation, no conspiracy claims. Plain paragraphs.",
        },
        {
          role: "user",
          content: `Topic: ${topic}\nAngles:\n${angles.join("\n")}\nFetched sources:\n${corpus}`,
        },
      ],
    }),
    signal: AbortSignal.timeout(40_000),
  });
  if (!response.ok) return null;
  const payload = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
  return payload.choices?.[0]?.message?.content?.trim() || null;
}

export async function draftFromTopic(input: {
  topic: string;
  urls: string[];
  neutral?: boolean;
}): Promise<{
  script: string;
  claims: GroundedClaim[];
  notices: string[];
  radar: RadarHint;
  wordCount: number;
  provider: "llm" | "local";
}> {
  const notices: string[] = [];
  const pages: SourcePage[] = [];
  for (const url of input.urls) {
    try {
      pages.push(await fetchSourcePage(url));
    } catch (error) {
      notices.push(`${url} could not be fetched (${error instanceof Error ? error.message : "failed"}).`);
    }
  }
  const radar = await loadRadarContext(input.topic);
  notices.push(radar.notice);
  let provider: "llm" | "local" = "local";
  let script = "";
  const drafted = await llmDraft(input.topic, pages, radar.angles).catch((error: unknown) => {
    notices.push(`LLM draft failed (${error instanceof Error ? error.message : "request failed"}).`);
    return null;
  });
  if (drafted) {
    provider = "llm";
    script = drafted;
    notices.push("Drafted by the configured model, then checked against the fetched pages.");
  } else {
    if (!getConfig().llmApiKey || !getConfig().llmBaseUrl || !getConfig().llmModel) {
      notices.push("missing LLM: set LLM_BASE_URL, LLM_API_KEY, and LLM_MODEL. A sourced local draft was used.");
    }
    const local = buildLocalSourcedScript({ topic: input.topic, pages, angles: radar.angles, neutral: input.neutral });
    script = local.script;
    notices.push(...local.notices);
  }
  if (input.neutral) script = applyNeutralTone(script);
  const safe = applySafety(script);
  script = safe.script;
  notices.push(...safe.flags);
  const grounded = groundScript(script, pages);
  script = injectEmphasis(grounded.script);
  const unverified = grounded.claims.filter((claim) => !claim.verified).length;
  if (unverified > 0) {
    notices.push(`${unverified} claim${unverified === 1 ? "" : "s"} marked UNVERIFIED. Those lines cannot become quote or data cards.`);
  }
  return {
    script,
    claims: grounded.claims,
    notices,
    radar,
    wordCount: wordsOf(script).length,
    provider,
  };
}
