import assert from "node:assert/strict";
import test from "node:test";
import { buildXPackage } from "./x-bot";

test("X packages are drafts and put the Rumble link in the follow-up reply", () => {
  const pack = buildXPackage({
    keyword: "federal reserve rate cut",
    rumbleUrl: "https://rumble.com/vexample.html",
    posts: [{ id: "1", text: "The cut is already priced.", url: "https://x.com/i/web/status/1" }],
  });
  assert.equal(pack.replies.length, 5);
  assert.equal(pack.replies[1].text.includes("https://rumble.com/vexample.html"), true);
  assert.equal(pack.threadHook.includes("https://rumble.com/"), false);
  assert.match(pack.replies[0].intentUrl, /^https:\/\/twitter.com\/intent\/tweet\?text=/);
  assert.equal(JSON.stringify(pack).includes("statuses/update"), false);
});
