import assert from "node:assert/strict";
import test from "node:test";
import {
  analyzeChannelVideos,
  buildMyChannelRecommendations,
  computeGrowthDeltas,
  computeUploadCadence,
  detectCompetitorAlerts,
  extractTopicPerformance,
} from "./channel-stats";

test("computeUploadCadence and analyzeChannelVideos identify best upload windows and outliers", () => {
  const now = new Date("2026-09-07T18:00:00Z");
  const videos = [
    {
      url: "https://rumble.com/v1-fed.html",
      title: "Federal Reserve Rate Cut: What Happens Next",
      views: 48000,
      uploadedAt: new Date("2026-09-06T14:00:00Z"),
    },
    {
      url: "https://rumble.com/v2-fed.html",
      title: "Federal Reserve Liquidity Update",
      views: 36000,
      uploadedAt: new Date("2026-09-02T14:00:00Z"),
    },
    {
      url: "https://rumble.com/v3-crypto.html",
      title: "Bitcoin Weekly Recap",
      views: 9000,
      uploadedAt: new Date("2026-08-26T20:00:00Z"),
    },
    {
      url: "https://rumble.com/v4-other.html",
      title: "Weekend Market Mailbag",
      views: 7000,
      uploadedAt: new Date("2026-08-18T10:00:00Z"),
    },
  ];

  const cadence = computeUploadCadence(videos, now);
  assert.ok(cadence.cadencePerWeek > 0);
  assert.equal(cadence.bestHour, 14);
  assert.equal(cadence.dayBreakdown.length, 7);
  assert.equal(cadence.hourBreakdown.length, 24);

  const analyzed = analyzeChannelVideos(videos, now);
  assert.equal(analyzed.avgViews, 25000);
  assert.equal(analyzed.outliers.length, 1);
  assert.equal(analyzed.outliers[0].url, "https://rumble.com/v1-fed.html");
  assert.equal(analyzed.top7d.length, 2);
  assert.equal(analyzed.top30d.length, 4);

  const topics = extractTopicPerformance(analyzed.videos, analyzed.avgViews);
  assert.ok(topics.length >= 2);

  const growth = computeGrowthDeltas(
    [
      { followers: 10000, totalViews: 200000, createdAt: new Date("2026-08-05T00:00:00Z") },
      { followers: 11200, totalViews: 250000, createdAt: new Date("2026-08-30T00:00:00Z") },
      { followers: 12400, totalViews: 300000, createdAt: new Date("2026-09-07T00:00:00Z") },
    ],
    now,
  );
  assert.equal(growth.followers7d, 1200);
  assert.equal(growth.followers30d, 2400);
  assert.equal(growth.views7d, 50000);
  assert.equal(growth.views30d, 100000);

  const recs = buildMyChannelRecommendations({
    channelName: "Rate Desk",
    avgViews: analyzed.avgViews,
    cadencePerWeek: cadence.cadencePerWeek,
    bestDay: cadence.bestDay,
    bestHourLabel: cadence.bestHourLabel,
    topTopics: topics,
    outliers: analyzed.outliers,
    growth,
  });
  assert.ok(recs.length >= 3);
  assert.ok(recs.some((line) => line.includes("Post more about")));
});

test("detectCompetitorAlerts flags new uploads and view spikes", () => {
  const existing = new Map([
    ["https://rumble.com/v-old.html", { views: 8000, title: "Old Video" }],
  ]);
  const incoming = [
    {
      url: "https://rumble.com/v-old.html",
      title: "Old Video",
      views: 32000,
      uploadedAt: new Date("2026-09-05T12:00:00Z"),
    },
    {
      url: "https://rumble.com/v-new.html",
      title: "Brand New Upload",
      views: 4200,
      uploadedAt: new Date("2026-09-07T12:00:00Z"),
    },
  ];

  const alerts = detectCompetitorAlerts({
    channelName: "Simply Bitcoin",
    channelUrl: "https://rumble.com/c/SimplyBitcoin",
    avgViews: 10000,
    existingVideos: existing,
    incomingVideos: incoming,
    spikeMultiplier: 2.2,
  });

  assert.equal(alerts.length, 2);
  assert.ok(alerts.some((a) => a.type === "competitor_upload"));
  assert.ok(alerts.some((a) => a.type === "competitor_spike"));
});
