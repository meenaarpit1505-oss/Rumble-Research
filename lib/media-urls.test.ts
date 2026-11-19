import assert from "node:assert/strict";
import test from "node:test";
import { mediaBasename, mediaHref } from "./media-urls";
import { passwordsMatch } from "./password";

test("media names reject paths and accept render files", () => {
  assert.equal(mediaBasename("../etc/passwd"), null);
  assert.equal(mediaBasename("folder/secret.mp4"), "secret.mp4");
  assert.equal(mediaBasename("cmw-long.mp4"), "cmw-long.mp4");
  assert.equal(mediaHref("s3://bucket/renders/clip.mp4"), "/api/media/clip.mp4");
  assert.equal(mediaHref("https://cdn.example/renders/clip.mp4"), "https://cdn.example/renders/clip.mp4");
  assert.equal(mediaHref(""), null);
});

test("password compare does not treat a shorter prefix as a match", () => {
  assert.equal(passwordsMatch("radar-secret", "radar-secret"), true);
  assert.equal(passwordsMatch("radar-secret", "radar-secret-extra"), false);
  assert.equal(passwordsMatch("radar-secret", "radar"), false);
  assert.equal(passwordsMatch("", ""), true);
});
