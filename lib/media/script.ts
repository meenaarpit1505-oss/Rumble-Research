export type ScriptBeat = {
  text: string;
  seconds: number;
};

export type SourceArticle = {
  title: string;
  url: string;
  text: string;
};

const TARGET_SECONDS = 180;

const PUBLISHERS =
  /\b(forbes|reuters|bloomberg|cnbc|yahoo|axios|politico|associated press|the new york times|new york times|bbc|cnn|wsj|wall street journal|financial times|business insider|marketwatch|investopedia|wikipedia)\b/i;

export function findLeaks(text: string, sources: Array<{ title?: string; url?: string }> = []): string[] {
  const leaks: string[] = [];
  const lower = text.toLowerCase();
  if (/https?:\/\/|www\./i.test(text)) leaks.push("url");
  if (PUBLISHERS.test(text)) leaks.push("publisher");
  if (/the reporting points at this/i.test(text)) leaks.push("raw paraphrase");
  if (/\b(19|20)\d{2}\s+to\s+(19|20)\d{2}\b/.test(lower)) leaks.push("title date range");
  for (const source of sources) {
    const title = (source.title ?? "")
      .toLowerCase()
      .split(/\s+[-|]\s+/)[0]
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const words = title.split(" ").filter((word) => word.length > 3);
    for (let index = 0; index <= words.length - 4; index += 1) {
      const phrase = words.slice(index, index + 4).join(" ");
      if (phrase.length > 12 && lower.includes(phrase)) leaks.push(phrase);
    }
    if (source.url && lower.includes(source.url.toLowerCase())) leaks.push("source url");
  }
  return leaks;
}

export function cleanSpoken(text: string, sources: Array<{ title?: string; url?: string }> = []): string {
  let next = text.replace(/\s+/g, " ").trim();
  next = next.replace(/https?:\/\/\S+/gi, "");
  next = next.replace(/\bwww\.\S+/gi, "");
  next = next.replace(PUBLISHERS, "");
  next = next.replace(/\b(19|20)\d{2}\s+to\s+(19|20)\d{2}\b/gi, "over recent years");
  next = next.replace(/\s+[-|]\s+[A-Z][\w .]+$/g, "");
  for (const source of sources) {
    if (!source.title) continue;
    const title = source.title.split(/\s+[-|]\s+/)[0]?.trim();
    if (title && title.length > 8) {
      next = next.replace(new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "ig"), "");
    }
  }
  next = next.replace(/\s+/g, " ").replace(/\s+([,.!?])/g, "$1").trim();
  if (!/[.!?]$/.test(next)) next = `${next}.`;
  return next;
}

function spokenFact(article: SourceArticle): string | null {
  const body = cleanSpoken(article.text.replace(article.title, " "), [article]);
  const sentences = body
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.split(/\s+/).length >= 8 && sentence.split(/\s+/).length <= 26);
  return sentences.find((sentence) => findLeaks(sentence, [article]).length === 0) ?? null;
}

function safeBeat(keyword: string, purpose: string): string {
  const topic = keyword.trim();
  const lines: Record<string, string> = {
    hook: `If you only have three minutes, here is the part of ${topic} that actually changes what you should publish today.`,
    stakes: `People are sharing the headline. The useful question is who gains, who pays, and what is still unconfirmed.`,
    read: `I would not read a wire story out loud. I would say what changed, in one plain sentence, and then say what I think it means.`,
    side: `My read is simple. ${topic} is moving because the incentives moved. A clip going around is not the same thing as a new fact.`,
    viewer: `The person who clicks already knows the headline. They stay when you tell them what you checked and what you still doubt.`,
    close: `If you film this today, end on one question. What would have to happen tomorrow for you to change your mind about ${topic}?`,
  };
  return lines[purpose] ?? lines.hook;
}

export function buildCommentary(keyword: string, articles: SourceArticle[]): ScriptBeat[] {
  const facts = articles.map((article) => spokenFact(article)).filter((fact): fact is string => Boolean(fact));
  const drafts = [
    safeBeat(keyword, "hook"),
    facts[0] ? `Here is the concrete piece I can stand behind. ${facts[0]}` : safeBeat(keyword, "stakes"),
    facts[1] ? `A second account adds this. ${facts[1]}` : safeBeat(keyword, "read"),
    facts[2] ? `And a third account says this. ${facts[2]}` : `Where the accounts disagree, say so. Do not smooth it into a cleaner story than you have.`,
    safeBeat(keyword, "side"),
    safeBeat(keyword, "viewer"),
    safeBeat(keyword, "close"),
    `That is the commentary. The facts are the ones I just named. The judgment is mine, and you can disagree with it in the comments.`,
  ];
  const beats = drafts.map((text) => {
    const spoken = cleanSpoken(text, articles);
    const leaks = findLeaks(spoken, articles);
    const safe = leaks.length === 0 ? spoken : cleanSpoken(safeBeat(keyword, "read"), []);
    const words = safe.split(/\s+/).length;
    return { text: safe, seconds: Math.max(12, Math.round(words / 2.3)) };
  });
  const total = scriptDuration(beats);
  const scale = TARGET_SECONDS / total;
  return beats.map((beat) => ({ ...beat, seconds: Math.max(8, Math.round(beat.seconds * scale)) }));
}

