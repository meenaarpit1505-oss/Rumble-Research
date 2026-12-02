import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  isRumbleVideoUrl,
  normalizeRumbleChannelUrl,
  pagedRumbleChannelUrl,
  parseRumbleChannelPage,
  parseRumbleSearchMeta,
  parseRumbleStudioMetrics,
  parseRumbleVideoPage,
  rumbleChannelListingUrls,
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

test("rumbleChannelListingUrls and pagedRumbleChannelUrl build All / Videos / Live and page links", () => {
  assert.deepEqual(rumbleChannelListingUrls("https://rumble.com/c/bongino"), {
    all: "https://rumble.com/c/bongino",
    videos: "https://rumble.com/c/bongino/videos",
    livestreams: "https://rumble.com/c/bongino/livestreams",
  });
  assert.equal(pagedRumbleChannelUrl("https://rumble.com/c/bongino", 1), "https://rumble.com/c/bongino");
  assert.equal(pagedRumbleChannelUrl("https://rumble.com/c/bongino", 2), "https://rumble.com/c/bongino?page=2");
  assert.equal(
    pagedRumbleChannelUrl("https://rumble.com/c/bongino/videos", 3),
    "https://rumble.com/c/bongino/videos?page=3",
  );
  assert.equal(rumbleChannelListingUrls("https://youtube.com/@nope"), null);
});

test("parseRumbleChannelPage reads the 2026 rum-card-video grid, not just the featured hero", () => {
  const html = readFileSync(new URL("../../fixtures/rumble-channel-cards.html", import.meta.url), "utf8");
  const now = new Date("2026-11-24T12:00:00Z");
  const parsed = parseRumbleChannelPage(html, {
    channelUrl: "https://rumble.com/c/bongino",
    now,
    limit: 50,
  });

  assert.equal(parsed.name, "The Dan Bongino Show");
  assert.equal(parsed.handle, "/c/bongino");
  assert.equal(parsed.followers, 3670000);
  assert.equal(parsed.videos.length, 5);
  assert.equal(parsed.videoCount, 5);

  const first = parsed.videos[0];
  assert.equal(first.title, "Wow! The Washington Post Finally Admits It (Ep. 2644) - 11/23/2026");
  assert.equal(first.url, "https://rumble.com/v7iryd6-wow-the-washington-post-finally-admits-it-ep.-2644-11232026.html");
  assert.equal(first.views, 367332);
  assert.equal(first.durationText, "1:19:29");
  assert.equal(first.uploadedAt?.toISOString(), "2026-11-23T15:00:14.000Z");
  assert.equal(first.channelName, "The Dan Bongino Show");
  assert.equal(first.channelUrl, "https://rumble.com/c/bongino");
  assert.equal(first.isLast24h, true);
  assert.ok(first.thumbnail?.includes("thumb-2644.jpg"));

  assert.equal(parsed.videos[1].title, "Bongino Weekend Report - Week of 11/16/26");
  assert.equal(parsed.videos[1].views, 135441);
  assert.equal(parsed.videos[1].durationText, "59:28");
  assert.equal(parsed.videos[1].isLast24h, false);

  const titles = parsed.videos.map((video) => video.title);
  assert.equal(new Set(titles).size, 5);
});
