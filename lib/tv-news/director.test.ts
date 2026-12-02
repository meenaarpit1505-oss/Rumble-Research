import assert from "node:assert/strict";
import test from "node:test";
import { auditTimeline, directScript, maxShotSeconds, reorderShots, setShotType, wordsOf } from "@/lib/tv-news/director";
import { blinkFrames, blinkGapsSeconds, breathScale, rmsEnvelope } from "@/lib/tv-news/motion";
import { bedDuckLinear, voiceBedFilter, BED_DUCK_DB, MASTER_LUFS } from "@/lib/tv-news/audio-graph";
import { captionsClearOfGraphics, compositeSteps, layoutFor } from "@/lib/tv-news/layout";
import { isAnchorShot } from "@/lib/tv-news/schema";
import { SAMPLE_30_SCRIPT, trumpCareAcceptanceScript } from "@/lib/tv-news/sample-script";

test("auto-director keeps every shot at or under 8 seconds and alternates the anchor", () => {
  const timeline = directScript(trumpCareAcceptanceScript(), { nowMs: 1_700_000_000_000 });
  const audit = auditTimeline(timeline);
  assert.ok(audit.maxShotSeconds <= 8, `max shot ${audit.maxShotSeconds}`);
  assert.ok(audit.maxShotSeconds <= 6.05, `auto rhythm ${audit.maxShotSeconds}`);
  assert.ok(audit.brollRatio >= 0.4, `b-roll ratio ${audit.brollRatio}`);
  assert.equal(audit.anchorBehindDesk, true);
  assert.equal(audit.captionsClear, true);
  assert.ok(timeline.durationInFrames / timeline.fps >= 300, "acceptance script should run several minutes");

  const anchors = timeline.shots.filter((shot) => isAnchorShot(shot.type));
  assert.ok(anchors.length >= 3);
  for (let index = 1; index < anchors.length; index += 1) {
    assert.notEqual(anchors[index].type, anchors[index - 1].type);
  }
  assert.equal(anchors[0].scale, 1);
  assert.ok(anchors.some((shot) => shot.scale === 1.25));
  assert.ok(anchors.some((shot) => shot.scale === 1.6));
  assert.ok(timeline.shots.some((shot) => shot.nameStrap));
});

test("quote and data cards copy only figures and quotations that are in the script", () => {
  const script = trumpCareAcceptanceScript();
  const timeline = directScript(script, {
    sources: [{ url: "https://example.com/cbo-report", title: "Committee report" }],
  });
  const quotes = timeline.shots.filter((shot) => shot.type === "QUOTE_CARD");
  const data = timeline.shots.filter((shot) => shot.type === "DATA_CARD");
  assert.ok(quotes.length > 0);
  assert.ok(data.length > 0);
  for (const shot of quotes) {
    assert.ok(shot.quote);
    assert.ok(script.includes(shot.quote.text), shot.quote.text);
  }
  for (const shot of data) {
    assert.ok(shot.data);
    for (const point of shot.data.points) {
      assert.ok(script.includes(point.raw), point.raw);
    }
  }
  const bare = directScript("The evening desk is open. We will not invent a figure tonight.");
  assert.equal(bare.shots.some((shot) => shot.type === "DATA_CARD"), false);
});

test("manual reorder and shot-type edits stay inside the schema cap", () => {
  const timeline = directScript(SAMPLE_30_SCRIPT, { preset: "heartland-desk", nowMs: 10 });
  const moved = reorderShots(timeline, 3, 1);
  assert.equal(moved.manual, true);
  assert.ok(maxShotSeconds(moved) <= 8);
  const target = moved.shots.find((shot) => isAnchorShot(shot.type));
  assert.ok(target);
  const swapped = setShotType(moved, target.id, "FULLSCREEN_BROLL");
  const edited = swapped.shots.find((shot) => shot.id === target.id || shot.id.startsWith(`${target.id}-c`));
  assert.ok(edited);
  assert.equal(edited.type, "FULLSCREEN_BROLL");
  assert.equal(edited.deskInFront, false);
  assert.ok(maxShotSeconds(swapped) <= 8);
});

test("layout keeps captions off the lower third, and the desk paints after the avatar", () => {
  for (const size of [
    [1920, 1080],
    [640, 360],
  ] as const) {
    assert.equal(captionsClearOfGraphics(layoutFor(size[0], size[1])), true);
  }
  const steps = compositeSteps();
  assert.ok(steps.indexOf("avatar") < steps.indexOf("desk"));
  assert.ok(steps.indexOf("desk") < steps.indexOf("captions"));
});

test("Tier A motion stays in range and blinks every 3 to 6 seconds", () => {
  const samples = new Array(24_000).fill(0).map((_, index) => Math.round(Math.sin(index / 12) * 8000));
  const envelope = rmsEnvelope(samples, 24_000, 30);
  assert.ok(envelope.length >= 29 && envelope.length <= 31);
  assert.ok(envelope.every((value) => value >= 0 && value <= 1));
  const blinks = blinkFrames(30 * 30, 30);
  const gaps = blinkGapsSeconds(blinks, 30);
  assert.ok(gaps.length >= 4);
  assert.ok(gaps.every((gap) => gap >= 3 && gap <= 6.05));
  assert.ok(Math.abs(breathScale(0, 30) - 1) < 0.006);
});

test("voice bed ducks 24 dB and the master targets -14 LUFS", () => {
  const linear = bedDuckLinear();
  assert.ok(Math.abs(linear - 10 ** (-BED_DUCK_DB / 20)) < 1e-9);
  const filter = voiceBedFilter();
  assert.match(filter, new RegExp(`volume=${linear.toFixed(5)}`));
  assert.match(filter, new RegExp(`loudnorm=I=${MASTER_LUFS}`));
  assert.ok(wordsOf("one two").length === 2);
});
