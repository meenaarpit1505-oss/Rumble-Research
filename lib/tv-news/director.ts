import { ANCHOR_STRAP, brandFor, type StudioPresetId } from "@/lib/tv-news/brand";
import { cuesForShots, injectEmphasis, stripCueTags, taggedTokens } from "@/lib/tv-news/emphasis";
import { captionsClearOfGraphics } from "@/lib/tv-news/layout";
import { blinkFrames as blinkSchedule } from "@/lib/tv-news/motion";
import {
  isAnchorShot,
  isCardShot,
  MAX_SHOT_SECONDS,
  MIN_SHOT_SECONDS,
  parseTvNewsTimeline,
  type AnchorShotType,
  type DataCard,
  type NewsTag,
  type QuoteCard,
  type ShotType,
  type TvNewsShot,
  type TvNewsTimeline,
  type VisualAsset,
  type WordTiming,
} from "@/lib/tv-news/schema";

const FPS = 30;
const WORDS_PER_SECOND = 2.45;
const TARGET_SECONDS = 5.5;
const ANCHOR_CYCLE: AnchorShotType[] = ["ANCHOR_WIDE", "ANCHOR_MEDIUM", "ANCHOR_CLOSE"];
const ANCHOR_SCALE: Record<AnchorShotType, number> = {
  ANCHOR_WIDE: 1,
  ANCHOR_MEDIUM: 1.25,
  ANCHOR_CLOSE: 1.6,
};

const STOP = new Set(
  "the and for that this with from your they have what when just into about were was are will their them than then over after before would could should into onto also more most some such only news said says".split(
    " ",
  ),
);

const PLACE_RE =
  /\b(Washington|Capitol|White House|border|map|skyline|America|Congress|Senate|Texas|Ohio|Florida|county|hospital|city|statehouse|rural)\b/i;
const DOC_RE = /\b(document|memo|bill|filing|report|letter|tweet|pdf|statute|act|law|executive order|committee)\b/i;
const PERSON_RE = /\b[A-Z][a-z]+\s+[A-Z][a-z]+\b/;

export type SourceNote = { url: string; title?: string };

export type DirectOptions = {
  preset?: StudioPresetId;
  anchorName?: string;
  fps?: number;
  sources?: SourceNote[];
  nowMs?: number;
};

type FactKind = "quote" | "data" | "document" | "place" | "person" | "picture";

export function wordsOf(text: string): string[] {
  return stripCueTags(text)
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .map((word) => word.trim())
    .filter(Boolean);
}

export function splitParagraphs(script: string): string[] {
  const clean = script.replace(/\r\n/g, "\n").trim();
  if (!clean) return [];
  return clean
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean);
}

export function splitSentences(paragraph: string): string[] {
  const sentences = paragraph
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
  return sentences.length > 0 ? sentences : [paragraph.trim()].filter(Boolean);
}

export function extractFigures(text: string): Array<{ raw: string; value: number }> {
  const figures: Array<{ raw: string; value: number }> = [];
  const pattern = /\$?\d[\d,]*(?:\.\d+)?%?/g;
  for (const match of text.matchAll(pattern)) {
    const raw = match[0];
    const value = Number(raw.replace(/[$,%]/g, "").replace(/,/g, ""));
    if (Number.isFinite(value)) figures.push({ raw, value });
  }
  return figures;
}

export function extractQuote(text: string): QuoteCard | null {
  const quoted = text.match(/[“"]([^”"]{3,})[”"]/);
  if (!quoted) return null;
  const speaker =
    text.match(/\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2})\s+(?:said|says)\b/)?.[1] ??
    text.match(/\baccording to\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,3})/i)?.[1] ??
    "Source";
  const date =
    text.match(
      /\b((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4}|\d{4})\b/,
    )?.[1] ?? "";
  const source = text.match(/https?:\/\/\S+/)?.[0] ?? "";
  return { text: quoted[1], speaker, date, source };
}

export function keywordsFromSentence(text: string): string {
  const words = text
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((word) => word.length > 3 && !STOP.has(word));
  return words.slice(0, 4).join(" ") || "news studio";
}

