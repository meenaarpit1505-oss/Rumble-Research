import assert from "node:assert/strict";
import test from "node:test";
import { aggregate, computeSafetyScore, mergeFlags, SCORE_WEIGHTS, verdictFor } from "@/lib/risk/aggregate";
import { parseRange } from "@/lib/risk/media";
import { AcrCloudProvider, parseAcrResponse, sampleChunks } from "@/lib/risk/providers/fingerprint";
import { fingerprintFlags } from "@/lib/risk/rules/fingerprint";
import { frameRanges, hammingHex, licensingFlags, titleSimilarity } from "@/lib/risk/rules/licensing";
import { findPii, luhnValid, piiFlags } from "@/lib/risk/rules/pii";
import { computeProfanityStats, profanityFlags, profanityWeight, wordsFromTranscript } from "@/lib/risk/rules/profanity";
import { adKeywordFlags, extractUrls, spamFlags } from "@/lib/risk/rules/spam";
import { ocrSpans } from "@/lib/risk/rules/text";
import { nsfwFlags, screenTextFlags } from "@/lib/risk/rules/visual";
import type { CheckResult, RiskFlagDraft, TextSpan, TimedWord } from "@/lib/risk/types";

const flag = (o: Partial<RiskFlagDraft>): RiskFlagDraft => ({
  severity: "WARNING",
  category: "profanity",
  checkId: "profanity",
  title: "t",
  startSec: 0,
  endSec: 1,
  confidence: 1,
  evidence: "",
  ...o,
});

// ---------------- aggregator / scoring
test("no flags scores 100 and is safe", () => {
  const r = computeSafetyScore([]);
  assert.equal(r.score, 100);
  assert.equal(verdictFor(r.score, 0), "safe");
});

test("severity weights and category decay", () => {
  const { BASE_PENALTY, CATEGORY_DECAY } = SCORE_WEIGHTS;
  assert.equal(computeSafetyScore([flag({ severity: "WARNING", confidence: 1 })]).score, 100 - BASE_PENALTY.WARNING);
  assert.equal(computeSafetyScore([flag({ severity: "INFO", confidence: 0.5 })]).score, 100 - BASE_PENALTY.INFO * 0.5);
  // Two warnings in the same category: second one decays.
  const two = computeSafetyScore([flag({}), flag({})]);
  assert.equal(two.score, Math.round(100 - BASE_PENALTY.WARNING * (1 + CATEGORY_DECAY)));
  // Two warnings in different categories: no decay.
  const diff = computeSafetyScore([flag({}), flag({ category: "external_links" })]);
  assert.equal(diff.score, 100 - 2 * BASE_PENALTY.WARNING);
  // Many hits in one category converge instead of going to zero.
  const many = computeSafetyScore(Array.from({ length: 50 }, () => flag({})));
  assert.ok(many.score > 100 - BASE_PENALTY.WARNING / (1 - CATEGORY_DECAY) - 1);
});

test("a confident CRITICAL caps the score and forces do_not_upload", () => {
  const r = computeSafetyScore([flag({ severity: "CRITICAL", category: "copyright_music", confidence: 0.9 })]);
  assert.equal(r.capped, true);
  assert.ok(r.score <= SCORE_WEIGHTS.CRITICAL_CAP);
  assert.equal(verdictFor(r.score, 1), "do_not_upload");
  const weak = computeSafetyScore([flag({ severity: "CRITICAL", category: "copyright_music", confidence: 0.5 })]);
  assert.equal(weak.capped, false);
  assert.equal(weak.score, 85);
});

test("mergeFlags merges overlapping / adjacent ranges of the same kind only", () => {
  const merged = mergeFlags([
    flag({ startSec: 10, endSec: 12, confidence: 0.5, evidence: "a" }),
    flag({ startSec: 13, endSec: 15, confidence: 0.8, evidence: "b" }),
    flag({ startSec: 30, endSec: 31 }),
    flag({ startSec: 11, endSec: 12, severity: "CRITICAL" }),
    flag({ startSec: null, endSec: null, title: "x" }),
    flag({ startSec: null, endSec: null, title: "x", evidence: "dup" }),
  ]);
  assert.equal(merged.length, 4);
  const first = merged.find((f) => f.startSec === 10)!;
  assert.equal(first.endSec, 15);
  assert.equal(first.confidence, 0.8);
  assert.match(first.evidence, /a \| b/);
  assert.ok(merged.every((f) => f.remediation.length > 10), "every flag gets a remediation tip");
  assert.equal(merged[0].startSec, null, "untimed flags sort first");
});

