// Orchestrator: Ingest -> FFmpeg extraction -> parallel audio / visual / NLP
// checks -> aggregator. Every check is isolated: a missing key or Python
// package marks that check "skipped" and the scan carries on.
import path from "path";
import { aggregate, type AggregateResult } from "@/lib/risk/aggregate";
import { riskConfig, type RiskConfig } from "@/lib/risk/config";
import { downloadVideo } from "@/lib/risk/download";
import { extractMedia, probe, sha256File, type Extraction, type ProbeResult } from "@/lib/risk/extract";
import { classifyWithLlm, openAiCompatibleClient, type ChatClient } from "@/lib/risk/llm";
import { BinaryMissing } from "@/lib/risk/proc";
import { sampleChunks, selectFingerprintProvider, type AudioFingerprintProvider } from "@/lib/risk/providers/fingerprint";
import { classifyNsfw, type NsfwImage } from "@/lib/risk/providers/nsfw";
import { runPython } from "@/lib/risk/python";
import { fingerprintFlags, type ChunkMatch } from "@/lib/risk/rules/fingerprint";
import { licensingFlags, type AssetFingerprint } from "@/lib/risk/rules/licensing";
import { piiFlags } from "@/lib/risk/rules/pii";
import { computeProfanityStats, profanityFlags, wordsFromTranscript } from "@/lib/risk/rules/profanity";
import { adKeywordFlags, spamFlags } from "@/lib/risk/rules/spam";
import { metadataSpans, ocrSpans, transcriptSpans } from "@/lib/risk/rules/text";
import { nsfwFlags, screenTextFlags } from "@/lib/risk/rules/visual";
import {
  CHECK_IDS,
  CHECK_LABEL,
  SkipCheck,
  type CheckId,
  type CheckResult,
  type FrameHash,
  type OcrFrame,
  type RiskFlagDraft,
  type ScanMetadata,
  type TextSpan,
  type Transcript,
} from "@/lib/risk/types";

export type PipelineInput = {
  source: { type: "file"; path: string } | { type: "url"; url: string };
  metadata: ScanMetadata;
  thumbnailPath?: string | null;
  workDir: string;
};

export type PipelineDeps = {
  config?: RiskConfig;
  loadAssets?: () => Promise<AssetFingerprint[]>;
  llmClient?: ChatClient | null;
  fingerprint?: AudioFingerprintProvider | null;
  onProgress?: (stage: string, progress: number) => void | Promise<void>;
};

export type PipelineResult = {
  filePath: string;
  metadata: ScanMetadata;
  probe: ProbeResult | null;
  fileSha256: string | null;
  thumbnailPath: string | null;
  transcript: Transcript | null;
  checks: CheckResult[];
  report: AggregateResult;
};

type CheckOutput = { flags: RiskFlagDraft[]; note?: string | null; provider?: string | null };

