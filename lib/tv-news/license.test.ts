import assert from "node:assert/strict";
import test from "node:test";
import {
  acceptCommonsLicense,
  assertTrackedAsset,
  commonsRequiresCredit,
  isAllowedDownloadUrl,
  isBlockedAssetUrl,
  scoreAssets,
  type TrackedAsset,
} from "@/lib/tv-news/license";

function asset(overrides: Partial<TrackedAsset> = {}): TrackedAsset {
  return {
    provider: "wikimedia",
    license: "CC BY 4.0",
    author: "Ada Lovelace",
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Example.jpg",
    attribution: "Ada Lovelace / CC BY 4.0",
    requiresCredit: true,
    localPath: "/tmp/example.jpg",
    ...overrides,
  };
}

test("asset records keep a license and refuse network or competitor URLs", () => {
  assert.doesNotThrow(() => assertTrackedAsset(asset()));
  assert.throws(() => assertTrackedAsset(asset({ license: "  " })), /license/);
  assert.throws(() => assertTrackedAsset(asset({ sourceUrl: "https://www.youtube.com/watch?v=abc" })), /Refusing/);
  assert.equal(isBlockedAssetUrl("https://youtu.be/abc"), true);
  assert.equal(isBlockedAssetUrl("https://www.cnn.com/2026/clip.mp4"), true);
  assert.equal(isBlockedAssetUrl("https://rumble.com/v1abc.html"), true);
  assert.equal(isAllowedDownloadUrl("https://upload.wikimedia.org/wikipedia/commons/a/a.jpg"), true);
  assert.equal(isAllowedDownloadUrl("https://videos.pexels.com/video-files/1/clip.mp4"), true);
  assert.equal(isAllowedDownloadUrl("https://www.youtube.com/watch?v=abc"), false);
  assert.equal(isAllowedDownloadUrl("https://evil.example/upload.wikimedia.org/a.jpg"), false);
});

test("Commons licenses are public-domain or CC, and credits are required when the license says so", () => {
  assert.equal(acceptCommonsLicense("Public domain"), true);
  assert.equal(acceptCommonsLicense("CC0 1.0"), true);
  assert.equal(acceptCommonsLicense("CC BY 4.0"), true);
  assert.equal(acceptCommonsLicense("CC BY-SA 4.0"), true);
  assert.equal(acceptCommonsLicense("CC BY-NC 4.0"), false);
  assert.equal(acceptCommonsLicense("All rights reserved"), false);
  assert.equal(commonsRequiresCredit("CC BY-SA 4.0"), true);
  assert.equal(commonsRequiresCredit("Public domain"), false);
  assert.throws(
    () => assertTrackedAsset(asset({ requiresCredit: true, attribution: "" })),
    /credit/,
  );
});

test("risk score blocks upload under 60 when a source is forbidden or unlicensed", () => {
  const clean = scoreAssets([
    asset({ provider: "generated", license: "generated-original", sourceUrl: "", requiresCredit: false, attribution: "" }),
  ]);
  assert.equal(clean.blocked, false);
  assert.ok(clean.score >= 60);

  const stolen = scoreAssets([
    asset({ sourceUrl: "https://www.foxnews.com/video/1", provider: "upload", license: "unknown" }),
  ]);
  assert.equal(stolen.score, 0);
  assert.equal(stolen.blocked, true);

  const missing = scoreAssets([
    asset({ license: "", requiresCredit: false }),
    asset({ license: "", requiresCredit: true, attribution: "" }),
  ]);
  assert.ok(missing.score < 60);
  assert.equal(missing.blocked, true);
});
