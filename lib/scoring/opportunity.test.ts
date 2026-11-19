import assert from "node:assert/strict";
import test from "node:test";
import { computeOpportunityScore } from "./opportunity";

const base = {
  velocity: 70,
  avgOutlier: 4,
  maxOutlier: 12,
  saturation24h: 1,
  cpmMultiplier: 1.5,
  smallChannelWins: 2,
  appliedTier: "High",
};

test("opportunity score stays inside 1 to 100 and rewards breakouts", () => {
  const high = computeOpportunityScore(base);
  assert.ok(high.score >= 80 && high.score <= 100);
  const crowded = computeOpportunityScore({ ...base, saturation24h: 10, cpmMultiplier: 0.6, appliedTier: "Low", maxOutlier: 0.4, avgOutlier: 0.2, smallChannelWins: 0, velocity: 30 });
  assert.ok(crowded.score < 45);
  assert.ok(crowded.score >= 1);
});

test("saturation and CPM move the score in the expected direction", () => {
  const open = computeOpportunityScore(base);
  const crowded = computeOpportunityScore({ ...base, saturation24h: 6 });
  const lowCpm = computeOpportunityScore({ ...base, cpmMultiplier: 0.6, appliedTier: "Low" });
  assert.ok(open.score > crowded.score);
  assert.ok(open.score > lowCpm.score);
  assert.equal(open.breakdown.weights.velocity, 0.34);
});
