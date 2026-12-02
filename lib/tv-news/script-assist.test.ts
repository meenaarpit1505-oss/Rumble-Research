import assert from "node:assert/strict";
import test from "node:test";
import { inventedFacts, localScriptAssist } from "@/lib/tv-news/script-assist";

test("script assist refuses to invent numbers or quotations", () => {
  const refused = localScriptAssist({ topic: "the health bill" });
  assert.match(refused.script, /will not invent/);
  assert.equal(inventedFacts(refused.script, "the health bill"), false);

  const sourced = localScriptAssist({
    topic: "the health bill",
    sources: ["https://example.com/memo"],
  });
  assert.match(sourced.script, /https:\/\/example\.com\/memo/);
  assert.equal(/\d/.test(sourced.script), false);
  assert.equal(inventedFacts(sourced.script, "the health bill\nhttps://example.com/memo"), false);
  assert.equal(inventedFacts('The memo says "we added this".', "the health bill"), true);
  assert.equal(inventedFacts("The shift is 14 million people.", "the health bill"), true);

  const pasted = localScriptAssist({ script: "Use only this paragraph about the desk." });
  assert.equal(pasted.script, "Use only this paragraph about the desk.");
});
