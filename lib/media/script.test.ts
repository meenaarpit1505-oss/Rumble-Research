import assert from "node:assert/strict";
import test from "node:test";
import { buildCommentary, findLeaks, pickHook, scriptDuration, toSrt } from "./script";

const leaked = {
  title: "Federal funds rate history 1990 to 2026 - Forbes",
  url: "https://www.forbes.com/sites/example/rate-history",
  text: "Federal funds rate history 1990 to 2026 Forbes. The reporting points at this: federal funds rate history 1990 to 2026 forbes.",
};

test("commentary stays near three minutes and does not leak titles or publishers", () => {
  const beats = buildCommentary("federal reserve rate cut", [leaked]);
  const spoken = beats.map((beat) => beat.text).join(" ");
  assert.ok(scriptDuration(beats) >= 160 && scriptDuration(beats) <= 200);
  assert.equal(findLeaks(spoken, [leaked]).length, 0);
  assert.equal(/forbes|https?:|1990 to 2026|the reporting points at this/i.test(spoken), false);
  const srt = toSrt(beats);
  assert.equal(srt.match(/-->/g)?.length, beats.length);
  const hook = pickHook(beats);
  assert.ok(hook.start >= 0);
  assert.match(beats[0].text, /three minutes|publish today/i);
});

test("findLeaks catches raw titles, urls, and publisher names", () => {
  const leaks = findLeaks("The reporting points at this: federal funds rate history 1990 to 2026 forbes", [leaked]);
  assert.ok(leaks.length >= 2);
});
