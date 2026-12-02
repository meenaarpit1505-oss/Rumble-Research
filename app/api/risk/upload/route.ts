import { createWriteStream } from "fs";
import { mkdir, rm } from "fs/promises";
import path from "path";
import { Readable, Transform } from "stream";
import { pipeline } from "stream/promises";
import type { ReadableStream as WebReadableStream } from "stream/web";
import { NextResponse } from "next/server";
import { riskConfig } from "@/lib/risk/config";
import { sanitizeFileName, uploadsDir, VIDEO_EXTENSIONS } from "@/lib/risk/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Streams the raw request body to disk (no multipart buffering), so multi-GB
// files work on the local app. Send: POST with the file as the body and the
// original name in the X-File-Name header.
export async function POST(request: Request) {
  const rawName = decodeURIComponent(request.headers.get("x-file-name") ?? "");
  const name = sanitizeFileName(rawName);
  if (!VIDEO_EXTENSIONS.test(name)) {
    return NextResponse.json({ error: "Upload a video file (.mp4, .mov, .mkv, .webm...)." }, { status: 400 });
  }
  if (!request.body) return NextResponse.json({ error: "Empty upload." }, { status: 400 });
  const max = riskConfig().maxUploadBytes;
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > max) {
    return NextResponse.json({ error: `File is larger than RISK_MAX_UPLOAD_MB (${Math.round(max / 1048576)} MB).` }, { status: 413 });
  }
  const dir = uploadsDir();
  await mkdir(dir, { recursive: true });
  const stored = `${Date.now()}-${name}`;
  const dest = path.join(dir, stored);
  let bytes = 0;
  const limiter = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      bytes += chunk.length;
      if (bytes > max) cb(new Error("too large"));
      else cb(null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(request.body as unknown as WebReadableStream<Uint8Array>), limiter, createWriteStream(dest));
  } catch (error) {
    await rm(dest, { force: true }).catch(() => undefined);
    const tooLarge = error instanceof Error && error.message === "too large";
    return NextResponse.json({ error: tooLarge ? "File is too large." : "Upload failed." }, { status: tooLarge ? 413 : 500 });
  }
  if (bytes === 0) {
    await rm(dest, { force: true }).catch(() => undefined);
    return NextResponse.json({ error: "Empty upload." }, { status: 400 });
  }
  return NextResponse.json({ uploadId: stored, bytes }, { status: 201 });
}
