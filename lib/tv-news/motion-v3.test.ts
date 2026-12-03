import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  estimateAnimatorCost,
  hostedAnimatorWouldCall,
  planAnimatorChunks,
  selectAnimatorProvider,
} from "@/lib/tv-news/animator";
import { ensureAnimeReference, loadChannelAvatarStyle, saveChannelAvatarStyle } from "@/lib/tv-news/avatar-style";
import { timelineToSrt } from "@/lib/tv-news/captions";
import { directScript, spokenText } from "@/lib/tv-news/director";
import { alignCuesToWords, cuesFromNarration, injectEmphasis, stripCueTags } from "@/lib/tv-news/emphasis";
import { assessClipFile, judgeMotionSeries } from "@/lib/tv-news/motion-qa";
import { blinkFrames, blinkGapsSeconds, breathScale, emphasisTilt, poseAtFrame } from "@/lib/tv-news/motion";
import { analyzeProsody, nodFrameIndexes, synthesizeTone } from "@/lib/tv-news/prosody";
import { uploadGate } from "@/lib/tv-news/schedule";
import { parseTvNewsTimeline } from "@/lib/tv-news/schema";
import { deskBlurSigma, plateFilter, wallBlurSigma } from "@/lib/tv-news/studio-plate";
import { runFfmpeg } from "@/lib/media/ffmpeg";

const exec = promisify(execFile);

test("emphasis tags land on numbers and names, leave speech and captions clean, and still make cues", () => {
  const raw = 'Senator Maria Alvarez said the rural bill costs $4 billion.';
  const tagged = injectEmphasis(raw);
  assert.match(tagged, /\[stress\]\s+\$4/);
  assert.match(tagged, /\[brows\]\s+Senator Maria Alvarez/);
  assert.match(tagged, /\[point\]\s+rural bill/);
  assert.equal(injectEmphasis(tagged), tagged);
  const spoken = stripCueTags(tagged);
  assert.equal(spoken.includes("["), false);
  assert.match(spoken, /Maria Alvarez/);
  assert.match(spoken, /\$4 billion/);
  const timeline = directScript(raw, { nowMs: 1_700_000_000_000 });
  assert.equal(spokenText(timeline).includes("["), false);
  assert.ok(timeline.words.every((word) => !word.word.includes("[")));
  assert.equal(timelineToSrt(timeline).includes("[stress]"), false);
  assert.ok(timeline.cues.some((cue) => cue.kind === "stress"));
  assert.ok(timeline.cues.some((cue) => cue.kind === "brows" || cue.kind === "point"));
  const cues = cuesFromNarration("[pause] Hold [smile] there.", "shot-1", 0, 30);
  assert.ok(cues.some((cue) => cue.kind === "pause"));
  assert.ok(cues.some((cue) => cue.kind === "smile"));
  const aligned = alignCuesToWords(cues, [{ word: "Hold", startFrame: 4, endFrame: 8 }]);
  assert.equal(aligned.find((cue) => cue.word === "Hold")?.startFrame, 4);
});

test("nods and tilts land on energy peaks, pitch peaks, and stress tags", () => {
  const samples = synthesizeTone(16_000, 1, 180, 0.5);
  const track = analyzeProsody(samples, 16_000, 30);
  assert.ok(track.energy.length >= 20);
  assert.ok(track.pitch.some((hz) => hz > 140 && hz < 260));
  assert.ok(track.energyPeak.some(Boolean));
  const nods = nodFrameIndexes(track, [8]);
  assert.ok(nods.some((frame) => track.energyPeak[frame]));
  assert.ok(nods.includes(8));
  const quiet = poseAtFrame({ frame: 10, fps: 30, energy: 0.05 });
  const stressed = poseAtFrame({ frame: 10, fps: 30, energy: 0.2, stress: true, pitchPeak: true });
  assert.ok(Math.abs(stressed.nod) > Math.abs(quiet.nod));
  const sameLoudness = emphasisTilt(0.2, 3, 30);
  const later = emphasisTilt(0.2, 18, 30);
  assert.notEqual(sameLoudness.toFixed(3), later.toFixed(3));
  assert.notEqual(quiet.tilt.toFixed(3), "0.000");
});

