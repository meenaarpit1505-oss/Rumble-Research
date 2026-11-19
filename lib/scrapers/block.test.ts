import assert from "node:assert/strict";
import test from "node:test";
import { detectBlock } from "./block";

test("detectBlock catches the Cloudflare challenge and ignores a results page", () => {
  const challenge = "<html><title>Just a moment...</title><p>Performing security verification</p><script src='https://challenges.cloudflare.com/turnstile/v0/api.js'></script></html>";
  assert.match(detectBlock(challenge, 403) ?? "", /Block page|Captcha|HTTP 403/);
  const results = "<html><title>Search results for: bitcoin</title><li class='video-listing-entry'></li></html>";
  assert.equal(detectBlock(results, 200), null);
});
