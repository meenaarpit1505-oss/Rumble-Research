import assert from "node:assert/strict";
import test from "node:test";
import { localVariants } from "./variants";

test("local variants differ and mention the homepage pattern", () => {
  const pair = localVariants("federal reserve rate cut", "Palette #f5c451. Tight crop.");
  assert.notEqual(pair.a.title, pair.b.title);
  assert.match(pair.a.thumbnailBrief, /Palette #f5c451/);
  assert.match(pair.b.thumbnailBrief, /Overnight/);
});