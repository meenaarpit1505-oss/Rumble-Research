import { isCardShot, type TvNewsTimeline } from "@/lib/tv-news/schema";
import { safetyFlags } from "@/lib/tv-news/grounding";
import { wordsOf } from "@/lib/tv-news/director";

export type ShortClip = {
  startFrame: number;
  endFrame: number;
  score: number;
  reason: string;
  title: string;
  description: string;
  tags: string[];
  hook: string;
  blocked: boolean;
};

const HOOK = /\b(breaking|exclusive|secret|finally|admits|just|now|why|how|what|here's|here is)\b/i;

function narrationBetween(timeline: TvNewsTimeline, start: number, end: number): string {
  return timeline.shots
    .filter((shot) => {
      const shotEnd = shot.startFrame + shot.durationInFrames;
      return Math.min(shotEnd, end) - Math.max(shot.startFrame, start) > 0;
    })
    .map((shot) => shot.narration.trim())
    .filter(Boolean)
    .join(" ");
}

export function scoreWindow(timeline: TvNewsTimeline, start: number, end: number, llmScore?: number): { score: number; reason: string } {
  const text = narrationBetween(timeline, start, end);
  let score = 0;
  const reasons: string[] = [];
  const hooks = text.match(HOOK);
  if (hooks) {
    score += 25;
    reasons.push("hook words");
  }
  if (/\d/.test(text)) {
    score += 20;
    reasons.push("a number");
  }
  if (/[“"][^”"]+[”"]/.test(text)) {
    score += 20;
    reasons.push("a quote");
  }
  const sentences = text.split(/(?<=[.!?])\s+/).filter(Boolean);
  const complete = sentences.filter((sentence) => /[.!?]$/.test(sentence)).length;
  if (sentences.length > 0 && complete === sentences.length) {
    score += 15;
    reasons.push("complete sentences");
  } else if (complete > 0) {
    score += 8;
    reasons.push("some complete sentences");
  }
  for (const shot of timeline.shots) {
    const shotEnd = shot.startFrame + shot.durationInFrames;
    const overlap = Math.max(0, Math.min(shotEnd, end) - Math.max(shot.startFrame, start));
    if (overlap > 0 && isCardShot(shot.type)) {
      score += 10;
      reasons.push(shot.type.toLowerCase());
      break;
    }
  }
  if (typeof llmScore === "number" && Number.isFinite(llmScore)) {
    score += Math.max(0, Math.min(30, llmScore));
    reasons.push("model virality rating");
  }
  return { score, reason: reasons.join(", ") || "spoken stretch" };
}

export function pickShortClips(timeline: TvNewsTimeline, llmScores?: number[]): ShortClip[] {
  const fps = Math.max(1, timeline.fps);
  const total = timeline.durationInFrames;
  const totalSeconds = total / fps;
  if (totalSeconds < 8) return [];
  const windowSeconds = totalSeconds < 30 ? totalSeconds : Math.min(60, Math.max(30, Math.min(45, totalSeconds)));
  const windowFrames = Math.max(1, Math.round(windowSeconds * fps));
  const starts: number[] = [];
  if (total <= windowFrames) {
    starts.push(0);
  } else {
    const slots = 8;
    for (let index = 0; index < slots; index += 1) {
      const start = Math.round((index / slots) * Math.max(0, total - windowFrames));
      if (!starts.includes(start)) starts.push(start);
    }
  }
  const ranked = starts.map((start, index) => {
    const end = Math.min(total, start + windowFrames);
    const scored = scoreWindow(timeline, start, end, llmScores?.[index]);
    const text = narrationBetween(timeline, start, end);
    const flags = safetyFlags(text);
    const hookWords = wordsOf(text).slice(0, 6).join(" ");
    const hook = hookWords || "Heartland Report";
    return {
      startFrame: start,
      endFrame: end,
      score: flags.length > 0 ? 0 : scored.score,
      reason: flags.length > 0 ? `Blocked by safety check: ${flags.join(", ")}` : scored.reason,
      title: hook.slice(0, 80),
      description: `${text.slice(0, 280)}\n\nFull video on my channel.\n\n${timeline.sources.map((source) => source.url).join("\n")}`.trim(),
      tags: ["HeartlandReport", "news", ...wordsOf(hook).slice(0, 3)],
      hook,
      blocked: flags.length > 0,
    } satisfies ShortClip;
  });
  ranked.sort((a, b) => b.score - a.score);
  const picked: ShortClip[] = [];
  for (const clip of ranked) {
    if (clip.blocked) continue;
    const overlaps = picked.some((item) => Math.abs(item.startFrame - clip.startFrame) < windowFrames * 0.45);
    if (overlaps && total > windowFrames) continue;
    picked.push(clip);
    if (picked.length >= 3) break;
  }
  if (picked.length === 0 && ranked[0]) picked.push({ ...ranked[0], blocked: ranked[0].blocked });
  if (picked.length < 3 && total > windowFrames) {
    const step = Math.max(1, Math.floor((total - windowFrames) / 3));
    for (let index = 0; picked.length < 3 && index < 3; index += 1) {
      const start = Math.min(total - windowFrames, index * step);
      if (picked.some((item) => item.startFrame === start)) continue;
      const scored = scoreWindow(timeline, start, start + windowFrames);
      const text = narrationBetween(timeline, start, start + windowFrames);
      picked.push({
        startFrame: start,
        endFrame: start + windowFrames,
        score: scored.score,
        reason: scored.reason,
        title: wordsOf(text).slice(0, 6).join(" ").slice(0, 80) || "Heartland Report",
        description: `${text.slice(0, 280)}\n\nFull video on my channel.`.trim(),
        tags: ["HeartlandReport", "news"],
        hook: wordsOf(text).slice(0, 5).join(" ") || "Heartland Report",
        blocked: safetyFlags(text).length > 0,
      });
    }
  }
  return picked.filter((clip) => !clip.blocked).slice(0, 3);
}
