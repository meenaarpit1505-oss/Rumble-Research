import assert from "node:assert/strict";
import test from "node:test";
import {
  analyzeUploadTiming,
  confidenceFor,
  isPrecisePublishTime,
  weightedMedian,
  type TimingVideo,
} from "@/lib/timing/analyze";
import { formatSlotLabel, nextOccurrence, parseDisplayZones, projectToZone, slotInZone, slotOf } from "@/lib/timing/zones";

const NOW = new Date("2026-11-24T12:00:00Z"); // a Tuesday
const HOUR = 3_600_000;

let counter = 0;
function video(opts: {
  publishedAt: string;
  views: number;
  channel?: string;
  source?: TimingVideo["sources"][number];
  niche?: string;
  capturedAt?: string;
  precise?: boolean;
  extra?: Array<{ capturedAt: string; views: number }>;
}): TimingVideo {
  counter += 1;
  return {
    url: `https://rumble.com/v${counter}`,
    channelKey: opts.channel ?? "chan-a",
    channelName: opts.channel ?? "chan-a",
    sources: [opts.source ?? "competitor"],
    niches: [opts.niche ?? "bitcoin"],
    publishedAt: new Date(opts.publishedAt),
    precise: opts.precise ?? true,
    observations: [
      { capturedAt: new Date(opts.capturedAt ?? NOW.toISOString()), views: opts.views },
      ...(opts.extra ?? []).map((o) => ({ capturedAt: new Date(o.capturedAt), views: o.views })),
    ],
  };
}

/** n videos per week at the given UTC weekday/hour, going back n weeks, all aged > 24h. */
function series(day: number, hour: number, n: number, views: number, channel = "chan-a", extra: Partial<Parameters<typeof video>[0]> = {}) {
  const out: TimingVideo[] = [];
  for (let w = 1; w <= n; w += 1) {
    const base = new Date(Date.UTC(2026, 10, 1 + day, hour, 0, 7)); // Nov 1 2026 is a Sunday
    const published = new Date(base.getTime() - w * 7 * 24 * HOUR);
    out.push(video({ publishedAt: published.toISOString(), views, channel, ...extra }));
  }
  return out;
}

test("weightedMedian honours weights", () => {
  assert.equal(weightedMedian([{ value: 1, weight: 1 }, { value: 10, weight: 1 }, { value: 5, weight: 1 }]), 5);
  assert.equal(weightedMedian([{ value: 1, weight: 1 }, { value: 10, weight: 3 }]), 10);
  assert.equal(weightedMedian([]), null);
});

test("confidence depends on sample size and channel diversity", () => {
  assert.equal(confidenceFor(2, 3, 3, "all"), "insufficient");
  assert.equal(confidenceFor(3, 3, 3, "all"), "low");
  assert.equal(confidenceFor(6, 3, 3, "all"), "medium");
  assert.equal(confidenceFor(12, 3, 3, "all"), "high");
  assert.equal(confidenceFor(12, 1, 3, "all"), "medium");
  assert.equal(confidenceFor(12, 1, 3, "mine"), "high");
});

test("publish-time precision heuristic", () => {
  assert.equal(isPrecisePublishTime(new Date("2026-11-20T14:03:21Z"), "4 days ago"), true);
  assert.equal(isPrecisePublishTime(new Date(Date.parse("2026-11-20T14:03:21Z") + 123), "4 days ago"), false);
  assert.equal(isPrecisePublishTime(new Date(Date.parse("2026-11-24T09:03:21Z") + 123), "3 hours ago"), true);
  assert.equal(isPrecisePublishTime(new Date("2026-11-20T00:00:00Z"), "Nov 20, 2026"), false);
  assert.equal(isPrecisePublishTime(null, "1 hour ago"), false);
});

test("empty input returns guidance and no slots", () => {
  const result = analyzeUploadTiming([], { now: NOW });
  assert.equal(result.enough, false);
  assert.equal(result.cells.length, 168);
  assert.equal(result.topSlots.length, 0);
  assert.ok(result.guidance.some((g) => g.includes("/competitors")));
  assert.ok(result.guidance.some((g) => g.includes("/keywords")));
});