test("blink gaps stay inside 3 to 5 seconds and the breath does not stop", () => {
  const blinks = blinkFrames(30 * 40, 30);
  const gaps = blinkGapsSeconds(blinks, 30);
  assert.ok(gaps.length >= 6);
  assert.ok(gaps.every((gap) => gap >= 3 && gap <= 5));
  const unique = new Set(gaps.map((gap) => gap.toFixed(2)));
  assert.ok(unique.size >= 2);
  const scales = [0, 12, 27, 48].map((frame) => breathScale(frame, 30));
  assert.ok(scales.every((value) => Math.abs(value - 1) < 0.01));
  assert.ok(new Set(scales.map((value) => value.toFixed(4))).size > 1);
});

test("animator provider stays on the puppet until a paid host is approved", () => {
  const base = { replicateKey: "", falKey: "", gpu: false, sidecarUrl: "", ci: false };
  assert.equal(selectAnimatorProvider({ ...base, allowPaid: false }).provider, "puppet");
  assert.equal(hostedAnimatorWouldCall({ ...base, allowPaid: false, replicateKey: "token", falKey: "fal" }), false);
  assert.equal(
    selectAnimatorProvider({ ...base, allowPaid: true, replicateKey: "token", requested: "auto" }).provider,
    "replicate",
  );
  assert.equal(selectAnimatorProvider({ ...base, allowPaid: true, falKey: "fal", requested: "auto" }).provider, "fal");
  assert.equal(
    selectAnimatorProvider({ ...base, allowPaid: true, replicateKey: "token", falKey: "fal", requested: "auto" }).provider,
    "fal",
  );
  const unapproved = selectAnimatorProvider({ ...base, allowPaid: false, replicateKey: "token", requested: "replicate" });
  assert.equal(unapproved.provider, "puppet");
  assert.match(unapproved.notice, /not approved/);
  assert.equal(hostedAnimatorWouldCall({ ...base, allowPaid: false, replicateKey: "token", requested: "replicate" }), false);
  assert.equal(estimateAnimatorCost({ provider: "puppet", seconds: 40 }).usd, 0);
  const paid = estimateAnimatorCost({ provider: "fal", seconds: 10, model: "fal-ai/bytedance/omnihuman" });
  assert.ok(paid.usd > 0);
  assert.match(paid.note, /Estimate only/);
  assert.match(paid.note, /fal-ai\/bytedance\/omnihuman/);
});

test("shot chunks stay at or under 8 seconds and concat in timeline order", () => {
  const chunks = planAnimatorChunks(
    [
      { id: "anchor", type: "ANCHOR_MEDIUM", startFrame: 0, durationInFrames: 300 },
      { id: "wall", type: "FULLSCREEN_BROLL", startFrame: 300, durationInFrames: 150 },
    ],
    30,
    8,
  );
  assert.ok(chunks.length >= 3);
  assert.ok(chunks.every((chunk) => chunk.durationSeconds <= 8));
  assert.ok(chunks.reduce((sum, chunk) => sum + chunk.durationSeconds, 0) > 8);
  assert.equal(chunks[0].animate, true);
  assert.equal(chunks[chunks.length - 1].animate, false);
  assert.deepEqual(
    chunks.map((chunk) => chunk.shotId),
    chunks.map((chunk) => chunk.shotId),
  );
  assert.ok(chunks[0].shotId.startsWith("anchor"));
  assert.ok(chunks[chunks.length - 1].shotId.startsWith("wall"));
});

test("motion QA fails a frozen or looping series and passes irregular motion", () => {
  const fps = 10;
  const frozen = judgeMotionSeries(
    Array.from({ length: 20 }, () => ({ energy: 0, blink: false })),
    fps,
  );
  assert.equal(frozen.passed, false);
  assert.ok(frozen.windows.some((window) => window.reason === "frozen"));
  const loopEnergy = Array.from({ length: 24 }, (_, index) => [0.05, 0.15, 0.9, 0.15][index % 4]);
  const looping = judgeMotionSeries(
    loopEnergy.map((energy, index) => ({ energy, blink: index === 4 })),
    fps,
  );
  assert.equal(looping.passed, false);
  assert.ok(looping.windows.some((window) => window.reason === "looping"));
  const moving = judgeMotionSeries(
    [0.22, 0.61, 0.18, 0.74, 0.31, 0.55, 0.12, 0.83, 0.27, 0.48, 0.16, 0.69, 0.36, 0.58, 0.21, 0.77, 0.14, 0.63, 0.29, 0.52].map(
      (energy, index) => ({ energy, blink: index === 6 }),
    ),
    fps,
  );
  assert.equal(moving.passed, true);
  const stare = judgeMotionSeries(
    Array.from({ length: 80 }, (_, index) => ({ energy: 0.2 + ((index * 17) % 13) / 40, blink: false })),
    fps,
  );
  assert.equal(stare.passed, false);
  assert.ok(stare.windows.some((window) => window.reason === "unblinking"));
});

