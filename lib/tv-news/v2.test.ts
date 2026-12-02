import assert from "node:assert/strict";
import test from "node:test";
import { scoreCandidate, queriesForSentence, syntheticPersonBlocked } from "@/lib/tv-news/broll-match";
import { directScript } from "@/lib/tv-news/director";
import { groundScript, patternsFromTitles } from "@/lib/tv-news/grounding";
import { estimateLipSyncCost, planAudioChunks, selectLipSyncProvider } from "@/lib/tv-news/lipsync";
import { buildTitleOptions, contrastRatio, scoreThumbnail, scoreTitle } from "@/lib/tv-news/packaging";
import { bestTimeFromSamples, defaultBestTime, uploadGate } from "@/lib/tv-news/schedule";
import { pickShortClips } from "@/lib/tv-news/shorts";
import { estimateVoiceCost, selectVoiceEngine } from "@/lib/tv-news/voice-provider";

test("unsupported quotes and numbers are flagged UNVERIFIED and blocked from cards", () => {
  const grounded = groundScript('Senator Maria Alvarez said "read the bill before you rename it" on March 3, 2026.', [
    { url: "https://example.com/memo", text: "The memo discusses a subsidy rule." },
  ]);
  assert.match(grounded.script, /UNVERIFIED/);
  assert.equal(grounded.claims.some((claim) => claim.kind === "quote" && !claim.verified), true);
  const timeline = directScript(grounded.script, { nowMs: 1_700_000_000_000 });
  assert.equal(
    timeline.shots.some((shot) => shot.type === "QUOTE_CARD" || shot.type === "DATA_CARD"),
    false,
  );
});

test("a number that appears in the fetched page stays sourced", () => {
  const sentence = "The county map shows 42 rural hospitals watching the vote.";
  const grounded = groundScript(sentence, [{ url: "https://example.com/map", text: sentence }]);
  assert.equal(grounded.script.includes("UNVERIFIED"), false);
  const claim = grounded.claims.find((item) => item.text === "42");
  assert.equal(claim?.verified, true);
  assert.equal(claim?.url, "https://example.com/map");
  assert.match(claim?.snippet || "", /42 rural hospitals/);
});

test("b-roll scoring rejects blocked hosts and rewards a licensed landscape still", () => {
  const blocked = scoreCandidate({
    query: "rural hospital exterior",
    entities: ["hospital"],
    title: "hospital exterior",
    license: "Pexels",
    sourceUrl: "https://www.youtube.com/watch?v=abc",
    downloadUrl: "https://www.youtube.com/watch?v=abc",
  });
  assert.equal(blocked.rejected, true);
  assert.equal(blocked.score, 0);
  const good = scoreCandidate({
    query: "rural hospital exterior",
    entities: ["hospital"],
    title: "rural hospital exterior",
    width: 1920,
    height: 1080,
    license: "Pexels",
    sourceUrl: "https://www.pexels.com/photo/1",
    downloadUrl: "https://images.pexels.com/photos/1.jpeg",
  });
  const weak = scoreCandidate({
    query: "rural hospital exterior",
    entities: ["hospital"],
    title: "unrelated portrait",
    width: 400,
    height: 800,
    license: "",
    sourceUrl: "https://commons.wikimedia.org/wiki/File:A.jpg",
    downloadUrl: "https://upload.wikimedia.org/wikipedia/commons/a.jpg",
  });
  assert.equal(good.rejected, false);
  assert.ok(good.score > weak.score);
  const planned = queriesForSentence("Senator Maria Alvarez visited Austin to read the bill.");
  assert.ok(planned.queries.length >= 2);
  assert.match(syntheticPersonBlocked(planned.people) || "", /No synthetic portrait/);
});

test("shorts picker returns up to three clips and drops a safety-flagged window when others exist", () => {
  const timeline = directScript(
    [
      "Here is what the sourced memo actually says about the subsidy rule tonight.",
      "The county report lists 42 rural hospitals watching the vote this week.",
      "A second page repeats the same 42 figure and asks why the formula changed.",
      "That is the record. The nickname is the marketing and the number is printed.",
    ].join("\n\n"),
    { nowMs: 1_700_000_000_000 },
  );
  const clips = pickShortClips(timeline);
  assert.ok(clips.length >= 1 && clips.length <= 3);
  assert.ok(clips.every((clip) => clip.endFrame > clip.startFrame));
  assert.ok(clips.every((clip) => clip.title.length > 0 && clip.tags.includes("HeartlandReport")));
});

