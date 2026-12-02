import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { applySubscribers, parseRumbleSearchHtml } from "@/lib/scrapers/rumble-parse";
import { buildKeywordAnalysis, computeCompetitionMetrics, mineRelatedKeywords } from "./explorer";

test("buildKeywordAnalysis mines related keywords and matches opportunity scoring against fixture", () => {
  const html = readFileSync(new URL("../../fixtures/rumble-search.html", import.meta.url), "utf8");
  const now = new Date("2026-09-07T02:24:42Z");
  const videos = parseRumbleSearchHtml(html, { now, limit: 15 }).map((video) =>
    video.channelUrl === "https://rumble.com/c/SimplyBitcoin"
      ? applySubscribers(video, 53469, "Simply Bitcoin")
      : applySubscribers(video, 12000),
  );

  const analysis = buildKeywordAnalysis({
    keyword: "bitcoin",
    videos,
    velocity: 74,
    rawResultCount: 480,
    now,
  });

  assert.equal(analysis.keyword, "bitcoin");
  assert.equal(analysis.category, "Crypto");
  assert.equal(analysis.resultCount, 480);
  assert.ok(analysis.opportunityScore >= 1 && analysis.opportunityScore <= 100);
  assert.ok(analysis.topVideos.length > 0);
  assert.ok(analysis.topVideos[0].views >= analysis.topVideos[analysis.topVideos.length - 1].views);
  assert.ok(analysis.recentVideos.length > 0);
  assert.ok(analysis.relatedKeywords.length >= 5);

  const relatedWords = analysis.relatedKeywords.map((item) => item.keyword);
  assert.equal(relatedWords.includes("bitcoin"), false);

  const comp = computeCompetitionMetrics(videos, 480);
  assert.ok(["Low", "Medium", "High", "Very High"].includes(comp.competitionLevel));

  const mined = mineRelatedKeywords("bitcoin", videos, 10);
  assert.ok(mined.every((item) => item.score >= 1 && item.score <= 100));
});