test("aggregate counts tiers and coverage ignores ingest/extract", () => {
  const checks: CheckResult[] = [
    { id: "ingest", label: "", status: "ran", reason: null, durationMs: 0, flagCount: 0 },
    { id: "profanity", label: "", status: "ran", reason: null, durationMs: 0, flagCount: 1 },
    { id: "tos_llm", label: "", status: "skipped", reason: "no key", durationMs: 0, flagCount: 0 },
  ];
  const r = aggregate([flag({}), flag({ severity: "INFO", category: "external_links", startSec: null })], checks);
  assert.deepEqual(r.counts, { CRITICAL: 0, WARNING: 1, INFO: 1 });
  assert.equal(r.coverage, 0.5);
});

// ---------------- profanity
const words = (list: Array<[string, number]>): TimedWord[] => list.map(([word, start]) => ({ word, start, end: start + 0.4 }));

test("profanity weights: strong, mild, censored, clean", () => {
  assert.deepEqual(profanityWeight("Fucking!"), { weight: 1, strong: true });
  assert.deepEqual(profanityWeight("damn"), { weight: 0.3, strong: false });
  assert.equal(profanityWeight("f***").strong, true);
  assert.equal(profanityWeight("hello").weight, 0);
  assert.equal(profanityWeight("Scunthorpe").weight, 0);
  assert.equal(profanityWeight("class").weight, 0);
});

test("profanity in the first 60s is weighted and flagged as WARNING", () => {
  const w = words([["this", 1], ["is", 2], ["fucking", 5], ["crazy", 6], ["shit", 20], ["ok", 120], ["damn", 200]]);
  const stats = computeProfanityStats(w, 300);
  assert.equal(stats.hits.length, 3);
  assert.equal(stats.openingWeighted, 2);
  assert.equal(stats.weightedTotal, 2.3);
  // (2.3 + 2 * (2 - 1)) / 5 minutes
  assert.equal(stats.weightedDensity, 0.86);
  const flags = profanityFlags(stats);
  const opening = flags.find((f) => f.title.includes("first 60"));
  assert.ok(opening);
  assert.equal(opening!.severity, "WARNING");
  assert.equal(opening!.startSec, 5);
  assert.ok(!opening!.evidence.includes("fucking"), "evidence is masked");
});

test("clean speech produces no profanity flags; heavy density is a WARNING", () => {
  assert.equal(profanityFlags(computeProfanityStats(words([["hello", 1], ["world", 2]]), 60)).length, 0);
  const heavy = Array.from({ length: 20 }, (_, i) => ["shit", 70 + i * 5] as [string, number]);
  const flags = profanityFlags(computeProfanityStats(words(heavy), 240));
  assert.ok(flags.some((f) => f.severity === "WARNING" && f.startSec === null));
});

test("wordsFromTranscript spreads words when there are no word timestamps", () => {
  const w = wordsFromTranscript({ language: "en", durationSec: 10, segments: [{ id: 0, start: 0, end: 4, text: "a b c d", words: [] }] });
  assert.equal(w.length, 4);
  assert.equal(w[2].start, 2);
});

// ---------------- PII
test("PII regexes find emails, phones, SSNs, cards (Luhn), addresses, Aadhaar, PAN", () => {
  const text = "Call 555-123-4567 or mail john.doe@example.com. SSN 123-45-6789. Card 4111 1111 1111 1111. He lives at 42 Maple Street now. Aadhaar 2345 6789 0123, PAN ABCDE1234F, phone +91 98765 43210";
  const kinds = findPii(text).map((m) => m.kind);
  for (const k of ["phone", "email", "ssn", "credit_card", "street_address", "aadhaar", "pan"]) assert.ok(kinds.includes(k as never), `missing ${k}: ${kinds}`);
  assert.equal(luhnValid("4111111111111111"), true);
  assert.equal(luhnValid("4111111111111112"), false);
  assert.equal(findPii("Card 4111 1111 1111 1112").filter((m) => m.kind === "credit_card").length, 0);
  assert.equal(findPii("In 2024 the vote was 52 to 48 and 1,000 people came.").length, 0);
});

