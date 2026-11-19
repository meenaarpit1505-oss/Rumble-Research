import assert from "node:assert/strict";
import test from "node:test";
import { portfolioRecommendation } from "./portfolio";

const now = new Date("2026-11-14T00:00:00Z");

test("Kill and Scale wait for 30 days of history", () => {
  const young = portfolioRecommendation({
    now,
    rpm: 1,
    samples: [{ views: 10, publishedAt: new Date("2026-11-01T00:00:00Z") }],
  });
  assert.equal(young.action, "Hold");

  const kill = portfolioRecommendation({
    now,
    rpm: 2,
    samples: [{ views: 900, publishedAt: new Date("2026-09-01T00:00:00Z") }],
  });
  assert.equal(kill.action, "Kill");

  const scale = portfolioRecommendation({
    now,
    rpm: 8,
    samples: [{ views: 40_000, publishedAt: new Date("2026-09-01T00:00:00Z") }],
  });
  assert.equal(scale.action, "Scale");
});
