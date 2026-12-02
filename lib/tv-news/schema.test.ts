import assert from "node:assert/strict";
import test from "node:test";
import { directScript, enforceShotCap } from "@/lib/tv-news/director";
import { parseTvNewsTimeline, safeParseTvNewsTimeline } from "@/lib/tv-news/schema";
import { SAMPLE_30_SCRIPT } from "@/lib/tv-news/sample-script";

test("TV News timeline schema accepts a directed show and rejects an 8 second overrun", () => {
  const timeline = directScript(SAMPLE_30_SCRIPT, { preset: "heartland-night", nowMs: 20 });
  const parsed = parseTvNewsTimeline(timeline);
  assert.equal(parsed.format, "tv-news");
  assert.equal(parsed.preset, "heartland-night");
  assert.equal(parsed.width, 1920);
  assert.equal(parsed.height, 1080);
  assert.equal(parsed.fps, 30);
  assert.ok(parsed.shots.some((shot) => shot.type === "COLD_OPEN"));
  assert.ok(parsed.shots.some((shot) => shot.type === "OUTRO"));

  const broken = {
    ...parsed,
    shots: parsed.shots.map((shot, index) => (index === 2 ? { ...shot, durationInFrames: 30 * 9 } : shot)),
  };
  const rejected = safeParseTvNewsTimeline(broken);
  assert.equal(rejected.success, false);

  const repaired = enforceShotCap(broken.shots, parsed.fps);
  const again = parseTvNewsTimeline({
    ...parsed,
    shots: repaired,
    durationInFrames: repaired.reduce((sum, shot) => sum + shot.durationInFrames, 0),
  });
  assert.ok(again.shots.every((shot) => shot.durationInFrames <= 8 * again.fps));
});