test("piiFlags: CRITICAL for an address in speech, INFO for a contact email in the description", () => {
  const spans: TextSpan[] = [
    { id: "seg-1", source: "transcript", start: 12, end: 15, text: "go visit him at 1600 Pennsylvania Avenue tonight" },
    { id: "description", source: "description", start: null, end: null, text: "Business: me@mychannel.com" },
  ];
  const flags = piiFlags(spans);
  const addr = flags.find((f) => f.meta?.kind === "street_address")!;
  assert.equal(addr.severity, "CRITICAL");
  assert.equal(addr.startSec, 12);
  const email = flags.find((f) => f.meta?.kind === "email")!;
  assert.equal(email.severity, "INFO");
  assert.ok(!email.evidence.includes("me@mychannel.com"), "value is redacted");
});

// ---------------- spam / links / ad keywords
test("extractUrls finds bare and full URLs but not emails", () => {
  const urls = extractUrls("Visit https://bit.ly/abc, rumble.com/c/me and www.example.org/page. Mail me@site.com");
  assert.deepEqual(urls.map((u) => u.host), ["bit.ly", "rumble.com", "example.org"]);
});

test("spamFlags: shorteners WARNING, allowlisted domains ignored, solicitation, crypto scam CRITICAL", () => {
  const spans: TextSpan[] = [
    { id: "description", source: "description", start: null, end: null, text: "Support: https://bit.ly/x https://rumble.com/c/me https://shop.example.com DM me for a promo" },
    { id: "seg-2", source: "transcript", start: 40, end: 44, text: "send me bitcoin and I will double your money" },
  ];
  const flags = spamFlags(spans, { allowedDomains: ["rumble.com"] });
  assert.ok(flags.some((f) => f.category === "external_links" && f.severity === "WARNING" && f.evidence.includes("bit.ly")));
  assert.ok(flags.some((f) => f.category === "external_links" && f.severity === "INFO" && f.evidence.includes("shop.example.com")));
  assert.ok(!flags.some((f) => f.evidence.includes("rumble.com/c/me")));
  assert.ok(flags.some((f) => f.title.startsWith("'DM / WhatsApp me'")));
  const scam = flags.find((f) => f.severity === "CRITICAL")!;
  assert.equal(scam.startSec, 40);
});

test("spamFlags: keyword stuffing and all-caps title", () => {
  const spans: TextSpan[] = [
    { id: "title", source: "title", start: null, end: null, text: "TRUMP NEWS TRUMP NEWS TRUMP TODAY" },
    { id: "tags", source: "tags", start: null, end: null, text: "trump, trump news, trump 2026" },
  ];
  const flags = spamFlags(spans, { allowedDomains: [] });
  assert.ok(flags.some((f) => f.title.includes("Keyword stuffing")));
  assert.ok(flags.some((f) => f.title === "All-caps title"));
});

test("adKeywordFlags: title words and transcript density", () => {
  const title: TextSpan = { id: "title", source: "title", start: null, end: null, text: "Mass shooting massacre footage" };
  const tx: TextSpan[] = Array.from({ length: 6 }, (_, i) => ({ id: `seg-${i}`, source: "transcript" as const, start: i * 10, end: i * 10 + 9, text: `${i === 3 ? "the massacre and the beheading were gruesome" : "people talked about the economy today in detail"} and more words here to pad it` }));
  const flags = adKeywordFlags([title, ...tx]);
  assert.equal(flags.find((f) => f.startSec === null)?.severity, "WARNING");
  const speech = flags.find((f) => f.startSec !== null)!;
  assert.equal(speech.startSec, 30, "points at the densest segment");
  assert.equal(adKeywordFlags([{ id: "title", source: "title", start: null, end: null, text: "Daily news recap" }]).length, 0);
});

