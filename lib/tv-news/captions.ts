import { stripCueTags } from "@/lib/tv-news/emphasis";
import type { TvNewsTimeline } from "@/lib/tv-news/schema";

function stamp(seconds: number): string {
  const safe = Math.max(0, seconds);
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const whole = Math.floor(safe % 60);
  const millis = Math.round((safe - Math.floor(safe)) * 1000);
  const pad = (value: number, size = 2) => String(value).padStart(size, "0");
  return `${pad(hours)}:${pad(minutes)}:${pad(whole)},${pad(millis, 3)}`;
}

export function timelineToSrt(timeline: TvNewsTimeline): string {
  const fps = timeline.fps || 30;
  const cues: Array<{ start: number; end: number; text: string }> = [];
  if (timeline.words.length > 0) {
    const group = 6;
    for (let index = 0; index < timeline.words.length; index += group) {
      const slice = timeline.words.slice(index, index + group);
      const text = stripCueTags(slice.map((word) => word.word).join(" "));
      if (!text) continue;
      cues.push({
        start: slice[0].startFrame / fps,
        end: slice[slice.length - 1].endFrame / fps,
        text,
      });
    }
  } else {
    for (const shot of timeline.shots) {
      const text = stripCueTags(shot.narration);
      if (!text) continue;
      cues.push({
        start: shot.startFrame / fps,
        end: (shot.startFrame + shot.durationInFrames) / fps,
        text,
      });
    }
  }
  return cues
    .map((cue, index) => `${index + 1}\n${stamp(cue.start)} --> ${stamp(cue.end)}\n${cue.text}\n`)
    .join("\n");
}
