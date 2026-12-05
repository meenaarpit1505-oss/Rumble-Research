import { fontFilter } from "@/lib/media/ffmpeg";
import { ffmpegSmoothstep } from "@/lib/tv-news/easing";
import type { NewsLayout } from "@/lib/tv-news/layout";
import type { StudioBrand } from "@/lib/tv-news/brand";
import { wordsOf } from "@/lib/tv-news/director";
import { stripCueTags } from "@/lib/tv-news/emphasis";
import type { TvNewsShot, TvNewsTimeline, WordTiming } from "@/lib/tv-news/schema";

export type GraphicsPlan = {
  captions: boolean;
  dataCard: boolean;
  quoteCard: boolean;
  transition: "fade" | "wipe" | "slide" | "flash";
};

export function graphicsPlan(shot: TvNewsShot, index: number): GraphicsPlan {
  const transition =
    shot.tag === "BREAKING" ? "flash" : index > 0 && shot.paragraphStart ? "wipe" : index > 0 ? "slide" : "fade";
  return {
    captions: Boolean(shot.narration.trim()),
    dataCard: shot.type === "DATA_CARD" && Boolean(shot.data && shot.data.points.length > 0),
    quoteCard: shot.type === "QUOTE_CARD" && Boolean(shot.quote?.text),
    transition,
  };
}