export function beatsFromPlainText(text: string, keyword: string): ScriptBeat[] {
  const chunks = text
    .split(/\n+/)
    .map((line) => cleanSpoken(line, []))
    .filter((line) => line.split(/\s+/).length > 3);
  const source = chunks.length > 0 ? chunks : [safeBeat(keyword, "hook")];
  return source.map((line) => ({
    text: findLeaks(line).length === 0 ? line : safeBeat(keyword, "read"),
    seconds: Math.max(8, Math.round(line.split(/\s+/).length / 2.3)),
  }));
}

export function scriptDuration(beats: ScriptBeat[]): number {
  return beats.reduce((sum, beat) => sum + beat.seconds, 0);
}

export function alignBeatsToDuration(beats: ScriptBeat[], duration: number): ScriptBeat[] {
  const current = scriptDuration(beats);
  if (current <= 0 || duration <= 0) return beats;
  const scale = duration / current;
  return beats.map((beat) => ({ ...beat, seconds: Math.max(1, beat.seconds * scale) }));
}

export function sliceSrt(beats: ScriptBeat[], start: number, duration: number): string {
  const windowEnd = start + duration;
  let cursor = 0;
  const sliced: ScriptBeat[] = [];
  for (const beat of beats) {
    const beatEnd = cursor + beat.seconds;
    const overlapStart = Math.max(cursor, start);
    const overlapEnd = Math.min(beatEnd, windowEnd);
    if (overlapEnd - overlapStart > 0.2) sliced.push({ text: wrapCaption(beat.text), seconds: overlapEnd - overlapStart });
    cursor = beatEnd;
  }
  return toSrt(sliced);
}

function wrapCaption(text: string): string {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (next.length > 32 && line) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines.slice(0, 3).join("\n");
}

export function toSrt(beats: ScriptBeat[]): string {
  let cursor = 0;
  return beats
    .map((beat, index) => {
      const start = cursor;
      const end = cursor + beat.seconds;
      cursor = end;
      return `${index + 1}\n${stamp(start)} --> ${stamp(end)}\n${wrapCaption(beat.text)}\n`;
    })
    .join("\n");
}

function stamp(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const ms = Math.min(999, Math.round((seconds - whole) * 1000));
  const hh = String(Math.floor(whole / 3600)).padStart(2, "0");
  const mm = String(Math.floor((whole % 3600) / 60)).padStart(2, "0");
  const ss = String(whole % 60).padStart(2, "0");
  return `${hh}:${mm}:${ss},${String(ms).padStart(3, "0")}`;
}

export function hookScore(text: string): number {
  let score = 0;
  if (text.includes("?")) score += 3;
  if (/\b(you|why|what|how|today|publish)\b/i.test(text)) score += 2;
  if (text.length < 180) score += 1;
  return score;
}

export function pickHook(beats: ScriptBeat[]): { index: number; start: number; label: string } {
  let cursor = 0;
  let bestIndex = 0;
  let bestScore = -1;
  let bestStart = 0;
  beats.forEach((beat, index) => {
    const score = hookScore(beat.text) + (index === 0 ? 2 : 0);
    if (score > bestScore) {
      bestScore = score;
      bestIndex = index;
      bestStart = cursor;
    }
    cursor += beat.seconds;
  });
  const start = Math.max(0, Math.min(bestStart, Math.max(0, scriptDuration(beats) - 45)));
  return { index: bestIndex, start, label: beats[bestIndex]?.text.slice(0, 90) ?? "Opening hook" };
}

export function packageCopy(keyword: string, beats: ScriptBeat[]) {
  const topic = keyword.trim();
  const description = [
    beats[0]?.text ?? `A short commentary on ${topic}.`,
    "I name what changed, what is still unconfirmed, and the question I would ask before filming a follow-up.",
    "This is original commentary. It is not a reading of someone else's article.",
  ].join("\n\n");
  const tags = [...new Set(topic.toLowerCase().split(/\s+/).filter((word) => word.length > 2).concat(["commentary", "news", "rumble"]))].slice(0, 8);
  return { description, tags };
}
