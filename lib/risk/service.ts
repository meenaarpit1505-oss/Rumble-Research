// Web-side glue for the risk scanner API routes: validation, file intake, and a
// best-effort nudge to the worker (which also polls the queue on its own).
import { existsSync } from "fs";
import { stat } from "fs/promises";
import path from "path";
import { z } from "zod";
import { riskConfig } from "@/lib/risk/config";
import { createRiskScan } from "@/lib/risk/store";
import { callWorker, workerConfigured } from "@/lib/worker-client";

export const VIDEO_EXTENSIONS = /\.(mp4|mov|m4v|mkv|webm|avi|wmv|flv|mpg|mpeg)$/i;

export function sanitizeFileName(raw: string): string {
  const base = path.basename(raw || "video.mp4").replace(/[^a-zA-Z0-9._-]/g, "-").replace(/-+/g, "-").slice(-120);
  return base && base !== "." && base !== ".." ? base : `video-${Date.now()}.mp4`;
}

export function uploadsDir(): string {
  return path.join(riskConfig().workDir, "uploads");
}

const MetaFields = {
  title: z.string().trim().max(300).default(""),
  description: z.string().max(10_000).default(""),
  tags: z
    .union([z.array(z.string().trim().max(100)), z.string().max(4000)])
    .default([])
    .transform((v) => (Array.isArray(v) ? v : v.split(",")).map((t) => t.trim()).filter(Boolean).slice(0, 60)),
  rumbleLicense: z.enum(["exclusive", "non_exclusive", "unknown"]).default("unknown"),
};

export const CreateScanSchema = z.discriminatedUnion("source", [
  z.object({ source: z.literal("upload"), uploadId: z.string().min(1).max(200), ...MetaFields }),
  z.object({ source: z.literal("url"), url: z.string().url().max(2000), ...MetaFields }),
  z.object({ source: z.literal("path"), path: z.string().min(1).max(1000), ...MetaFields }),
]);
export type CreateScanInput = z.infer<typeof CreateScanSchema>;

export class ScanInputError extends Error {}

export async function createScanFromInput(input: CreateScanInput) {
  const metadata = { title: input.title, description: input.description, tags: input.tags, rumbleLicense: input.rumbleLicense };
  if (input.source === "url") {
    const u = new URL(input.url);
    if (!["http:", "https:"].includes(u.protocol)) throw new ScanInputError("Only http(s) URLs are supported.");
    return createRiskScan({ sourceType: "url", sourceUrl: input.url, metadata });
  }
  if (input.source === "upload") {
    const name = sanitizeFileName(input.uploadId);
    const file = path.join(uploadsDir(), name);
    if (!existsSync(file)) throw new ScanInputError("Upload not found. Upload the file again.");
    return createRiskScan({ sourceType: "upload", filePath: file, fileName: name.replace(/^\d+-/, ""), metadata });
  }
  // Local path (pre-upload check of a file already on this computer, e.g. a Video Generator render).
  const file = path.resolve(input.path.trim().replace(/^"|"$/g, ""));
  if (!VIDEO_EXTENSIONS.test(file)) throw new ScanInputError("That path is not a video file (.mp4, .mov, .mkv, .webm...).");
  if (workerIsLocal() || !workerConfigured()) {
    const info = await stat(file).catch(() => null);
    if (!info?.isFile()) throw new ScanInputError(`File not found: ${file}`);
  }
  return createRiskScan({ sourceType: "path", filePath: file, fileName: path.basename(file), metadata });
}

function workerIsLocal(): boolean {
  const base = (process.env.WORKER_URL ?? "").trim();
  return /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?/i.test(base);
}

/** Tell the worker to look at the queue now. The worker polls anyway, so failures are fine. */
export async function nudgeWorker(): Promise<{ worker: "notified" | "unreachable" | "not_configured" }> {
  if (!workerConfigured()) return { worker: "not_configured" };
  try {
    const res = await callWorker("/v1/risk/kick", { method: "POST", body: {} });
    return { worker: res.ok ? "notified" : "unreachable" };
  } catch {
    return { worker: "unreachable" };
  }
}

export const RegisterAssetSchema = z.object({
  kind: z.enum(["own", "reference"]).default("own"),
  platform: z.string().trim().min(1).max(40),
  channelName: z.string().trim().max(200).default(""),
  externalId: z.string().trim().min(1).max(300),
  url: z.string().url().max(2000).nullish(),
  title: z.string().trim().max(500).default(""),
  filePath: z.string().max(1000).nullish(),
  fileSha256: z.string().regex(/^[0-9a-fA-F]{64}$/).nullish(),
  frameHashes: z.array(z.string().regex(/^[0-9a-fA-F]{8,64}$/)).max(20_000).default([]),
  durationSec: z.number().positive().nullish(),
});
