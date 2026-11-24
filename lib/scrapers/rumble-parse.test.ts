import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { formatDurationSeconds, parseChannelAudience, parseRumbleSearchHtml } from "./rumble-parse";

test("search parser reads the 2026 Rumble card markup", () => {
  const html = readFileSync(new URL("../../fixtures/rumble-search.html", import.meta.url), "utf8");
  const now = new Date("2026-09-07T02:24:42Z");
  const videos = parseRumbleSearchHtml(html, { now, limit: 15 });
  assert.ok(videos.length >= 10);
  const first = videos[0];
  assert.match(first.title, /Economist Wrong Again/);
  assert.equal(first.views, 46700);
  assert.equal(first.channelName, "X22 Report");
  assert.equal(first.channelUrl, "https://rumble.com/c/X22Report");
  assert.equal(first.url.includes("?"), false);
  assert.equal(first.isLast24h, true);
  assert.equal(first.thumbnail?.includes("hugh.cdn.rumble.cloud"), true);

  const older = videos.find((video) => video.title.includes("$500,000 Bitcoin Setup"));
  assert.ok(older);
  assert.equal(older.views, 559);
  assert.equal(older.isLast24h, false);
  assert.equal(older.channelName, "Bitcoin News Alerts");
});

test("search parser still reads the older data-value views markup", () => {
  const html = `
    <ul>
      <li class="video-listing-entry">
        <a class="video-item--a" href="/vabc-title.html"><img class="video-item--img" alt="Fallback title"></a>
        <h3 class="video-item--title">Fallback title</h3>
        <span class="video-item--meta video-item--views" data-value="12345">12.3K views</span>
        <time class="video-item--meta video-item--time" datetime="2026-11-14T08:00:00Z">4 hours ago</time>
        <a class="video-item--by-a" href="/c/Example"><div class="ellipsis-1">Example Verified</div></a>
      </li>
    </ul>`;
  const videos = parseRumbleSearchHtml(html, { now: new Date("2026-11-14T12:00:00Z"), limit: 15 });
  assert.equal(videos.length, 1);
  assert.equal(videos[0].views, 12345);
  assert.equal(videos[0].channelName, "Example");
  assert.equal(videos[0].url, "https://rumble.com/vabc-title.html");
  assert.equal(videos[0].isLast24h, true);
});

test("channel parser prefers the follower count over the zero subscribers field", () => {
  const html = `<h1 class="channel-header--title">Simply Bitcoin</h1><span>53.4K Followers</span><script>{"name":"Simply Bitcoin","followers":53469,"subscribers":0}</script>`;
  const parsed = parseChannelAudience(html);
  assert.equal(parsed.name, "Simply Bitcoin");
  assert.equal(parsed.subscribers, 53469);
});

test("formatDurationSeconds renders Rumble-style clocks", () => {
  assert.equal(formatDurationSeconds(4769), "1:19:29");
  assert.equal(formatDurationSeconds("3568"), "59:28");
  assert.equal(formatDurationSeconds("1:19:29"), "1:19:29");
  assert.equal(formatDurationSeconds(""), null);
});

test("search parser prefers rum-card-video cards over a featured videostream hero", () => {
  const html = readFileSync(new URL("../../fixtures/rumble-channel-cards.html", import.meta.url), "utf8");
  const now = new Date("2026-11-24T12:00:00Z");
  const videos = parseRumbleSearchHtml(html, { now, limit: 50 });
  assert.equal(videos.length, 5);
  assert.equal(videos[0].title.includes("Washington Post"), true);
  assert.equal(videos[4].title.includes("What's Happening"), true);
});