// ---------------- OCR / visual / NSFW
test("screenTextFlags: stock watermark CRITICAL, long broadcast run escalates", () => {
  const frames = [
    ...Array.from({ length: 4 }, (_, i) => ({ index: i, timeSec: i * 2, text: "shutterstock" })),
    ...Array.from({ length: 30 }, (_, i) => ({ index: 10 + i, timeSec: 20 + i * 2, text: "FOX NEWS ALERT" })),
    { index: 80, timeSec: 160, text: "ESPN" },
  ];
  const flags = screenTextFlags(ocrSpans(frames, 2), 2);
  assert.equal(flags.find((f) => f.category === "copyright_stock")?.severity, "CRITICAL");
  const fox = flags.find((f) => f.title.includes("FOX NEWS"))!;
  assert.equal(fox.severity, "CRITICAL");
  assert.equal(fox.startSec, 20);
  assert.equal(flags.find((f) => f.title.includes("ESPN"))?.severity, "INFO");
});

test("nsfwFlags maps NudeNet labels; thumbnail flags are untimed", () => {
  const flags = nsfwFlags(
    [
      { index: 0, timeSec: 4, kind: "frame", detections: [{ label: "FACE_FEMALE", score: 0.9 }] },
      { index: 1, timeSec: 6, kind: "frame", detections: [{ label: "FEMALE_BREAST_EXPOSED", score: 0.8 }] },
      { index: -1, timeSec: null, kind: "thumbnail", detections: [{ label: "BUTTOCKS_COVERED", score: 0.7 }] },
    ],
    2,
  );
  assert.equal(flags.length, 2);
  assert.equal(flags[0].severity, "CRITICAL");
  assert.equal(flags[1].startSec, null);
  assert.equal(flags[1].severity, "WARNING");
});

// ---------------- licensing / pHash
test("hammingHex and titleSimilarity", () => {
  assert.equal(hammingHex("ffff0000ffff0000", "ffff0000ffff0000"), 0);
  assert.equal(hammingHex("ffff0000ffff0000", "ffff0000ffff0001"), 1);
  assert.equal(hammingHex("ff", "ffff"), Number.POSITIVE_INFINITY);
  assert.ok(titleSimilarity("The Truth About Inflation (Official Video)", "the truth about inflation!") > 0.95);
  assert.ok(titleSimilarity("Cooking pasta at home", "Election results tonight") < 0.4);
});

test("licensingFlags: own-asset duplicates are INFO, reference clips CRITICAL", () => {
  const own = ["ffff0000ffff0000", "ffff0000ffff00f0", "ffff0000ffff0f00", "ffff0000fffff000", "ffff00000fff0000", "ffff0000f0ff0000"];
  const refHashes = ["0123456789abcdef", "0123456789abcd00", "0123456789ab00ef", "01234567890000ef"];
  const frames = Array.from({ length: 10 }, (_, i) => ({ index: i, timeSec: i * 2, phash: i < 6 ? own[i] : refHashes[i - 6], detail: 20 }));
  const flags = licensingFlags({
    fileSha256: "aa",
    title: "My great video",
    frames,
    intervalSec: 2,
    rumbleLicense: "exclusive",
    assets: [
      { id: "1", kind: "own", platform: "youtube", channelName: "me", externalId: "yt1", url: null, title: "other", fileSha256: null, frameHashes: own },
      { id: "2", kind: "own", platform: "x", channelName: "me", externalId: "x1", url: null, title: "My Great Video!", fileSha256: null, frameHashes: [] },
      { id: "3", kind: "reference", platform: "local", channelName: "", externalId: "clip", url: null, title: "NFL clip", fileSha256: null, frameHashes: refHashes },
    ],
  });
  const frameDup = flags.find((f) => f.title.includes("60% of frames"))!;
  assert.equal(frameDup.severity, "INFO");
  assert.equal(frameDup.category, "licensing_conflict");
  assert.ok(flags.some((f) => f.title.startsWith("Title matches your x video")));
  const ref = flags.find((f) => f.category === "copyright_reference")!;
  assert.equal(ref.severity, "CRITICAL");
  assert.equal(ref.startSec, 12);
  assert.deepEqual(frameRanges([{ index: 0, timeSec: 0, phash: "" }, { index: 1, timeSec: 2, phash: "" }, { index: 5, timeSec: 10, phash: "" }], 2).map((r) => r.frames), [2, 1]);
});