test("the strongest bucket wins and buckets below the minimum sample are not recommended", () => {
  const vids = [
    ...series(2, 14, 6, 9000, "chan-a"), // Tue 14:00 UTC, strong
    ...series(2, 14, 4, 9000, "chan-b"),
    ...series(4, 2, 6, 1000, "chan-a"), // Thu 02:00 UTC, weak
    ...series(4, 2, 4, 1000, "chan-b"),
    ...series(6, 18, 2, 50000, "chan-a"), // Sat 18:00 UTC, huge but only 2 videos
  ];
  const result = analyzeUploadTiming(vids, { now: NOW, minSample: 3 });
  assert.equal(result.enough, true);
  assert.equal(result.topSlots[0].slot, 2 * 24 + 14);
  assert.ok(!result.topSlots.some((s) => s.slot === 6 * 24 + 18), "2-video bucket must not be recommended");
  const sat = result.cells[6 * 24 + 18];
  assert.equal(sat.n, 2);
  assert.equal(sat.confidence, "insufficient");
  const tue = result.cells[2 * 24 + 14];
  assert.equal(tue.n, 10);
  assert.equal(tue.channels, 2);
  assert.equal(tue.confidence, "medium");
  assert.equal(tue.method, "outlier-age");
  assert.ok((tue.score ?? 0) > 1 && (result.cells[4 * 24 + 2].score ?? 2) < 1);
  assert.ok(!result.topSlots.some((s) => s.slot === 4 * 24 + 2), "below-typical slots are never recommended");
  assert.ok(result.topSlots.every((s) => (s.score ?? 0) >= 1));
});

test("videos are normalised against their own channel", () => {
  // Big channel posts Mon 10 UTC (always ~100k), small channel posts Wed 10 UTC (~2k).
  // Inside each channel nothing stands out, so neither slot should beat the other by a lot.
  const vids = [...series(1, 10, 6, 100000, "big"), ...series(3, 10, 6, 2000, "small")];
  const result = analyzeUploadTiming(vids, { now: NOW });
  const mon = result.cells[1 * 24 + 10].score ?? 0;
  const wed = result.cells[3 * 24 + 10].score ?? 0;
  assert.ok(Math.abs(mon - wed) < 0.05, `expected similar scores, got ${mon} vs ${wed}`);
});

test("early snapshots use views-per-hour in the first 48h", () => {
  const vids: TimingVideo[] = [];
  for (let i = 0; i < 4; i += 1) {
    const pub = new Date(Date.UTC(2026, 10, 2 + i * 7 - 21, 15, 0, 5)); // Mondays 15:00 UTC
    vids.push(
      video({
        publishedAt: pub.toISOString(),
        views: 5000,
        channel: "c1",
        extra: [{ capturedAt: new Date(pub.getTime() + 10 * HOUR).toISOString(), views: 1000 }],
      }),
    );
  }
  const result = analyzeUploadTiming(vids, { now: NOW });
  const cell = result.cells[1 * 24 + 15];
  assert.equal(cell.earlyCount, 4);
  assert.equal(cell.method, "early-velocity");
  assert.equal(result.totals.earlyVelocity, 4);
});

test("imprecise and too-young videos are skipped and counted", () => {
  const vids = [
    video({ publishedAt: "2026-11-10T10:00:01Z", views: 100, precise: false }),
    video({ publishedAt: "2026-11-24T06:00:01Z", views: 100 }), // 6h old, no early snapshot window (needs >=2h: yes) -> early
    video({ publishedAt: "2026-11-24T11:30:01Z", views: 100 }), // 30 min old -> too young
  ];
  const result = analyzeUploadTiming(vids, { now: NOW });
  assert.equal(result.totals.skippedImprecise, 1);
  assert.equal(result.totals.skippedTooYoung, 1);
});

