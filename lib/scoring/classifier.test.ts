import assert from "node:assert/strict";
import test from "node:test";
import { classifyKeyword } from "./classifier";

test("keyword classifier maps the CPM buckets", () => {
  const finance = classifyKeyword("federal reserve rate cut", "News");
  assert.equal(finance.category, "Finance");
  assert.equal(finance.cpmTier, "High");
  assert.equal(finance.cpmMultiplier, 1.5);

  const politics = classifyKeyword("senate election turnout", "News");
  assert.equal(politics.category, "Politics");
  assert.equal(politics.cpmMultiplier, 1.5);

  const tech = classifyKeyword("nvidia chip launch", "Tech");
  assert.equal(tech.category, "Tech");
  assert.equal(tech.cpmTier, "High");
  assert.equal(classifyKeyword("nvidia earnings", "Finance").category, "Tech");

  const crypto = classifyKeyword("bitcoin treasury buy", "Crypto");
  assert.equal(crypto.category, "Crypto");
  assert.equal(crypto.cpmTier, "Medium");
  assert.equal(crypto.cpmMultiplier, 1);

  const gaming = classifyKeyword("minecraft funny moments", "News");
  assert.equal(gaming.category, "Gaming");
  assert.equal(gaming.cpmTier, "Low");
  assert.equal(gaming.cpmMultiplier, 0.6);
});

test("feed hint is used when the keyword is generic", () => {
  const hinted = classifyKeyword("morning desk", "Politics");
  assert.equal(hinted.category, "Politics");
  assert.equal(hinted.cpmTier, "High");
});