export function headlineFrom(text: string, words = 7): string {
  return wordsOf(text)
    .slice(0, words)
    .join(" ")
    .replace(/[“"]/g, "")
    .trim();
}

function classify(sentence: string): FactKind {
  if (extractQuote(sentence)) return "quote";
  if (extractFigures(sentence).length > 0) return "data";
  if (DOC_RE.test(sentence)) return "document";
  if (PLACE_RE.test(sentence)) return "place";
  if (PERSON_RE.test(sentence)) return "person";
  return "picture";
}

function shotTypeFor(kind: FactKind, flip: number): ShotType {
  if (kind === "quote") return "QUOTE_CARD";
  if (kind === "data") return "DATA_CARD";
  if (kind === "document") return "SPLIT_SCREEN";
  if (kind === "place" || kind === "person") return flip % 2 === 0 ? "FULLSCREEN_BROLL" : "OTS_BOX";
  return flip % 2 === 0 ? "OTS_BOX" : "FULLSCREEN_BROLL";
}

function framesForText(text: string, fps: number): number {
  const count = Math.max(1, wordsOf(text).length);
  const seconds = Math.min(TARGET_SECONDS, Math.max(MIN_SHOT_SECONDS, count / WORDS_PER_SECOND));
  const frames = Math.round(seconds * fps);
  const min = Math.round(MIN_SHOT_SECONDS * fps);
  const max = Math.round(TARGET_SECONDS * fps);
  return Math.max(min, Math.min(max, frames));
}

function chunkWords(text: string): string[] {
  const words = taggedTokens(text);
  const maxWords = Math.max(8, Math.floor(TARGET_SECONDS * WORDS_PER_SECOND));
  if (words.length <= maxWords) return [text.trim()];
  const chunks: string[] = [];
  for (let index = 0; index < words.length; index += maxWords) {
    chunks.push(words.slice(index, index + maxWords).join(" "));
  }
  return chunks;
}

function dataCardFor(text: string, sourceUrl: string): DataCard | null {
  const figures = extractFigures(text);
  if (figures.length === 0) return null;
  const points = figures.slice(0, 4).map((figure, index) => ({
    label: figure.raw.includes("%") ? `Figure ${index + 1}` : figure.raw,
    value: figure.value,
    raw: figure.raw,
  }));
  return {
    kind: points.length > 2 ? "line" : points.length > 1 ? "bar" : "bignum",
    label: headlineFrom(text, 8),
    unit: figures.some((figure) => figure.raw.includes("%")) ? "%" : "",
    sourceUrl,
    points,
  };
}

function kenBurnsFor(index: number) {
  const presets = [
    { zoomFrom: 1, zoomTo: 1.08, panX: 0.25, panY: 0.05 },
    { zoomFrom: 1.08, zoomTo: 1, panX: -0.2, panY: 0.08 },
    { zoomFrom: 1, zoomTo: 1.06, panX: 0.05, panY: -0.15 },
    { zoomFrom: 1.05, zoomTo: 1.01, panX: -0.12, panY: 0.12 },
  ];
  return presets[Math.abs(index) % presets.length];
}

function blankShot(
  partial: Omit<TvNewsShot, "kenBurns" | "visual" | "quote" | "data" | "verified" | "supportUrl" | "supportSnippet"> &
    Partial<TvNewsShot>,
): TvNewsShot {
  return {
    visual: null,
    quote: null,
    data: null,
    kenBurns: kenBurnsFor(partial.startFrame),
    ...partial,
    verified: partial.verified ?? true,
    supportUrl: partial.supportUrl ?? "",
    supportSnippet: partial.supportSnippet ?? "",
  };
}

export function sentenceUnverified(text: string): boolean {
  return /\bUNVERIFIED\b/.test(text);
}

export function retimeShots(shots: TvNewsShot[]): TvNewsShot[] {
  let cursor = 0;
  return shots.map((shot) => {
    const next = { ...shot, startFrame: cursor };
    cursor += shot.durationInFrames;
    return next;
  });
}

function continueType(type: ShotType, part: number): ShotType {
  if (isAnchorShot(type)) return ANCHOR_CYCLE[(ANCHOR_CYCLE.indexOf(type) + part) % ANCHOR_CYCLE.length];
  if (type === "FULLSCREEN_BROLL") return part % 2 === 0 ? "FULLSCREEN_BROLL" : "OTS_BOX";
  if (type === "OTS_BOX") return part % 2 === 0 ? "OTS_BOX" : "FULLSCREEN_BROLL";
  return type;
}

export function enforceShotCap(shots: TvNewsShot[], fps: number): TvNewsShot[] {
  const max = Math.round(MAX_SHOT_SECONDS * fps);
  const min = Math.round(MIN_SHOT_SECONDS * fps);
  const out: TvNewsShot[] = [];
  for (const shot of shots) {
    let remaining = Math.max(min, Math.round(shot.durationInFrames));
    let part = 0;
    while (remaining > 0 && part < 16) {
      const take = Math.min(max, remaining);
      if (take < min && out.length > 0) {
        const previous = out[out.length - 1];
        previous.durationInFrames = Math.min(max, previous.durationInFrames + take);
        break;
      }
      const type = part === 0 ? shot.type : continueType(shot.type, part);
      out.push({
        ...shot,
        id: part === 0 ? shot.id : `${shot.id}-c${part}`,
        type,
        scale: isAnchorShot(type) ? ANCHOR_SCALE[type] : shot.scale,
        deskInFront: isAnchorShot(type),
        nameStrap: part === 0 ? shot.nameStrap : false,
        durationInFrames: Math.max(min, take),
      });
      remaining -= take;
      part += 1;
    }
  }
  return retimeShots(out);
}

function brollRatioOf(shots: TvNewsShot[]): number {
  const total = shots.reduce((sum, shot) => sum + shot.durationInFrames, 0);
  if (total <= 0) return 0;
  const cards = shots
    .filter((shot) => isCardShot(shot.type))
    .reduce((sum, shot) => sum + shot.durationInFrames, 0);
  return cards / total;
}

function tagFor(type: ShotType, index: number): NewsTag | null {
  if (type === "COLD_OPEN") return "LIVE";
  if (type === "COMING_UP") return "COMING UP";
  if (type === "OUTRO") return null;
  if (type === "QUOTE_CARD" || type === "DATA_CARD") return "ANALYSIS";
  if (type === "SPLIT_SCREEN") return "EXCLUSIVE";
  if (index <= 2) return "BREAKING";
  return index % 5 === 0 ? "EXCLUSIVE" : null;
}

export function directScript(script: string, options: DirectOptions = {}): TvNewsTimeline {
  script = injectEmphasis(script);
  const fps = options.fps ?? FPS;
  const preset = options.preset ?? "heartland-prime";
  const anchorName = options.anchorName?.trim() || "Arpit Meena";
  const paragraphs = splitParagraphs(script);
  const body: TvNewsShot[] = [];
  let anchorOrdinal = 0;
  let cardFlip = 0;
  let shotNumber = 1;
  let nameStrapUsed = false;

  const sourceFor = (text: string): string => {
    const inline = text.match(/https?:\/\/\S+/)?.[0];
    if (inline) return inline.replace(/[),.;]+$/, "");
    const list = options.sources ?? [];
    if (list.length === 0) return "";
    return list[shotNumber % list.length]?.url ?? "";
  };

  const push = (shot: TvNewsShot) => {
    body.push(shot);
    shotNumber += 1;
  };

  const makeAnchor = (text: string, paragraphStart: boolean): TvNewsShot => {
    const type = ANCHOR_CYCLE[anchorOrdinal % ANCHOR_CYCLE.length];
    anchorOrdinal += 1;
    const strap = !nameStrapUsed;
    nameStrapUsed = true;
    return blankShot({
      id: `shot-${shotNumber}`,
      type,
      startFrame: 0,
      durationInFrames: framesForText(text, fps),
      narration: text,
      headline: headlineFrom(text),
      subhead: ANCHOR_STRAP,
      tag: tagFor(type, shotNumber),
      scale: ANCHOR_SCALE[type],
      paragraphStart,
      deskInFront: true,
      nameStrap: strap,
      locked: false,
      highlight: "",
      keywords: keywordsFromSentence(text),
    });
  };

  const makeCard = (text: string, kind: FactKind, sourceText = text): TvNewsShot => {
    const blocked = sentenceUnverified(text) || sentenceUnverified(sourceText);
    const kindUsed: FactKind = blocked ? "picture" : kind;
    const type = shotTypeFor(kindUsed, cardFlip);
    cardFlip += 1;
    const source = sourceFor(sourceText);
    const quote = type === "QUOTE_CARD" ? extractQuote(sourceText) : null;
    const data = type === "DATA_CARD" ? dataCardFor(sourceText, source) : null;
    const resolved = type === "DATA_CARD" && !data ? "FULLSCREEN_BROLL" : type;
    const quoteResolved = type === "QUOTE_CARD" && !quote ? "FULLSCREEN_BROLL" : resolved;
    return blankShot({
      id: `shot-${shotNumber}`,
      type: quoteResolved,
      startFrame: 0,
      durationInFrames: framesForText(text, fps),
      narration: text,
      headline: quote?.text ? headlineFrom(quote.text, 8) : headlineFrom(text),
      subhead: quote ? `${quote.speaker}${quote.date ? ` · ${quote.date}` : ""}` : source || "Heartland Report",
      tag: tagFor(quoteResolved, shotNumber),
      scale: 1,
      paragraphStart: false,
      deskInFront: false,
      nameStrap: false,
      locked: false,
      highlight: wordsOf(text).slice(-3).join(" "),
      keywords: keywordsFromSentence(sourceText),
      quote: quoteResolved === "QUOTE_CARD" && quote ? { ...quote, source: quote.source || source } : null,
      data: quoteResolved === "DATA_CARD" ? data : null,
      verified: !blocked,
      supportUrl: blocked ? "" : source,
      supportSnippet: "",
    });
  };

  paragraphs.forEach((paragraph, paragraphIndex) => {
    const sentences = splitSentences(paragraph);
    sentences.forEach((sentence, sentenceIndex) => {
      const kind = classify(sentence);
      const chunks = chunkWords(sentence);
      const paragraphStart = sentenceIndex === 0;
      if (paragraphStart) {
        push(makeAnchor(chunks[0], true));
        const rest = chunks.slice(1);
        if (rest.length === 0 && kind !== "picture" && wordsOf(chunks[0]).length >= 10) {
          const words = taggedTokens(chunks[0]);
          const mid = Math.ceil(words.length / 2);
          const anchor = body[body.length - 1];
          anchor.narration = words.slice(0, mid).join(" ");
          anchor.headline = headlineFrom(anchor.narration);
          anchor.durationInFrames = framesForText(anchor.narration, fps);
          push(makeCard(words.slice(mid).join(" "), kind, sentence));
        } else {
          rest.forEach((extra, extraIndex) => push(makeCard(extra, extraIndex === 0 ? kind : "picture", sentence)));
        }
      } else {
        chunks.forEach((chunk, chunkIndex) => push(makeCard(chunk, chunkIndex === 0 ? kind : "picture", sentence)));
      }
      void paragraphIndex;
    });
  });

  if (body.length === 0) {
    push(
      makeAnchor(
        "Good evening from Heartland Report. Paste a script and this desk will cut the show.",
        true,
      ),
    );
  }

  const firstHeadline = body.find((shot) => shot.headline)?.headline || "Tonight";
  const open = blankShot({
    id: "cold-open",
    type: "COLD_OPEN",
    startFrame: 0,
    durationInFrames: Math.round(4 * fps),
    narration: "",
    headline: "HEARTLAND REPORT",
    subhead: firstHeadline,
    tag: "LIVE",
    scale: 1,
    paragraphStart: false,
    deskInFront: false,
    nameStrap: false,
    locked: false,
    highlight: "",
    keywords: "heartland report open",
  });
  const coming = blankShot({
    id: "coming-up",
    type: "COMING_UP",
    startFrame: 0,
    durationInFrames: Math.round(3.5 * fps),
    narration: "",
    headline: firstHeadline,
    subhead: "Coming up on Heartland Report",
    tag: "COMING UP",
    scale: 1,
    paragraphStart: false,
    deskInFront: false,
    nameStrap: false,
    locked: false,
    highlight: "",
    keywords: "coming up",
  });
  const outro = blankShot({
    id: "outro",
    type: "OUTRO",
    startFrame: 0,
    durationInFrames: Math.round(4.5 * fps),
    narration: "Follow Heartland Report on Rumble for the next briefing.",
    headline: "Follow on Rumble",
    subhead: "Next: the desk stays on this story",
    tag: null,
    scale: 1,
    paragraphStart: false,
    deskInFront: false,
    nameStrap: false,
    locked: false,
    highlight: "",
    keywords: "follow rumble",
  });

  let shots = retimeShots([open, coming, ...body, outro]);
  shots = liftBrollRatio(shots);
  if (!shots.some((shot) => shot.nameStrap && isAnchorShot(shot.type))) {
    const firstAnchor = shots.find((shot) => isAnchorShot(shot.type));
    if (firstAnchor) firstAnchor.nameStrap = true;
  }
  shots = retimeShots(shots.map((shot, index) => ({ ...shot, kenBurns: shot.kenBurns ?? kenBurnsFor(index) })));

  const durationInFrames = shots.reduce((sum, shot) => sum + shot.durationInFrames, 0);
  const urls = [
    ...(options.sources ?? []).map((source) => ({ url: source.url, title: source.title ?? "" })),
    ...uniqueUrls(script),
  ];

  return parseTvNewsTimeline({
    format: "tv-news",
    version: 1,
    fps,
    width: 1920,
    height: 1080,
    durationInFrames,
    preset,
    anchorName,
    manual: false,
    audio: { src: null, durationInFrames: 0, kind: "mock" },
    avatar: { src: null, cutoutSrc: null, halfBodySrc: null, tier: "A", transparent: false },
    captionsEnabled: true,
    clockEpochMs: options.nowMs ?? Date.now(),
    shots,
    words: assignNarrationWords(shots, fps),
    loudness: [],
    blinkFrames: blinkSchedule(durationInFrames, fps),
    cues: cuesForShots(shots, fps),
    sources: dedupeSources(urls),
  });
}

function uniqueUrls(script: string): Array<{ url: string; title: string }> {
  const found = script.match(/https?:\/\/\S+/g) ?? [];
  return found.map((url) => ({ url: url.replace(/[),.;]+$/, ""), title: "" }));
}

