import assert from "node:assert/strict";
import test from "node:test";
import { estimateWordTimings } from "@/lib/video/providers/whisper";
import { buildLocalStoryboard } from "@/lib/video/storyboard";
import {
  findActiveCaptionPhrase,
  findSceneAtFrame,
  groupWordsIntoPhrases,
  normalizeTimeline,
  recomputeSceneFrames,
  secondsToFrames,
  TimelineSchema,
} from "@/lib/video/timeline";

test("TimelineSchema validates valid 1080p timelines and rejects invalid frame ranges", () => {
  const story = buildLocalStoryboard({
    script:
      "First sentence introduces the architecture. Second sentence walks through the worker benchmarks. Third sentence closes with the Rumble call to action.",
  });

  const parsed = TimelineSchema.safeParse(story.timeline);
  assert.equal(parsed.success, true);
  assert.equal(story.timeline.width, 1920);
  assert.equal(story.timeline.height, 1080);
  assert.equal(story.timeline.fps, 30);

  const invalidWord = TimelineSchema.safeParse({
    ...story.timeline,
    words: [{ word: "broken", startFrame: 50, endFrame: 20 }],
  });
  assert.equal(invalidWord.success, false);
});

test("buildLocalStoryboard assigns hero for intro/outro, pip in between, and round-robins images", () => {
  const backgrounds = [
    { id: "bg-1", src: "/video-demo/slide-1-architecture.svg", label: "Arch", order: 0 },
    { id: "bg-2", src: "/video-demo/slide-2-benchmarks.svg", label: "Bench", order: 1 },
  ];

  const result = buildLocalStoryboard({
    script: [
      "Welcome to our deep dive on local video pipelines.",
      "Here we inspect the worker queue and FFmpeg chromakey process.",
      "Next we measure memory usage and frame latency across scenes.",
      "Thanks for watching, subscribe on Rumble for the next benchmark.",
    ].join("\n\n"),
    backgrounds,
  });

  assert.equal(result.fallbackUsed, true);
  assert.equal(result.timeline.scenes.length, 4);
  assert.equal(result.timeline.scenes[0].avatarLayout, "hero");
  assert.equal(result.timeline.scenes[1].avatarLayout, "pip");
  assert.equal(result.timeline.scenes[2].avatarLayout, "pip");
  assert.equal(result.timeline.scenes[3].avatarLayout, "hero");

  // Round-robin background assignment
  assert.equal(result.timeline.scenes[0].imageId, "bg-1");
  assert.equal(result.timeline.scenes[1].imageId, "bg-2");
  assert.equal(result.timeline.scenes[2].imageId, "bg-1");
  assert.equal(result.timeline.scenes[3].imageId, "bg-2");

  // Follow-up chat instruction edits existing storyboard without restarting
  const edited = buildLocalStoryboard({
    script: result.script,
    instruction: "Make scene 2 hero layout, move PiP to bottom-left rounded, and turn captions off",
    existingTimeline: result.timeline,
    backgrounds,
  });

  assert.equal(edited.timeline.scenes.length, 4);
  assert.equal(edited.timeline.scenes[1].avatarLayout, "hero");
  assert.equal(edited.timeline.scenes[2].pipCorner, "bottom-left");
  assert.equal(edited.timeline.scenes[2].pipShape, "rounded");
  assert.equal(edited.timeline.captionStyle.enabled, false);
});

test("estimateWordTimings produces monotonic word timings within total audio frames", () => {
  const script = "Local rendering with Remotion is fast, deterministic, and completely free.";
  const durationSeconds = 6;
  const fps = 30;
  const totalFrames = secondsToFrames(durationSeconds, fps);
  const words = estimateWordTimings(script, durationSeconds, fps);

  assert.equal(words.length, 10);
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i];
    assert.ok(w.startFrame >= 0, `word ${i} startFrame >= 0`);
    assert.ok(w.endFrame > w.startFrame, `word ${i} endFrame > startFrame`);
    assert.ok(w.endFrame <= totalFrames, `word ${i} endFrame <= totalFrames`);
    if (i > 0) {
      assert.ok(
        w.startFrame >= words[i - 1].endFrame,
        `word ${i} starts at or after previous word endFrame`,
      );
    }
  }
});

test("recomputeSceneFrames and findSceneAtFrame maintain contiguous frame math", () => {
  const base = buildLocalStoryboard({
    script: "Scene one text.\n\nScene two text.\n\nScene three text.",
  }).timeline;

  const { scenes, durationInFrames } = recomputeSceneFrames([
    { ...base.scenes[0], durationInFrames: 90 },
    { ...base.scenes[1], durationInFrames: 120 },
    { ...base.scenes[2], durationInFrames: 60 },
  ]);

  assert.equal(durationInFrames, 270);
  assert.equal(scenes[0].startFrame, 0);
  assert.equal(scenes[1].startFrame, 90);
  assert.equal(scenes[2].startFrame, 210);

  const normalized = normalizeTimeline({
    ...base,
    durationInFrames: 100,
    audio: { src: null, durationInFrames: 270, kind: "mock" },
    scenes,
  });
  assert.equal(normalized.durationInFrames, 270);

  const atFrame100 = findSceneAtFrame(scenes, 100);
  assert.equal(atFrame100.currentIndex, 1);
  assert.equal(atFrame100.localFrame, 10);
  assert.equal(atFrame100.previous?.id, scenes[0].id);
});

test("groupWordsIntoPhrases and findActiveCaptionPhrase group and highlight active words", () => {
  const words = estimateWordTimings(
    "One two three four five six seven eight nine ten eleven.",
    8,
    30,
  );
  const phrases = groupWordsIntoPhrases(words, 4);

  assert.ok(phrases.length >= 3);
  assert.ok(phrases.every((p) => p.words.length <= 4));

  const targetWord = phrases[1].words[2];
  const midFrame = Math.floor((targetWord.startFrame + targetWord.endFrame) / 2);
  const active = findActiveCaptionPhrase(phrases, midFrame);

  assert.ok(active !== null);
  assert.equal(active.phrase.index, 1);
  assert.equal(active.activeWordIndex, 2);
});