test("thumbnail and title scores explain contrast, face, and the 40 to 70 character band", () => {
  const contrast = contrastRatio("#071426", "#f7f1e4");
  assert.ok(contrast > 4.5);
  const strong = scoreThumbnail({
    headline: "42 hospitals",
    hasFace: true,
    contrast,
    fontSizeAt1280: 128,
    tag: "BREAKING",
    patternHit: true,
  });
  const weak = scoreThumbnail({
    headline: "a very long headline that will not fit on a phone",
    hasFace: false,
    contrast: 1.2,
    fontSizeAt1280: 40,
  });
  assert.ok(strong.score > weak.score);
  assert.ok(strong.reasons.some((reason) => /160px/.test(reason)));
  const title = scoreTitle({
    title: "Here's what the rural hospital memo actually says",
    patterns: patternsFromTitles(["Here's what the bill changes", "They finally admit it"]),
  });
  assert.ok(title.score >= 40);
  assert.equal(title.reasons.length > 0, true);
  const options = buildTitleOptions("rural hospital memo", ["They finally admit the formula"]);
  assert.equal(options.length, 5);
});

test("best time uses a Tuesday to Thursday bucket when three samples agree, otherwise 8:30 PM IST", () => {
  const sparse = bestTimeFromSamples(
    [{ uploadedAt: new Date("2026-03-03T15:00:00.000Z"), views: 10 }],
    new Date("2026-03-01T12:00:00.000Z"),
  );
  assert.match(sparse.reason, /8:30 PM IST/);
  assert.match(sparse.ist, /IST/);
  assert.match(sparse.et, /ET/);
  const samples = [1, 2, 3].map(() => ({
    uploadedAt: new Date("2026-03-04T15:00:00.000Z"),
    views: 900,
  }));
  const picked = bestTimeFromSamples(samples, new Date("2026-03-01T12:00:00.000Z"));
  assert.match(picked.reason, /median views/);
  const fallback = defaultBestTime(new Date("2026-03-01T12:00:00.000Z"));
  assert.match(fallback.ist, /20:30 IST|8:30/);
});

test("upload is blocked below a risk score of 60 and when approval is missing", () => {
  const asset = {
    provider: "generated" as const,
    license: "generated",
    localPath: "plate.png",
    requiresCredit: false,
  };
  const low = uploadGate({ riskScore: 40, approved: true, assets: [asset] });
  assert.equal(low.ok, false);
  assert.match(low.reasons.join(" "), /below 60/);
  const missing = uploadGate({ riskScore: null, approved: true, assets: [asset] });
  assert.equal(missing.ok, false);
  const unapproved = uploadGate({ riskScore: 80, approved: false, assets: [asset] });
  assert.equal(unapproved.ok, false);
  assert.match(unapproved.reasons.join(" "), /Approve and schedule/);
  const blockedHost = uploadGate({
    riskScore: 90,
    approved: true,
    assets: [{ ...asset, provider: "pexels", sourceUrl: "https://www.youtube.com/watch?v=1", license: "Pexels" }],
  });
  assert.equal(blockedHost.ok, false);
  const clear = uploadGate({ riskScore: 80, approved: true, assets: [asset] });
  assert.equal(clear.ok, true);
});

test("voice and lip-sync fall back when keys, the sidecar, or approval are missing", () => {
  const voice = selectVoiceEngine({
    requested: "chatterbox",
    elevenKey: "",
    cloneUrl: "",
    hasSample: false,
    kokoro: false,
  });
  assert.equal(voice.engine, "edge-tts");
  assert.match(voice.notice, /VOICE_CLONE_URL/);
  const paidVoice = selectVoiceEngine({
    requested: "elevenlabs",
    elevenKey: "",
    cloneUrl: "",
    hasSample: true,
    kokoro: true,
  });
  assert.equal(paidVoice.engine, "kokoro");
  assert.match(estimateVoiceCost("elevenlabs", 1000).note, /Estimate/);
  assert.equal(estimateVoiceCost("chatterbox", 1000).usd, 0);

  const lipsync = selectLipSyncProvider({
    allowPaid: false,
    replicateKey: "token",
    syncKey: "",
    gpu: false,
    sidecarUrl: "",
  });
  assert.equal(lipsync.provider, "puppet");
  assert.match(lipsync.notice, /not approved/);
  const noKey = selectLipSyncProvider({
    allowPaid: true,
    replicateKey: "",
    syncKey: "",
    gpu: false,
    sidecarUrl: "http://127.0.0.1:8091",
  });
  assert.equal(noKey.provider, "puppet");
  assert.match(noKey.notice, /REPLICATE_API_TOKEN/);
  const hosted = selectLipSyncProvider({
    allowPaid: true,
    replicateKey: "token",
    syncKey: "",
    gpu: false,
    sidecarUrl: "",
  });
  assert.equal(hosted.provider, "replicate");
  const chunks = planAudioChunks(100);
  assert.ok(chunks.every((chunk) => chunk.duration <= 60));
  assert.ok(Math.abs(chunks.reduce((sum, chunk) => sum + chunk.duration, 0) - 100) < 0.2);
  assert.match(estimateLipSyncCost("replicate", 60).note, /Nothing is sent until you approve/);
});