function dedupeSources(sources: Array<{ url: string; title: string }>) {
  const seen = new Set<string>();
  const out: Array<{ url: string; title: string }> = [];
  for (const source of sources) {
    if (!source.url || seen.has(source.url)) continue;
    seen.add(source.url);
    out.push(source);
  }
  return out;
}

function liftBrollRatio(shots: TvNewsShot[]): TvNewsShot[] {
  const next = shots.map((shot) => ({ ...shot }));
  let guard = 0;
  while (brollRatioOf(next) < 0.4 && guard < next.length) {
    guard += 1;
    const candidate = [...next]
      .reverse()
      .find((shot) => isAnchorShot(shot.type) && next.filter((item) => isAnchorShot(item.type)).length > 1);
    if (!candidate) break;
    const replacement: ShotType = guard % 2 === 0 ? "FULLSCREEN_BROLL" : "OTS_BOX";
    candidate.type = replacement;
    candidate.scale = 1;
    candidate.deskInFront = false;
    candidate.nameStrap = false;
  }
  return next;
}

export function shotAtFrame(shots: TvNewsShot[], frame: number): { shot: TvNewsShot; index: number; localFrame: number } {
  if (shots.length === 0) {
    throw new Error("Timeline has no shots.");
  }
  for (let index = 0; index < shots.length; index += 1) {
    const shot = shots[index];
    const end = shot.startFrame + shot.durationInFrames;
    if (frame >= shot.startFrame && frame < end) {
      return { shot, index, localFrame: frame - shot.startFrame };
    }
  }
  const last = shots[shots.length - 1];
  return {
    shot: last,
    index: shots.length - 1,
    localFrame: Math.max(0, Math.min(last.durationInFrames - 1, frame - last.startFrame)),
  };
}