// ---------------- fingerprint providers
test("fingerprintFlags: consecutive chunks of one track merge into a CRITICAL", () => {
  const m = (i: number, title = "Song") => ({ chunkIndex: i, startSec: i * 12, endSec: i * 12 + 12, title, artist: "Band", score: 0.9, kind: "music" as const });
  const flags = fingerprintFlags([m(0), m(1), m(5, "Other")], 12);
  assert.equal(flags.length, 2);
  assert.equal(flags[0].severity, "CRITICAL");
  assert.equal(flags[0].endSec, 24);
  assert.equal(flags[1].severity, "WARNING");
});

test("ACRCloud signature and response parsing", () => {
  const sig = AcrCloudProvider.sign("key", "secret", "1700000000");
  assert.match(sig, /^[A-Za-z0-9+/]+=*$/);
  const chunk = { index: 2, path: "x.mp3", startSec: 24, endSec: 36 };
  assert.deepEqual(parseAcrResponse({ status: { code: 1001 } }, chunk), []);
  const hits = parseAcrResponse({ status: { code: 0 }, metadata: { music: [{ title: "Hit", artists: [{ name: "A" }], score: 92 }] } }, chunk);
  assert.equal(hits[0].score, 0.92);
  assert.equal(hits[0].startSec, 24);
  assert.throws(() => parseAcrResponse({ status: { code: 3001, msg: "Missing/Invalid Access Key" } }, chunk));
  assert.equal(sampleChunks([1, 2, 3, 4, 5, 6], 3).length, 3);
});

test("parseRange for video seeking", () => {
  assert.deepEqual(parseRange("bytes=0-", 100), { start: 0, end: 99 });
  assert.deepEqual(parseRange("bytes=10-19", 100), { start: 10, end: 19 });
  assert.deepEqual(parseRange("bytes=-10", 100), { start: 90, end: 99 });
  assert.equal(parseRange("bytes=200-", 100), null);
});

test("locate pins a match inside a transcript segment to its words", async () => {
  const { locate } = await import("@/lib/risk/rules/text");
  const text = "call me now or go to 42 Maple Street tonight";
  const words = text.split(" ").map((word, i) => ({ word, start: i, end: i + 0.9 }));
  const span: TextSpan = { id: "seg-0", source: "transcript", start: 0, end: 12, text, words };
  const idx = text.indexOf("42 Maple Street");
  assert.deepEqual(locate(span, idx, "42 Maple Street".length), { start: 6, end: 8.9 });
  const flags = piiFlags([span]);
  assert.equal(flags[0].startSec, 6);
  assert.deepEqual(locate({ ...span, words: undefined }, idx, 5), { start: 0, end: 12 });
});

test("pickRumbleMp4 prefers the best rendition at or below 720p", async () => {
  const { pickRumbleMp4 } = await import("@/lib/risk/download");
  assert.equal(pickRumbleMp4({ ua: { mp4: { "360": { url: "a360" }, "720": { url: "a720" }, "1080": { url: "a1080" } } } }), "a720");
  assert.equal(pickRumbleMp4({ ua: { mp4: { "1080": { url: "a1080" } } } }), "a1080");
  assert.equal(pickRumbleMp4({ u: { mp4: { url: "fallback" } } }), "fallback");
  assert.equal(pickRumbleMp4({}), null);
});

test("licensingFlags ignores flat / repeated frames (no false duplicate on similar slides)", () => {
  const flat = Array.from({ length: 6 }, (_, i) => ({ index: i, timeSec: i * 2, phash: "c8c8c8c837373737", detail: 20 }));
  const asset = { id: "1", kind: "own" as const, platform: "youtube", channelName: "", externalId: "a", url: null, title: "x", fileSha256: null, frameHashes: ["c8c8c8c837373737"] };
  assert.equal(licensingFlags({ fileSha256: null, title: "", frames: flat, intervalSec: 2, rumbleLicense: "unknown", assets: [asset] }).length, 0, "one repeated hash is not evidence");
  const lowDetail = Array.from({ length: 6 }, (_, i) => ({ index: i, timeSec: i * 2, phash: `c8c8c8c83737373${i}`, detail: 3 }));
  assert.equal(licensingFlags({ fileSha256: null, title: "", frames: lowDetail, intervalSec: 2, rumbleLicense: "unknown", assets: [{ ...asset, frameHashes: lowDetail.map((f) => f.phash) }] }).length, 0, "low-detail frames are ignored");
});
