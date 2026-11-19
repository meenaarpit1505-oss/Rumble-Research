import assert from "node:assert/strict";
import test from "node:test";
import { isSmallChannel, parseHomepageHtml } from "./homepage-parse";

test("homepage parser keeps duration, thumbnail, and follower text", () => {
  const html = `
    <ul>
      <li class="video-listing-entry">
        <a class="video-item--a" href="/vabc-small-channel.html">
          <img class="video-item--img" src="https://example.com/thumb.jpg">
          <span class="video-item--duration" data-value="12:04"></span>
        </a>
        <h3 class="video-item--title">A small channel explains the rate cut</h3>
        <a class="video-item--by-a" href="/c/HarborDesk"><div class="ellipsis-1">Harbor Desk</div></a>
        <span>8.2K Followers</span>
      </li>
    </ul>`;
  const cards = parseHomepageHtml(html);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].durationText, "12:04");
  assert.equal(cards[0].thumbnailUrl, "https://example.com/thumb.jpg");
  assert.equal(cards[0].subscribers, 8200);
  assert.equal(isSmallChannel(cards[0].subscribers, 50000), true);
  assert.equal(isSmallChannel(900000, 50000), false);
  assert.equal(isSmallChannel(null, 50000), false);
});