export function maxShotSeconds(timeline: Pick<TvNewsTimeline, "shots" | "fps">): number {
  const fps = timeline.fps || 30;
  return timeline.shots.reduce((max, shot) => Math.max(max, shot.durationInFrames / fps), 0);
}

export function brollRatio(timeline: Pick<TvNewsTimeline, "shots">): number {
  return brollRatioOf(timeline.shots);
}

export function auditTimeline(timeline: TvNewsTimeline) {
  const anchors = timeline.shots.filter((shot) => isAnchorShot(shot.type));
  return {
    maxShotSeconds: maxShotSeconds(timeline),
    brollRatio: brollRatio(timeline),
    anchorBehindDesk: anchors.every((shot) => shot.deskInFront),
    captionsClear: captionsClearOfGraphics(),
    anchorCount: anchors.length,
    preset: brandFor(timeline.preset).label,
  };
}

export function reorderShots(timeline: TvNewsTimeline, fromIndex: number, toIndex: number): TvNewsTimeline {
  const shots = [...timeline.shots];
  const [moved] = shots.splice(fromIndex, 1);
  if (!moved) return timeline;
  const target = Math.max(0, Math.min(shots.length, toIndex));
  shots.splice(target, 0, { ...moved, locked: true });
  return finishEdit(timeline, shots);
}