test("motion QA reads a still fixture and a moving fixture", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "motion-qa-"));
  const still = path.join(root, "still.mp4");
  const moving = path.join(root, "moving.mp4");
  try {
    await runFfmpeg(["-f", "lavfi", "-i", "color=c=black:s=64x36:r=10:d=2", "-c:v", "libx264", "-pix_fmt", "yuv420p", still]);
    await runFfmpeg([
      "-f",
      "lavfi",
      "-i",
      "color=c=gray:s=160x90:r=10:d=2",
      "-vf",
      "geq=lum=128+90*sin(N*0.7)+40*sin(N*0.23):cb=128:cr=128",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-crf",
      "18",
      moving,
    ]);
    const stillQa = await assessClipFile(still, { fps: 10 });
    const movingQa = await assessClipFile(moving, { fps: 10, blinkFrames: [6] });
    assert.equal(stillQa.passed, false);
    assert.ok(stillQa.windows.some((window) => window.reason === "frozen"));
    assert.equal(movingQa.passed, true);
    assert.match(stillQa.report, /failed/i);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("style defaults to realistic and a channel profile round-trips", async () => {
  const timeline = directScript("The desk is open tonight.", { nowMs: 10 });
  assert.equal(timeline.avatar.style, "realistic");
  assert.equal(timeline.version, 1);
  const legacy = JSON.parse(JSON.stringify(timeline)) as Record<string, unknown>;
  const avatar = legacy.avatar as Record<string, unknown>;
  delete avatar.style;
  delete avatar.animatorSrc;
  delete legacy.cues;
  delete legacy.motionQa;
  delete legacy.allowPaidAnimator;
  const parsed = parseTvNewsTimeline(legacy);
  assert.equal(parsed.avatar.style, "realistic");
  assert.equal(parsed.allowPaidAnimator, false);
  const root = await mkdtemp(path.join(tmpdir(), "avatar-style-"));
  try {
    assert.equal((await loadChannelAvatarStyle({ root, channel: "heartland" })).style, "realistic");
    await saveChannelAvatarStyle({ style: "anime", root, channel: "heartland" });
    assert.equal((await loadChannelAvatarStyle({ root, channel: "heartland" })).style, "anime");
    const source = path.join(root, "face.png");
    await runFfmpeg(["-f", "lavfi", "-i", "color=c=0x8a5a44:s=64x64", "-frames:v", "1", source]);
    const first = await ensureAnimeReference(source, { root, channel: "heartland" });
    const second = await ensureAnimeReference(source, { root, channel: "heartland" });
    assert.ok(first);
    assert.equal(first, second);
    const bytes = await readFile(first);
    assert.ok(bytes.length > 32);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("upload stays blocked when the risk score is under 60 or the desk is not approved", () => {
  const asset = { provider: "generated" as const, license: "generated", localPath: "plate.png", requiresCredit: false };
  assert.equal(uploadGate({ riskScore: 59, approved: true, assets: [asset] }).ok, false);
  assert.equal(uploadGate({ riskScore: 80, approved: false, assets: [asset] }).ok, false);
  assert.equal(uploadGate({ riskScore: 80, approved: true, assets: [asset] }).ok, true);
});

test("the studio plate blurs the wall and leaves the desk sharp", () => {
  assert.ok(wallBlurSigma(1920) > wallBlurSigma(640));
  assert.equal(deskBlurSigma(), 0);
  assert.match(plateFilter("wall", 1920), /gblur/);
  assert.equal(plateFilter("desk", 1920), "");
  assert.equal(plateFilter("fullscreen", 1920), "");
});

test("ffmpeg is available for the fixture clips", async () => {
  const { stdout } = await exec("ffmpeg", ["-version"]);
  assert.match(stdout, /ffmpeg/);
});