export async function runRiskPipeline(input: PipelineInput, deps: PipelineDeps = {}): Promise<PipelineResult> {
  const cfg = deps.config ?? riskConfig();
  const checks = new Map<CheckId, CheckResult>();
  const allFlags: RiskFlagDraft[] = [];
  const progress = async (stage: string, pct: number) => {
    try {
      await deps.onProgress?.(stage, pct);
    } catch {
      /* progress is best-effort */
    }
  };

  async function check(id: CheckId, fn: () => Promise<CheckOutput>): Promise<CheckOutput | null> {
    const t0 = Date.now();
    try {
      const out = await fn();
      allFlags.push(...out.flags);
      checks.set(id, { id, label: CHECK_LABEL[id], status: "ran", reason: out.note ?? null, durationMs: Date.now() - t0, flagCount: out.flags.length, provider: out.provider ?? null });
      return out;
    } catch (e) {
      const skipped = e instanceof SkipCheck || e instanceof BinaryMissing;
      const reason = e instanceof Error ? e.message : String(e);
      checks.set(id, { id, label: CHECK_LABEL[id], status: skipped ? "skipped" : "failed", reason, durationMs: Date.now() - t0, flagCount: 0 });
      if (!skipped) console.warn(`[warn] Risk check ${id} failed: ${reason}`);
      return null;
    }
  }
  const skip = (id: CheckId, reason: string) =>
    checks.set(id, { id, label: CHECK_LABEL[id], status: "skipped", reason, durationMs: 0, flagCount: 0 });

  // 1. Ingest
  await progress("ingest", 5);
  let filePath = "";
  let metadata = { ...input.metadata };
  let thumbnailPath = input.thumbnailPath ?? null;
  const state: { probed: ProbeResult | null; sha: string | null } = { probed: null, sha: null };
  const ingest = await check("ingest", async () => {
    if (input.source.type === "url") {
      const dl = await downloadVideo(cfg.ytDlpBin, input.source.url, path.join(input.workDir, "download"));
      filePath = dl.file;
      metadata = {
        ...metadata,
        title: metadata.title || dl.title,
        description: metadata.description || dl.description,
        tags: metadata.tags.length ? metadata.tags : dl.tags,
      };
      thumbnailPath = thumbnailPath ?? dl.thumbnailPath;
    } else filePath = input.source.path;
    try {
      state.probed = await probe(cfg.ffprobeBin, filePath);
    } catch (e) {
      if (e instanceof BinaryMissing) throw new Error("ffprobe/ffmpeg is not installed. Install ffmpeg and put it on PATH (or set FFMPEG_PATH / FFPROBE_PATH).");
      throw e;
    }
    state.sha = await sha256File(filePath);
    const p = state.probed!;
    return { flags: [], note: `${p.durationSec ? `${Math.round(p.durationSec)}s` : "unknown length"}, ${p.width ?? "?"}x${p.height ?? "?"}, audio ${p.hasAudio ? "yes" : "no"}` };
  });

  // Metadata-only checks still run when the media can't be read.
  const metaSpans = metadataSpans(metadata);
  const probed = state.probed;
  const fileSha256 = state.sha;
  if (!ingest || !probed) {
    for (const id of CHECK_IDS) if (!checks.has(id) && !["spam_links", "ad_keywords", "pii"].includes(id)) skip(id, "Video could not be ingested.");
    await check("spam_links", async () => ({ flags: spamFlags(metaSpans, { allowedDomains: cfg.allowedLinkDomains }) }));
    await check("ad_keywords", async () => ({ flags: adKeywordFlags(metaSpans) }));
    await check("pii", async () => ({ flags: piiFlags(metaSpans) }));
    return finish();
  }
  const p: ProbeResult = probed;

  // 2. FFmpeg extraction
  await progress("extract", 15);
  const holder: { ex: Extraction | null } = { ex: null };
  await check("extract", async () => {
    holder.ex = await extractMedia({ ffmpeg: cfg.ffmpegBin, file: filePath, workDir: path.join(input.workDir, "media"), probe: p, intervalSec: cfg.keyframeIntervalSec, chunkSec: cfg.audioChunkSec, thumbnailPath });
    const e = holder.ex!;
    thumbnailPath = e.thumbnailPath;
    return { flags: [], note: `${e.frames.length} keyframes, ${e.chunks.length} audio chunks` };
  });
  const x: Extraction | null = holder.ex;
  await progress("analyze", 25);

  // 3. Parallel checks
  const noAudio = !x || !x.audioPath ? (p.hasAudio ? "Audio extraction failed." : "The video has no audio track.") : null;
  const noFrames = !x || !x.frames.length ? (p.hasVideo ? "Keyframe extraction failed." : "The file has no video track.") : null;
  const pyDir = input.workDir;
  let done = 0;
  const tick = async (stage: string) => {
    done += 1;
    await progress(stage, 25 + Math.round((done / 8) * 65));
  };

  const fingerprintP = (async () => {
    if (noAudio) return skip("audio_fingerprint", noAudio);
    const provider = deps.fingerprint === undefined ? selectFingerprintProvider(cfg) : deps.fingerprint ?? { skipReason: "Disabled." };
    if ("skipReason" in provider) return skip("audio_fingerprint", provider.skipReason);
    await check("audio_fingerprint", async () => {
      const chunks = sampleChunks(x!.chunks, cfg.fingerprintMaxChunks);
      const matches: ChunkMatch[] = [];
      let errors = 0;
      for (const c of chunks) {
        try {
          matches.push(...(await provider.identify(c)));
        } catch (e) {
          errors += 1;
          if (errors >= 3 && matches.length === 0) throw e;
        }
      }
      return {
        flags: fingerprintFlags(matches, cfg.audioChunkSec),
        provider: provider.name,
        note: `${chunks.length}/${x!.chunks.length} chunks checked${errors ? `, ${errors} errors` : ""}`,
      };
    });
    await tick("audio_fingerprint");
  })();

  const frameHashP: Promise<FrameHash[] | null> = (async () => {
    if (noFrames) {
      skip("frame_hash", noFrames);
      return null;
    }
    const out = await check("frame_hash", async () => {
      const res = await runPython<{ hashes: Array<{ path: string; phash: string }> }>("phash", { images: x!.frames.map((f) => f.path) }, { workDir: pyDir });
      return { flags: [], note: `${res.hashes.length} frame hashes`, provider: "imagehash", hashes: res.hashes } as CheckOutput & { hashes: Array<{ path: string; phash: string }> };
    });
    await tick("frame_hash");
    if (!out) return null;
    const byPath = new Map((out as CheckOutput & { hashes: Array<{ path: string; phash: string }> }).hashes.map((h) => [path.resolve(h.path), h.phash]));
    return x!.frames.map((f) => ({ index: f.index, timeSec: f.timeSec, phash: byPath.get(path.resolve(f.path)) ?? "" })).filter((f) => f.phash);
  })();

  const ocrP: Promise<OcrFrame[] | null> = (async () => {
    if (noFrames) {
      skip("screen_text", noFrames);
      return null;
    }
    if (cfg.ocrEngine === "none") {
      skip("screen_text", "Disabled (RISK_OCR_ENGINE=none).");
      return null;
    }
    let frames: OcrFrame[] = [];
    await check("screen_text", async () => {
      const sample = sampleChunks(x!.frames, cfg.ocrMaxFrames);
      const res = await runPython<{ engine: string; frames: Array<{ path: string; text: string; confidence?: number }> }>(
        "ocr",
        { images: sample.map((f) => f.path), engine: cfg.ocrEngine, tesseractCmd: cfg.tesseractCmd || null },
        { workDir: pyDir },
      );
      const byPath = new Map(res.frames.map((f) => [path.resolve(f.path), f]));
      frames = sample.map((f) => ({ index: f.index, timeSec: f.timeSec, text: byPath.get(path.resolve(f.path))?.text ?? "", confidence: byPath.get(path.resolve(f.path))?.confidence }));
      const withText = frames.filter((f) => f.text.trim()).length;
      return { flags: screenTextFlags(ocrSpans(frames, cfg.keyframeIntervalSec), cfg.keyframeIntervalSec), provider: res.engine, note: `${sample.length} frames read, ${withText} with text` };
    });
    await tick("screen_text");
    return checks.get("screen_text")?.status === "ran" ? frames : null;
  })();

  const transcriptP: Promise<Transcript | null> = (async () => {
    if (noAudio) {
      skip("transcribe", noAudio);
      return null;
    }
    let transcript: Transcript | null = null;
    await check("transcribe", async () => {
      transcript = await runPython<Transcript>(
        "transcribe",
        { audio: x!.audioPath, model: cfg.whisperModel, device: cfg.whisperDevice, computeType: cfg.whisperComputeType },
        { workDir: pyDir },
      );
      const t = transcript as Transcript;
      return { flags: [], provider: `faster-whisper ${cfg.whisperModel}`, note: `${t.segments.length} segments, language ${t.language ?? "?"}` };
    });
    await tick("transcribe");
    return transcript;
  })();

  const nsfwP = (async () => {
    const images: NsfwImage[] = [];
    if (!noFrames) for (const f of sampleChunks(x!.frames, cfg.nsfwMaxFrames)) images.push({ index: f.index, path: f.path, timeSec: f.timeSec, kind: "frame" });
    if (thumbnailPath && !images.some((i) => path.resolve(i.path) === path.resolve(thumbnailPath!))) images.push({ index: -1, path: thumbnailPath, timeSec: null, kind: "thumbnail" });
    else if (thumbnailPath) images.find((i) => path.resolve(i.path) === path.resolve(thumbnailPath!))!.kind = "frame";
    if (!images.length) return skip("nsfw", noFrames ?? "No frames or thumbnail.");
    await check("nsfw", async () => {
      const res = await classifyNsfw(cfg, images, pyDir);
      return { flags: nsfwFlags(res.frames, cfg.keyframeIntervalSec), provider: res.provider, note: `${images.length} images (incl. thumbnail)` };
    });
    await tick("nsfw");
  })();

  // Licensing needs frame hashes (if any) + DB assets.
  const licensingP = (async () => {
    const frames = (await frameHashP) ?? [];
    await check("licensing", async () => {
      const assets = deps.loadAssets ? await deps.loadAssets() : [];
      if (!assets.length) throw new SkipCheck("No registered channel assets yet. Add your YouTube/other videos under 'Your other channels'.");
      const flags = licensingFlags({ fileSha256, title: metadata.title, frames, intervalSec: cfg.keyframeIntervalSec, rumbleLicense: metadata.rumbleLicense, assets });
      return { flags, note: `${assets.length} assets compared${frames.length ? "" : " (title + file hash only; no frame hashes)"}` };
    });
    await tick("licensing");
  })();

  // Text checks need transcript + OCR.
  const textP = (async () => {
    const [transcript, ocrFrames] = await Promise.all([transcriptP, ocrP]);
    const tSpans = transcriptSpans(transcript);
    const oSpans = ocrFrames ? ocrSpans(ocrFrames, cfg.keyframeIntervalSec) : [];
    const spans: TextSpan[] = [...metaSpans, ...tSpans, ...oSpans];
    const textNote = `${tSpans.length} speech + ${oSpans.length} screen-text spans + metadata`;

    await check("pii", async () => ({ flags: piiFlags(spans), note: textNote }));
    await check("spam_links", async () => ({ flags: spamFlags(spans, { allowedDomains: cfg.allowedLinkDomains }), note: textNote }));
    await check("ad_keywords", async () => ({ flags: adKeywordFlags(spans), note: textNote }));
    if (!transcript) skip("profanity", checks.get("transcribe")?.reason ?? "No transcript.");
    else
      await check("profanity", async () => {
        const stats = computeProfanityStats(wordsFromTranscript(transcript), p.durationSec);
        return { flags: profanityFlags(stats), note: `${stats.hits.length} hits, ${stats.perMinute}/min, first 60s weighted ${stats.openingWeighted}` };
      });

    const client = deps.llmClient === undefined ? (cfg.llm ? openAiCompatibleClient(cfg.llm) : null) : deps.llmClient;
    if (!client) skip("tos_llm", "No LLM key. Set LLM_API_KEY (+ LLM_BASE_URL, LLM_MODEL) for any OpenAI-compatible provider.");
    else if (!tSpans.length && !oSpans.length) skip("tos_llm", "No transcript or on-screen text to review.");
    else
      await check("tos_llm", async () => {
        const res = await classifyWithLlm([...metaSpans.filter((s) => s.source === "title"), ...tSpans, ...oSpans], { client, title: metadata.title, maxChars: cfg.llmMaxChars });
        return { flags: res.flags, provider: cfg.llm?.model ?? "custom", note: `${res.batches} batch(es), ${res.retries} JSON retries${res.invalidBatches ? `, ${res.invalidBatches} batch(es) unusable` : ""}` };
      });
    await tick("text_checks");
    return transcript;
  })();

  const [, , , transcript] = await Promise.all([fingerprintP, nsfwP, licensingP, textP]);
  await progress("aggregate", 95);
  return finish(transcript);

  function finish(transcript: Transcript | null = null): PipelineResult {
    const ordered = CHECK_IDS.map((id) => checks.get(id) ?? { id, label: CHECK_LABEL[id], status: "skipped" as const, reason: "Not reached.", durationMs: 0, flagCount: 0 });
    return {
      filePath,
      metadata,
      probe: state.probed,
      fileSha256: state.sha,
      thumbnailPath,
      transcript,
      checks: ordered,
      report: aggregate(allFlags, ordered),
    };
  }
}