export function setShotType(timeline: TvNewsTimeline, shotId: string, type: ShotType): TvNewsTimeline {
  const shots = timeline.shots.map((shot) => {
    if (shot.id !== shotId) return shot;
    return {
      ...shot,
      type,
      locked: true,
      scale: isAnchorShot(type) ? ANCHOR_SCALE[type] : 1,
      deskInFront: isAnchorShot(type),
    };
  });
  return finishEdit(timeline, shots);
}

export function setShotCopy(
  timeline: TvNewsTimeline,
  shotId: string,
  copy: { headline?: string; subhead?: string; narration?: string },
): TvNewsTimeline {
  const shots = timeline.shots.map((shot) => (shot.id === shotId ? { ...shot, ...copy, locked: true } : shot));
  return finishEdit(timeline, shots);
}

export function setShotVisual(timeline: TvNewsTimeline, shotId: string, visual: VisualAsset | null): TvNewsTimeline {
  const shots = timeline.shots.map((shot) => (shot.id === shotId ? { ...shot, visual, locked: true } : shot));
  return finishEdit(timeline, shots);
}

function finishEdit(timeline: TvNewsTimeline, shots: TvNewsShot[]): TvNewsTimeline {
  const capped = enforceShotCap(shots, timeline.fps);
  const durationInFrames = capped.reduce((sum, shot) => sum + shot.durationInFrames, 0);
  return parseTvNewsTimeline({
    ...timeline,
    manual: true,
    durationInFrames,
    shots: capped,
    words: assignNarrationWords(capped, timeline.fps),
  });
}

