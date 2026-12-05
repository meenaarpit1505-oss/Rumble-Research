import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { directScript } from "@/lib/tv-news/director";
import { renderTvNewsFiles } from "@/lib/tv-news/render-ffmpeg";
import { SAMPLE_30_SCRIPT } from "@/lib/tv-news/sample-script";

const exec = promisify(execFile);

async function probe(file: string): Promise<string> {
  const { stdout } = await exec("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "stream=codec_name,width,height",
    "-of",
    "csv=p=0",
    file,
  ]);
  return stdout;
}

test("CI render of the 30 second sample writes H.264, AAC, a short, a thumbnail, and an SRT", async () => {
  process.env.TV_NEWS_CI = "1";
  const timeline = directScript(SAMPLE_30_SCRIPT, { preset: "heartland-desk", nowMs: 1_735_689_600_000 });
  const seconds = timeline.durationInFrames / timeline.fps;
  assert.ok(seconds >= 20 && seconds <= 90, `sample duration ${seconds}`);
  const root = await mkdtemp(path.join(tmpdir(), "heartland-ci-"));
  try {
    const outputs = await renderTvNewsFiles({
      timeline,
      outDir: path.join(root, "out"),
      workDir: path.join(root, "work"),
    });
    assert.equal(existsSync(outputs.landscape), true);
    assert.equal(existsSync(outputs.short), true);
    assert.equal(existsSync(outputs.thumbnail), true);
    assert.equal(existsSync(outputs.srt), true);
    const video = await probe(outputs.landscape);
    assert.match(video, /h264/);
    assert.match(video, /aac/);
    assert.match(video, /640,360/);
    const vertical = await probe(outputs.short);
    assert.match(vertical, /h264/);
    assert.match(vertical, /360,640/);
    assert.equal(outputs.thumbnails.length, 3);
    assert.ok(outputs.thumbnails.every((file) => existsSync(file)));
    assert.ok(outputs.shorts.length >= 1);
    assert.ok(outputs.baked.includes("captions"));
    assert.ok(outputs.baked.includes("data-card"));
    assert.ok(outputs.baked.includes("transition"));
    assert.equal(outputs.graphics, "ffmpeg");
    const second = await renderTvNewsFiles({
      timeline,
      outDir: path.join(root, "out-2"),
      workDir: path.join(root, "work"),
    });
    assert.equal(existsSync(second.landscape), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
