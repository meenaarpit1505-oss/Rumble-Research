import type { MotionCue, MotionCueKind, TvNewsShot, WordTiming } from "@/lib/tv-news/schema";

export const CUE_TAGS = ["stress", "point", "brows", "pause", "smile"] as const;

const TAG_RE = /\[(stress|point|brows|pause|smile)\]/gi;
const NUMBER_RE = /\$?\d[\d,]*(?:\.\d+)?%?/g;
const PERSON_RE = /\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)+\b/g;
const BILL_RE = /\b(?:[A-Z][A-Za-z0-9.'-]+(?:\s+[A-Z][A-Za-z0-9.'-]+){0,5}\s+(?:Act|Bill)|[a-z]+\s+bill|[a-z]+\s+act)\b/g;

const NOT_A_PERSON = /^(heartland report|white house|united states|new york|los angeles|coming up)$/i;

type Hit = { index: number; length: number; tag: MotionCueKind };

function quoteRanges(script: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  for (const match of script.matchAll(/[“"][^”"]*[”"]/g)) {
    const index = match.index ?? 0;
    ranges.push([index, index + match[0].length]);
  }
  return ranges;
}

function inside(index: number, length: number, ranges: Array<[number, number]>): boolean {
  const end = index + length;
  return ranges.some(([start, stop]) => index < stop && end > start);
}

function alreadyTagged(script: string, index: number): boolean {
  return /\[(stress|point|brows|pause|smile)\]\s*$/i.test(script.slice(Math.max(0, index - 20), index));
}

function rank(tag: MotionCueKind): number {
  if (tag === "stress") return 0;
  if (tag === "point") return 1;
  return 2;
}

/** Add cue tags on numbers, named people, and bills that are already in the script. */
export function injectEmphasis(script: string): string {
  const ranges = quoteRanges(script);
  const hits: Hit[] = [];
  const consider = (pattern: RegExp, tag: MotionCueKind, accept?: (raw: string) => boolean) => {
    pattern.lastIndex = 0;
    for (const match of script.matchAll(pattern)) {
      const index = match.index ?? 0;
      const raw = match[0];
      if (!raw || inside(index, raw.length, ranges)) continue;
      if (accept && !accept(raw)) continue;
      if (alreadyTagged(script, index)) continue;
      hits.push({ index, length: raw.length, tag });
    }
  };
  consider(NUMBER_RE, "stress", (raw) => raw !== "0");
  consider(PERSON_RE, "brows", (raw) => !NOT_A_PERSON.test(raw.trim()));
  consider(BILL_RE, "point");
  hits.sort((a, b) => a.index - b.index || rank(a.tag) - rank(b.tag));
  const kept: Hit[] = [];
  let cursor = -1;
  for (const hit of hits) {
    if (hit.index < cursor) continue;
    kept.push(hit);
    cursor = hit.index + hit.length;
  }
  let out = script;
  for (const hit of [...kept].reverse()) {
    out = `${out.slice(0, hit.index)}[${hit.tag}] ${out.slice(hit.index)}`;
  }
  return out;
}

export function stripCueTags(text: string): string {
  return text
    .replace(TAG_RE, " ")
    .replace(/[^\S\n]{2,}/g, " ")
    .replace(/\s+([.,!?;:])/g, "$1")
    .replace(/[ \t]*\n[ \t]*/g, "\n")
    .trim();
}

/** Words with any cue tag kept on the word it marks, so a shot split does not drop the cue. */
export function taggedTokens(text: string): string[] {
  const parts = text.split(/(\[(?:stress|point|brows|pause|smile)\])/i);
  const tokens: string[] = [];
  let pending = "";
  for (const part of parts) {
    if (/^\[(stress|point|brows|pause|smile)\]$/i.test(part)) {
      pending += `${part} `;
      continue;
    }
    for (const word of part.split(/\s+/).filter(Boolean)) {
      tokens.push(`${pending}${word}`);
      pending = "";
    }
  }
  if (pending.trim()) tokens.push(pending.trim());
  return tokens;
}

export function hasCueTag(text: string): boolean {
  TAG_RE.lastIndex = 0;
  return TAG_RE.test(text);
}

export function cuesFromNarration(narration: string, shotId: string, startFrame: number, durationInFrames: number): MotionCue[] {
  const spoken = stripCueTags(narration).split(/\s+/).filter(Boolean);
  const slice = durationInFrames / Math.max(1, spoken.length);
  const cues: MotionCue[] = [];
  let wordIndex = 0;
  let pending: MotionCueKind[] = [];
  const parts = narration.split(/(\[(?:stress|point|brows|pause|smile)\])/i);
  for (const part of parts) {
    const tag = part.match(/^\[(stress|point|brows|pause|smile)\]$/i);
    if (tag) {
      pending.push(tag[1].toLowerCase() as MotionCueKind);
      continue;
    }
    const words = part.split(/\s+/).filter(Boolean);
    for (const word of words) {
      const start = startFrame + Math.floor(wordIndex * slice);
      const end = Math.max(start + 1, startFrame + Math.floor((wordIndex + 1) * slice) - 1);
      for (const kind of pending) {
        cues.push({
          kind,
          startFrame: start,
          endFrame: kind === "pause" ? start + 8 : end,
          word: stripCueTags(word),
          shotId,
        });
      }
      pending = [];
      wordIndex += 1;
    }
  }
  if (pending.length > 0) {
    const start = startFrame + Math.max(0, durationInFrames - 4);
    for (const kind of pending) {
      cues.push({ kind, startFrame: start, endFrame: start + 8, word: "", shotId });
    }
  }
  return cues;
}

export function cuesForShots(shots: TvNewsShot[], _fps: number): MotionCue[] {
  void _fps;
  return shots.flatMap((shot) => cuesFromNarration(shot.narration, shot.id, shot.startFrame, shot.durationInFrames));
}

/** Snap tag cues onto the spoken word timings so a pause tag never becomes a caption word. */
export function alignCuesToWords(cues: MotionCue[], words: WordTiming[]): MotionCue[] {
  if (words.length === 0) return cues;
  return cues.map((cue) => {
    if (!cue.word) return cue;
    const target = cue.word.toLowerCase();
    let best = words[0];
    let bestScore = Number.POSITIVE_INFINITY;
    for (const word of words) {
      const distance = Math.abs(word.startFrame - cue.startFrame);
      const named = word.word.toLowerCase() === target ? 0 : 10_000;
      const score = named + distance;
      if (score < bestScore) {
        best = word;
        bestScore = score;
      }
    }
    if (!best || bestScore > 10_000 + 90) return cue;
    return { ...cue, startFrame: best.startFrame, endFrame: Math.max(best.endFrame, best.startFrame + 1) };
  });
}