export function assignNarrationWords(shots: TvNewsShot[], fps: number): WordTiming[] {
  void fps;
  const words: WordTiming[] = [];
  for (const shot of shots) {
    const tokens = wordsOf(shot.narration);
    if (tokens.length === 0) continue;
    const slice = shot.durationInFrames / tokens.length;
    tokens.forEach((word, index) => {
      const startFrame = shot.startFrame + Math.floor(index * slice);
      let endFrame = shot.startFrame + Math.floor((index + 1) * slice) - 1;
      endFrame = Math.max(startFrame + 1, endFrame);
      words.push({ word, startFrame, endFrame });
    });
  }
  return words;
}

export function spokenText(timeline: TvNewsTimeline): string {
  return timeline.shots
    .map((shot) => stripCueTags(shot.narration))
    .filter(Boolean)
    .join(" ");
}

export function strongestShortRange(
  timeline: TvNewsTimeline,
  minSeconds = 45,
  maxSeconds = 60,
): { startFrame: number; endFrame: number } {
  const fps = timeline.fps;
  const minFrames = Math.round(minSeconds * fps);
  const maxFrames = Math.round(maxSeconds * fps);
  const total = timeline.durationInFrames;
  if (total <= maxFrames) return { startFrame: 0, endFrame: total };
  let bestStart = 0;
  let bestScore = -1;
  const step = Math.max(1, Math.round(fps));
  for (let start = 0; start + minFrames <= total; start += step) {
    const end = Math.min(total, start + maxFrames);
    let score = 0;
    for (const shot of timeline.shots) {
      const shotEnd = shot.startFrame + shot.durationInFrames;
      const overlap = Math.max(0, Math.min(shotEnd, end) - Math.max(shot.startFrame, start));
      if (overlap <= 0) continue;
      score += isCardShot(shot.type) ? overlap * 2 : overlap;
      if (shot.type === "DATA_CARD" || shot.type === "QUOTE_CARD") score += overlap;
    }
    if (score > bestScore) {
      bestScore = score;
      bestStart = start;
    }
  }
  return { startFrame: bestStart, endFrame: Math.min(total, bestStart + maxFrames) };
}

export function thumbnailWords(timeline: TvNewsTimeline): string {
  const source =
    timeline.shots.find((shot) => shot.type !== "COLD_OPEN" && shot.type !== "COMING_UP" && shot.headline)?.headline ||
    "Heartland Report";
  const words = wordsOf(source).slice(0, 4);
  if (words.length < 2) return "HEARTLAND REPORT";
  return words.join(" ").toUpperCase();
}
