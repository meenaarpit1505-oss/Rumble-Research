import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  isRumbleVideoUrl,
  normalizeRumbleChannelUrl,
  parseRumbleChannelPage,
  parseRumbleSearchMeta,
  parseRumbleStudioMetrics,
  parseRumbleVideoPage,
} from "./channel-parse";

test("normalizeRumbleChannelUrl accepts /c/, /user/, and full Rumble URLs", () => {
  assert.deepEqual(normalizeRumbleChannelUrl("/c/SimplyBitcoin"), {
    channelUrl: "https://rumble.com/c/SimplyBitcoin",
    handle: "/c/SimplyBitcoin",
  });
  assert.deepEqual(normalizeRumbleChannelUrl("https://rumble.com/user/EmoryaTate?e9s=src"), {
    channelUrl: "https://rumble.com/user/EmoryaTate",
    handle: "/user/EmoryaTate",
  });
  assert.equal(normalizeRumbleChannelUrl("https://youtube.com/@somechannel"), null);
  assert.equal(normalizeRumbleChannelUrl("not a url"), null);
});

test("isRumbleVideoUrl identifies Rumble video URLs", () => {
  assert.equal(isRumbleVideoUrl("https://rumble.com/v7f5wd2-ep-3986a.html"), true);
  assert.equal(isRumbleVideoUrl("https://rumble.com/c/SimplyBitcoin"), false);
});

test("parseRumbleChannelPage reads channel metadata, followers, and videos from fixture", () => {
  const html = readFileSync(new URL("../../fixtures/rumble-channel.html", import.meta.url), "utf8");
  const now = new Date("2026-09-07T02:00:00Z");
  const parsed = parseRumbleChannelPage(html, {
    channelUrl: "https://rumble.com/c/SimplyBitcoin",
    now,
  });

  assert.equal(parsed.name, "Simply Bitcoin");
  assert.equal(parsed.handle, "/c/SimplyBitcoin");
  assert.equal(parsed.followers, 53469);
  assert.equal(parsed.videoCount, 4);
  assert.equal(parsed.totalViews, 42500 + 12400 + 9800 + 11200);
  assert.equal(parsed.videos[0].title, "Federal Reserve Emergency Liquidity Shift - Bitcoin Reacts");
  assert.equal(parsed.videos[0].views, 42500);
  assert.equal(parsed.videos[0].durationText, "24:15");
  assert.equal(parsed.videos[0].isLast24h, true);
  assert.ok(parsed.videos[0].outlierRatio && parsed.videos[0].outlierRatio > 0.7);
});

test("parseRumbleVideoPage extracts title, description, views, channel, and tags from fixture", () => {
  const html = readFileSync(new URL("../../fixtures/rumble-video.html", import.meta.url), "utf8");
  const now = new Date("2026-09-06T22:00:00Z");
  const parsed = parseRumbleVideoPage(html, {
    url: "https://rumble.com/v7frate-fed.html",
    now,
  });

  assert.equal(parsed.title, "Federal Reserve Rate Cut: The Bond Market Warning Nobody Expected");
  assert.equal(parsed.channelName, "Rate Desk");
  assert.equal(parsed.channelUrl, "https://rumble.com/c/RateDesk");
  assert.equal(parsed.subscribers, 18400);
  assert.equal(parsed.views, 94200);
  assert.ok(parsed.tags.includes("federal reserve"));
  assert.ok(parsed.tags.includes("interest rates"));
  assert.ok(parsed.tags.includes("mortgage rates"));
});

test("parseRumbleSearchMeta and parseRumbleStudioMetrics read counts and studio numbers", () => {
  const meta = parseRumbleSearchMeta("<div>Showing 1 - 15 of 1,420 results</div>", 12);
  assert.equal(meta.estimatedResultCount, 1420);

  const studio = parseRumbleStudioMetrics(
    "<div>Estimated Earnings: $418.50</div><div>Click-Through Rate: 6.4%</div><div>Watch Time: 1,240 hours</div><div>RPM: $9.20</div>",
  );
  assert.equal(studio.revenue, 418.5);
  assert.equal(studio.ctr, 6.4);
  assert.equal(studio.watchHours, 1240);
  assert.equal(studio.rpm, 9.2);
});
