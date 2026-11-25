// Worker side of the risk scanner: a Postgres-backed queue (RiskScan rows with
// status=queued) polled by the worker, plus frame hashing for registered assets.
import { rm } from "fs/promises";
import { existsSync } from "fs";
import path from "path";
import { riskConfig } from "@/lib/risk/config";
import { downloadVideo } from "@/lib/risk/download";
import { extractMedia, probe, sha256File } from "@/lib/risk/extract";
import { runRiskPipeline } from "@/lib/risk/pipeline";
import { runPython } from "@/lib/risk/python";
import { LICENSING_RULES } from "@/lib/risk/rules/licensing";
import {
  claimNextRiskScan,
  failRiskScan,
  getRiskScanRow,
  loadAssetFingerprints,
  nextPendingAsset,
  saveAssetHashes,
  saveRiskResult,
  updateRiskProgress,
} from "@/lib/risk/store";
import type { ScanMetadata } from "@/lib/risk/types";

let draining = false;
let timer: NodeJS.Timeout | null = null;

export function scanWorkDir(scanId: string): string {
  return path.join(riskConfig().workDir, "scans", scanId);
}

export async function processRiskScan(scanId: string): Promise<void> {
  const row = await getRiskScanRow(scanId);
  if (!row) return;
  const workDir = scanWorkDir(scanId);
  const metadata: ScanMetadata = {
    title: row.title,
    description: row.description,
    tags: (() => {
      try {
        return JSON.parse(row.tags) as string[];
      } catch {
        return [];
      }
    })(),
    rumbleLicense: (["exclusive", "non_exclusive"].includes(row.rumbleLicense) ? row.rumbleLicense : "unknown") as ScanMetadata["rumbleLicense"],
  };
  try {
    if (row.sourceType !== "url" && (!row.filePath || !existsSync(row.filePath))) {
      throw new Error(`Video file not found on the worker: ${row.filePath ?? "(none)"}.`);
    }
    const result = await runRiskPipeline(
      {
        source: row.sourceType === "url" ? { type: "url", url: row.sourceUrl ?? "" } : { type: "file", path: row.filePath! },
        metadata,
        thumbnailPath: row.thumbnailPath,
        workDir,
      },
      {
        loadAssets: loadAssetFingerprints,
        onProgress: (stage, pct) => updateRiskProgress(scanId, stage, pct),
      },
    );
    await saveRiskResult(scanId, {
      filePath: result.filePath,
      metadata: result.metadata,
      durationSec: result.probe?.durationSec ?? null,
      fileSha256: result.fileSha256,
      thumbnailPath: result.thumbnailPath,
      transcript: result.transcript,
      checks: result.checks,
      report: result.report,
    });
    console.log(`[info] Risk scan ${scanId} done: score ${result.report.score}, ${result.report.flags.length} flags.`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`[error] Risk scan ${scanId} failed: ${msg}`);
    await failRiskScan(scanId, msg).catch(() => undefined);
  } finally {
    // Keep the downloaded/uploaded video and thumbnail for the preview; drop the bulky intermediates.
    await rm(path.join(workDir, "media", "chunks"), { recursive: true, force: true }).catch(() => undefined);
    await rm(path.join(workDir, "media", "audio-16k.wav"), { force: true }).catch(() => undefined);
  }
}

/** Fingerprint one pending ChannelAssetHash row: SHA-256 + keyframe pHashes. */
export async function hashPendingAsset(): Promise<string | null> {
  const asset = await nextPendingAsset();
  if (!asset) return null;
  const cfg = riskConfig();
  const dir = path.join(cfg.workDir, "assets", asset.id);
  try {
    let file = asset.filePath && existsSync(asset.filePath) ? asset.filePath : null;
    if (!file && asset.url) file = (await downloadVideo(cfg.ytDlpBin, asset.url, path.join(dir, "download"))).file;
    if (!file) throw new Error("No local file or downloadable URL.");
    const p = await probe(cfg.ffprobeBin, file);
    const ex = await extractMedia({ ffmpeg: cfg.ffmpegBin, file, workDir: path.join(dir, "media"), probe: { ...p, hasAudio: false }, intervalSec: cfg.keyframeIntervalSec, chunkSec: cfg.audioChunkSec });
    const res = await runPython<{ hashes: Array<{ path: string; phash: string; detail?: number }> }>("phash", { images: ex.frames.map((f) => f.path) }, { workDir: dir });
    // Keep only informative, distinct frames: flat frames collide with unrelated videos.
    const frameHashes = [...new Set(res.hashes.filter((h) => h.detail === undefined || h.detail >= LICENSING_RULES.MIN_FRAME_DETAIL).map((h) => h.phash))];
    await saveAssetHashes(asset.id, { fileSha256: await sha256File(file), frameHashes, durationSec: p.durationSec });
  } catch (e) {
    await saveAssetHashes(asset.id, { error: e instanceof Error ? e.message : String(e) });
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
  return asset.id;
}

/** Run queued scans (one at a time; each scan already runs its checks in parallel), then pending asset hashes. */
export async function drainRiskQueue(): Promise<number> {
  if (draining) return 0;
  draining = true;
  let n = 0;
  try {
    for (;;) {
      const id = await claimNextRiskScan();
      if (!id) break;
      await processRiskScan(id);
      n += 1;
    }
    while (await hashPendingAsset()) n += 1;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (!/does not exist|Can't reach database/i.test(msg)) console.error(`[error] Risk queue: ${msg}`);
  } finally {
    draining = false;
  }
  return n;
}

export function kickRiskQueue(): void {
  void drainRiskQueue();
}

export function startRiskQueue(): void {
  if (timer) return;
  const ms = riskConfig().pollMs;
  timer = setInterval(() => void drainRiskQueue(), ms);
  timer.unref?.();
  void drainRiskQueue();
  console.log(`[info] Risk scanner queue polling every ${Math.round(ms / 1000)}s.`);
}
