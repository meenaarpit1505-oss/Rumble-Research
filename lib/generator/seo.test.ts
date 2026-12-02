import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseRumbleSearchHtml } from "@/lib/scrapers/rumble-parse";
import {
  buildLocalSeoPackage,
  detectGeneratorInputType,
  generateTagsWithScores,
  scoreTitleCtr,
} from "./seo";

test("detectGeneratorInputType classifies keywords, topics, draft titles, and URLs", () => {
  assert.equal(detectGeneratorInputType("https://rumble.com/v7f5wd2-test.html"), "url");
  assert.equal(detectGeneratorInputType("bitcoin"), "keyword");
  assert.equal(detectGeneratorInputType("federal reserve emergency liquidity shift"), "topic");
  assert.equal(
    detectGeneratorInputType("Why the Federal Reserve Rate Cut Could Trigger a Bond Market Reversal"),
    "draft_title",
  );
});

test("buildLocalSeoPackage outputs 10 scored titles, SEO description with timestamps, and 15-25 scored tags", () => {
  const html = readFileSync(new URL("../../fixtures/rumble-search.html", import.meta.url), "utf8");
  const videos = parseRumbleSearchHtml(html, {
    now: new Date("2026-09-07T02:24:42Z"),
    limit: 12,
  });

  const pkg = buildLocalSeoPackage({
    rawInput: "bitcoin treasury buyback",
    videos,
  });

  assert.equal(pkg.provider, "local");
  assert.equal(pkg.titles.length, 10);
  for (const option of pkg.titles) {
    assert.ok(option.title.length > 10 && option.title.length <= 90);
    assert.equal(option.charCount, option.title.length);
    assert.ok(option.ctrScore >= 35 && option.ctrScore <= 98);
    assert.ok(option.angle.length > 0);
  }

  assert.ok(pkg.description.includes("00:00"));
  assert.ok(pkg.description.includes("Timestamps:"));
  assert.ok(pkg.description.includes("#"));

  assert.ok(pkg.tags.length >= 15 && pkg.tags.length <= 25);
  const tagScores = generateTagsWithScores("bitcoin", videos, "Crypto");
  assert.ok(tagScores.length >= 15 && tagScores.length <= 25);
  assert.ok(tagScores[0].score >= tagScores[tagScores.length - 1].score);

  const ctr = scoreTitleCtr("The Bitcoin Treasury Shift That Landed Overnight (2026 Breakdown)", "bitcoin", [
    "treasury buyback",
  ]);
  assert.ok(ctr.ctrScore >= 70);
});
