import assert from "node:assert/strict";
import test from "node:test";
import { scanScriptText } from "@/lib/risk/script-scan";

test("a clean news script passes the script text scan", () => {
  const r = scanScriptText({ title: "What the plan does", script: "The proposal would change premiums for some families. Sources are shown on screen." });
  assert.equal(r.blocked, false);
  assert.ok(r.score >= 85);
});

test("solicitation and heavy profanity in the script lower the score", () => {
  const dirty = "fuck shit fuck shit fuck shit damn. Send me crypto, DM me on telegram t.me/abc to get rich.";
  const r = scanScriptText({ title: "x", script: dirty });
  assert.ok(r.flags.length > 0);
  assert.ok(r.score < 100);
});
