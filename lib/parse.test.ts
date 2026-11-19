import assert from "node:assert/strict";
import test from "node:test";
import { isWithinHours, parseCount, parseRelativeTime, parseTimestamp } from "./parse";

test("parseCount reads compact and grouped numbers", () => {
  assert.equal(parseCount("1.2K"), 1200);
  assert.equal(parseCount("1.43K"), 1430);
  assert.equal(parseCount("3.4M"), 3_400_000);
  assert.equal(parseCount("2.5B"), 2_500_000_000);
  assert.equal(parseCount("1,234"), 1234);
  assert.equal(parseCount("46.7K views"), 46700);
  assert.equal(parseCount(""), 0);
});

test("parseRelativeTime and timestamps", () => {
  const now = new Date("2026-11-14T12:00:00Z");
  const twoHours = parseRelativeTime("2 hours ago", now);
  assert.equal(twoHours?.toISOString(), "2026-11-14T10:00:00.000Z");
  assert.equal(parseRelativeTime("an hour ago", now)?.toISOString(), "2026-11-14T11:00:00.000Z");
  assert.equal(parseRelativeTime("yesterday", now)?.toISOString(), "2026-11-13T12:00:00.000Z");
  const stamped = parseTimestamp("2026-09-06T14:25:16-04:00", "7 hours ago", now);
  assert.equal(stamped?.toISOString(), "2026-09-06T18:25:16.000Z");
  assert.equal(isWithinHours(twoHours, 24, now), true);
  assert.equal(isWithinHours(stamped, 24, now), false);
});