test("filters: niche, channel set, my channel only", () => {
  const vids = [
    ...series(2, 14, 4, 9000, "chan-a", { niche: "bitcoin" }),
    ...series(3, 14, 4, 9000, "chan-b", { niche: "gold price" }),
    ...series(5, 1, 4, 9000, "me", { source: "mine", niche: "General" }),
  ];
  assert.equal(analyzeUploadTiming(vids, { now: NOW, niche: "gold" }).totals.videos, 4);
  assert.equal(analyzeUploadTiming(vids, { now: NOW, scope: "competitors", channelKeys: ["chan-a"] }).totals.videos, 4);
  const mine = analyzeUploadTiming(vids, { now: NOW, scope: "mine" });
  assert.equal(mine.totals.videos, 4);
  assert.equal(mine.totals.myUploads, 4);
});

test("my uploads get extra weight once there are 10+", () => {
  const few = [...series(2, 14, 6, 9000, "chan-a"), ...series(5, 1, 9, 9000, "me", { source: "mine" })];
  assert.equal(analyzeUploadTiming(few, { now: NOW }).myWeightApplied, false);
  const many = [...series(2, 14, 6, 9000, "chan-a"), ...series(5, 1, 10, 9000, "me", { source: "mine" })];
  const result = analyzeUploadTiming(many, { now: NOW });
  assert.equal(result.myWeightApplied, true);
  assert.equal(result.cells[5 * 24 + 1].weight, 20);
  assert.equal(analyzeUploadTiming(many, { now: NOW, scope: "mine" }).myWeightApplied, false);
});

test("top slots skip direct neighbours of a picked slot", () => {
  const vids = [
    ...series(2, 14, 5, 9000, "chan-a"),
    ...series(2, 15, 5, 8900, "chan-a"),
    ...series(4, 20, 5, 5000, "chan-a"),
    ...series(0, 3, 5, 100, "chan-a"),
  ];
  const slots = analyzeUploadTiming(vids, { now: NOW }).topSlots.map((s) => s.slot);
  assert.ok(slots.includes(2 * 24 + 14));
  assert.ok(!slots.includes(2 * 24 + 15));
});

test("zones: UTC slot renders in IST and ET", () => {
  // Tue 15:00 UTC = Tue 8:30 PM IST = Tue 10:00 AM ET (EST, November)
  const slot = 2 * 24 + 15;
  const ist = slotInZone(slot, "Asia/Kolkata", NOW);
  assert.deepEqual([ist.day, ist.hour, ist.minute, ist.abbrev], [2, 20, 30, "IST"]);
  const et = slotInZone(slot, "America/New_York", NOW);
  assert.deepEqual([et.day, et.hour, et.minute, et.abbrev], [2, 10, 0, "ET"]);
  assert.equal(formatSlotLabel(slot, ["Asia/Kolkata", "America/New_York"], NOW), "Tue 8:30 PM IST (10:00 AM ET)");
  // Late UTC hour crosses midnight in IST.
  assert.equal(formatSlotLabel(2 * 24 + 20, ["Asia/Kolkata", "America/New_York"], NOW), "Wed 1:30 AM IST (Tue 3:00 PM ET)");
  assert.equal(slotOf(new Date("2026-11-24T15:45:00Z")), slot);
  assert.ok(nextOccurrence(slot, NOW).getTime() >= NOW.getTime() - 3_600_000);
});

test("zones: env parsing and grid projection", () => {
  assert.deepEqual(parseDisplayZones(""), ["Asia/Kolkata", "America/New_York"]);
  assert.deepEqual(parseDisplayZones("Europe/London, Not/AZone ,UTC"), ["Europe/London", "UTC"]);
  const grid = projectToZone(Array.from({ length: 168 }, (_, slot) => ({ slot, value: slot })), "Asia/Kolkata", NOW);
  assert.equal(grid.length, 7);
  assert.equal(grid.flat().filter(Boolean).length, 168);
  assert.equal(grid[2][20]?.slot, 2 * 24 + 15);
});