export function safeDrawText(text: string, max = 90): string {
  return text
    .replace(/[\\'%:[\] ,;]/g, " ")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function ffmpegHex(hex: string): string {
  return `0x${hex.replace("#", "")}`;
}

function draw(text: string, x: string | number, y: number, size: number, color: string, enable?: string): string {
  const body = safeDrawText(text);
  if (!body) return "";
  const gate = enable ? `:enable='${enable}'` : "";
  return `drawtext=${fontFilter()}text='${body}':fontcolor=${color}:fontsize=${size}:x=${x}:y=${y}${gate}`;
}

type LocalWord = { word: string; start: number; end: number };

function localWords(shot: TvNewsShot, timeline: TvNewsTimeline, seconds: number): LocalWord[] {
  const fps = Math.max(1, timeline.fps);
  const overlapping = timeline.words.filter((word) => {
    const start = word.startFrame / fps;
    const end = word.endFrame / fps;
    const shotStart = shot.startFrame / fps;
    const shotEnd = (shot.startFrame + shot.durationInFrames) / fps;
    return end > shotStart && start < shotEnd;
  });
  if (overlapping.length > 0) {
    const shotStart = shot.startFrame / fps;
    return overlapping.map((word: WordTiming) => ({
      word: stripCueTags(word.word),
      start: Math.max(0, word.startFrame / fps - shotStart),
      end: Math.min(seconds, Math.max(0.05, word.endFrame / fps - shotStart)),
    }));
  }
  const tokens = wordsOf(shot.narration);
  if (tokens.length === 0) return [];
  const slice = seconds / tokens.length;
  return tokens.map((word, index) => ({
    word,
    start: index * slice,
    end: (index + 1) * slice,
  }));
}

function captionFilters(shot: TvNewsShot, timeline: TvNewsTimeline, layout: NewsLayout, seconds: number, gold: string): string[] {
  const words = localWords(shot, timeline, seconds);
  if (words.length === 0) return [];
  const size = Math.max(12, Math.round(layout.captions.h * 0.34));
  const filters: string[] = [];
  const window = 3;
  for (let index = 0; index < words.length; index += window) {
    const group = words.slice(index, index + window);
    const groupStart = group[0].start.toFixed(3);
    const groupEnd = group[group.length - 1].end.toFixed(3);
    let cursor = layout.captions.x + 8;
    group.forEach((word) => {
      const label = safeDrawText(word.word, 24);
      const width = Math.max(24, Math.round(label.length * size * 0.55));
      const wordStart = word.start.toFixed(3);
      const wordEnd = word.end.toFixed(3);
      filters.push(
        draw(label, cursor, layout.captions.y + 8, size, "white", `between(t\\,${groupStart}\\,${groupEnd})`),
      );
      filters.push(
        draw(label, cursor, layout.captions.y + 8, size, gold, `between(t\\,${wordStart}\\,${wordEnd})`),
      );
      cursor += width;
    });
  }
  return filters.filter(Boolean);
}

function clockFilters(timeline: TvNewsTimeline, shot: TvNewsShot, layout: NewsLayout, seconds: number): string[] {
  const filters: string[] = [];
  const size = Math.max(10, Math.round(layout.clock.h * 0.26));
  const steps = Math.max(1, Math.ceil(seconds));
  for (let second = 0; second < steps; second += 1) {
    const when = new Date(timeline.clockEpochMs + ((shot.startFrame / Math.max(1, timeline.fps)) + second) * 1000);
    const format = (timeZone: string) => {
      try {
        return new Intl.DateTimeFormat("en-GB", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hourCycle: "h23",
          timeZone,
        }).format(when);
      } catch {
        return "--.--.--";
      }
    };
    const label = `${format("America/New_York")} ET`;
    const lower = `${format("Asia/Kolkata")} IST`;
    const start = second.toFixed(3);
    const end = (second + 1).toFixed(3);
    filters.push(draw(label, layout.clock.x + 8, layout.clock.y + 6, size, "white", `between(t\\,${start}\\,${end})`));
    filters.push(
      draw(lower, layout.clock.x + 8, layout.clock.y + Math.round(layout.clock.h * 0.48), size, "white", `between(t\\,${start}\\,${end})`),
    );
  }
  return filters.filter(Boolean);
}

function dataFilters(shot: TvNewsShot, layout: NewsLayout, brand: StudioBrand): string[] {
  if (shot.type !== "DATA_CARD" || !shot.data) return [];
  const points = shot.data.points.slice(0, 4);
  const max = Math.max(...points.map((point) => Math.abs(point.value)), 1);
  const accent = ffmpegHex(brand.accent);
  const ink = ffmpegHex(brand.ink);
  const filters: string[] = [];
  const title = safeDrawText(shot.data.label || shot.headline, 48);
  if (title) filters.push(draw(title, layout.videoWall.x + 16, layout.videoWall.y + 12, Math.max(16, Math.round(layout.height * 0.035)), ink));
  if (shot.data.kind === "bignum") {
    const raw = safeDrawText(points[0]?.raw || "", 16);
    filters.push(draw(raw, layout.videoWall.x + 24, layout.videoWall.y + Math.round(layout.videoWall.h * 0.36), Math.max(36, Math.round(layout.height * 0.12)), accent));
    return filters.filter(Boolean);
  }
  points.forEach((point, index) => {
    const y = layout.videoWall.y + 56 + index * Math.max(28, Math.round(layout.videoWall.h * 0.12));
    const full = Math.max(12, Math.round(layout.videoWall.w * 0.62 * (Math.abs(point.value) / max)));
    const grow = shot.data?.kind === "line" ? `min(1\\,${index + 1}*0.22)` : "min(1\\,t/1.15)";
    filters.push(draw(point.raw, layout.videoWall.x + 16, y - 4, Math.max(12, Math.round(layout.height * 0.028)), "white"));
    filters.push(
      `drawbox=x=${layout.videoWall.x + 120}:y=${y}:w='min(${full}\\,${full}*${grow})':h=${Math.max(10, Math.round(layout.height * 0.02))}:color=${accent}:t=fill`,
    );
  });
  if (shot.data.sourceUrl) {
    filters.push(
      draw(shot.data.sourceUrl, layout.videoWall.x + 16, layout.videoWall.y + layout.videoWall.h - 28, Math.max(10, Math.round(layout.height * 0.02)), ffmpegHex(brand.muted)),
    );
  }
  return filters.filter(Boolean);
}

export function shotGraphicsFilter(input: {
  shot: TvNewsShot;
  timeline: TvNewsTimeline;
  layout: NewsLayout;
  brand: StudioBrand;
  seconds: number;
}): string {
  const { shot, timeline, layout, brand, seconds } = input;
  const accent = ffmpegHex(shot.tag === "BREAKING" || shot.tag === "LIVE" || shot.tag === "EXCLUSIVE" ? brand.danger : brand.accent);
  const ink = ffmpegHex(brand.ink);
  const gold = ffmpegHex(brand.gold);
  const parts: string[] = [];
  if (shot.tag) {
    const slide = `'${layout.tag.x}-(1-min(1\\,t/0.35))*${Math.round(layout.tag.w * 0.85)}'`;
    parts.push(`drawbox=x=${slide}:y=${layout.tag.y}:w=${layout.tag.w}:h=${layout.tag.h}:color=${accent}:t=fill`);
    parts.push(draw(shot.tag, slide, layout.tag.y + Math.round(layout.tag.h * 0.22), Math.max(12, Math.round(layout.tag.h * 0.42)), "white"));
  }
  parts.push(`drawbox=x=${layout.bug.x}:y=${layout.bug.y}:w=${layout.bug.w}:h=${layout.bug.h}:color=${gold}:t=fill`);
  parts.push(
    draw("HEARTLAND REPORT", layout.bug.x + 10, layout.bug.y + Math.round(layout.bug.h * 0.28), Math.max(11, Math.round(layout.bug.h * 0.32)), "0x071426"),
  );
  parts.push(
    `drawbox=x='${layout.bug.x}+mod(t*${Math.max(40, layout.bug.w)}\\,${Math.max(1, layout.bug.w - 8)})':y=${layout.bug.y}:w=14:h=${layout.bug.h}:color=white@0.55:t=fill:enable='lt(mod(t\\,8)\\,0.35)'`,
  );
  if (shot.nameStrap) {
    parts.push(`drawbox=x=${layout.nameStrap.x}:y=${layout.nameStrap.y}:w=${layout.nameStrap.w}:h=${layout.nameStrap.h}:color=${gold}:t=fill`);
    parts.push(
      draw(
        `${timeline.anchorName} | Heartland Report`,
        layout.nameStrap.x + 10,
        layout.nameStrap.y + Math.round(layout.nameStrap.h * 0.22),
        Math.max(11, Math.round(layout.nameStrap.h * 0.42)),
        "0x071426",
      ),
    );
  }
  const lowerX = `'${layout.lowerThird.x}-${layout.lowerThird.w}*(1-min(1\\,t/0.42))*(1-min(1\\,t/0.42))'`;
  parts.push(`drawbox=x=${lowerX}:y=${layout.lowerThird.y}:w=${layout.lowerThird.w}:h=${layout.lowerThird.h}:color=${ffmpegHex(brand.ticker)}@0.92:t=fill`);
  parts.push(
    draw(shot.headline || "Heartland Report", layout.lowerThird.x + 16, layout.lowerThird.y + 8, Math.max(14, Math.round(layout.lowerThird.h * 0.26)), ink, "gte(t\\,0.12)"),
  );
  parts.push(
    draw(
      shot.subhead || "Heartland Report",
      layout.lowerThird.x + 16,
      layout.lowerThird.y + Math.round(layout.lowerThird.h * 0.52),
      Math.max(11, Math.round(layout.lowerThird.h * 0.18)),
      gold,
      "gte(t\\,0.18)",
    ),
  );
  if (shot.type === "QUOTE_CARD" && shot.quote) {
    parts.push(draw(shot.quote.text, layout.videoWall.x + 20, layout.videoWall.y + 40, Math.max(18, Math.round(layout.height * 0.045)), ink));
    parts.push(
      draw(
        `${shot.quote.speaker} ${shot.quote.source}`.trim(),
        layout.videoWall.x + 20,
        layout.videoWall.y + Math.round(layout.videoWall.h * 0.72),
        Math.max(12, Math.round(layout.height * 0.028)),
        gold,
      ),
    );
  }
  parts.push(...dataFilters(shot, layout, brand));
  if (timeline.captionsEnabled) parts.push(...captionFilters(shot, timeline, layout, seconds, gold));
  const credit = shot.visual?.requiresCredit ? shot.visual.attribution || shot.visual.author : "";
  if (credit) parts.push(draw(credit, 12, layout.ticker.y - Math.max(16, Math.round(layout.ticker.h * 0.4)), Math.max(10, Math.round(layout.ticker.h * 0.28)), gold));
  parts.push(`drawbox=x=${layout.ticker.x}:y=${layout.ticker.y}:w=${layout.ticker.w}:h=${layout.ticker.h}:color=black@0.72:t=fill`);
  const crawl = safeDrawText(`${shot.headline}   FOLLOW ON RUMBLE`, 80);
  if (crawl) {
    parts.push(
      `drawtext=${fontFilter()}text='${crawl}':fontcolor=white:fontsize=${Math.max(11, Math.round(layout.ticker.h * 0.3))}:y=${layout.ticker.y + 8}:x='w-mod(t*40\\,w+tw)'`,
    );
  }
  parts.push(`drawbox=x=${layout.clock.x}:y=${layout.clock.y}:w=${layout.clock.w}:h=${layout.clock.h}:color=${ffmpegHex(brand.danger)}:t=fill`);
  parts.push(...clockFilters(timeline, shot, layout, seconds));
  return parts.filter(Boolean).join(",");
}

export function shotTransitionFilter(shot: TvNewsShot, index: number, brand: StudioBrand): string {
  const plan = graphicsPlan(shot, index);
  const gold = ffmpegHex(brand.gold);
  const wall = ffmpegHex(brand.wall);
  if (plan.transition === "flash") {
    return `fade=t=in:st=0:d=0.08:color=white,drawbox=x='min(iw-20\\,t/0.32*iw)':y=0:w=24:h=ih:color=${gold}@0.9:t=fill:enable='lt(t\\,0.32)'`;
  }
  if (plan.transition === "wipe") {
    return `fade=t=in:st=0:d=0.22:color=${wall},drawbox=x='min(iw-20\\,t/0.35*iw)':y=0:w=28:h=ih:color=${gold}@0.92:t=fill:enable='lt(t\\,0.35)'`;
  }
  if (plan.transition === "slide") {
    return `pad=iw+48:ih:48:0:color=${wall},crop=iw-48:ih:x='max(0\\,48*(1-min(1\\,t/0.3)))':y=0`;
  }
  return `fade=t=in:st=0:d=0.18:color=${wall}`;
}

export function easedKenBurnsX(seconds: number): string {
  return `'(in_w-out_w)*${ffmpegSmoothstep(seconds)}'`;
}
