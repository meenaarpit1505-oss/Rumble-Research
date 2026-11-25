// Stream a scan's video (with HTTP Range support so the report can seek) or thumbnail.
import { createReadStream, existsSync } from "fs";
import { stat } from "fs/promises";
import path from "path";
import type { Readable } from "stream";
import { contentTypeFor } from "@/lib/storage";
import { getRiskScanRow } from "@/lib/risk/store";

export type MediaResponse = { status: number; headers: Record<string, string>; body?: Readable; message?: string };

export function parseRange(header: string | null, size: number): { start: number; end: number } | null {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null;
  let start: number;
  let end: number;
  if (m[1] === "") {
    const suffix = Number(m[2]);
    if (!suffix) return null;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) return null;
  return { start, end };
}

export async function streamRiskMedia(scanId: string, kind: "media" | "thumbnail", range: string | null): Promise<MediaResponse> {
  const row = await getRiskScanRow(scanId);
  const file = kind === "media" ? row?.filePath : row?.thumbnailPath;
  if (!row || !file || !existsSync(file)) return { status: 404, headers: { "Content-Type": "text/plain" }, message: "Media not found on this machine." };
  const info = await stat(file);
  const type = contentTypeFor(path.basename(file));
  const r = parseRange(range, info.size);
  if (range && !r) return { status: 416, headers: { "Content-Range": `bytes */${info.size}` }, message: "" };
  if (r) {
    return {
      status: 206,
      headers: { "Content-Type": type, "Accept-Ranges": "bytes", "Content-Range": `bytes ${r.start}-${r.end}/${info.size}`, "Content-Length": String(r.end - r.start + 1), "Cache-Control": "private, max-age=300" },
      body: createReadStream(file, { start: r.start, end: r.end }),
    };
  }
  return {
    status: 200,
    headers: { "Content-Type": type, "Accept-Ranges": "bytes", "Content-Length": String(info.size), "Cache-Control": "private, max-age=300" },
    body: createReadStream(file),
  };
}
