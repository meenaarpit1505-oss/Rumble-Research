import assert from "node:assert/strict";
import test from "node:test";
import { buildTrends, computeVelocity, primaryKeyword } from "./keywords";

test("primaryKeyword keeps the useful clause of a headline", () => {
  const keyword = primaryKeyword(
    "FAA ground stop live updates: Duffy blames overloaded routers - ABC News - Breaking News",
  );
  assert.equal(keyword, "faa ground stop");
});

test("velocity rises with traffic, mentions, and recency", () => {
  const quiet = computeVelocity({ traffic: 200, mentions: 1, sourceCount: 1, ageHours: 30, fromGoogle: true });
  const loud = computeVelocity({ traffic: 2000, mentions: 4, sourceCount: 3, ageHours: 2, fromGoogle: true });
  assert.ok(loud > quiet);
  assert.ok(loud <= 100);
  assert.ok(quiet >= 0);
});

test("buildTrends merges near-duplicate phrases and keeps the stronger one", () => {
  const now = new Date("2026-11-14T12:00:00Z");
  const drafts = buildTrends(
    [
      {
        keyword: "Devin Vassell",
        source: "google-trends-daily",
        category: "General",
        traffic: 1000,
        publishedAt: new Date("2026-11-14T10:00:00Z"),
        headline: "devin vassell",
        fromGoogle: true,
      },
      {
        keyword: "devin vassell injury",
        source: "google-news-top",
        category: "News",
        traffic: 0,
        publishedAt: new Date("2026-11-14T11:00:00Z"),
        headline: "Spurs list Devin Vassell injury",
        fromGoogle: false,
      },
    ],
    now,
  );
  assert.equal(drafts.length, 1);
  assert.ok(drafts[0].velocity > 40);
  assert.match(drafts[0].source, /google-trends-daily/);
});
