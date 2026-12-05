import { existsSync } from "fs";
import { readFile, stat } from "fs/promises";
import path from "path";
import { NextResponse } from "next/server";
import { mediaBasename } from "@/lib/media-urls";
import { contentTypeFor, rendersDir, videoAssetsDir } from "@/lib/storage";
import { callWorker, WorkerUnavailable } from "@/lib/worker-client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

async function findLocalFile(safeName: string): Promise<string | null> {
  const dirs = Array.from(
    new Set([
      videoAssetsDir(),
      path.join(videoAssetsDir(), "tv-cache"),
      rendersDir(),
      path.resolve(process.cwd(), "public", "video-demo"),
      path.resolve(process.cwd(), "public", "tv-news"),
    ]),
  );
  for (const dir of dirs) {
    const root = path.resolve(dir);
    const candidate = path.resolve(root, safeName);
    if (candidate.startsWith(`${root}${path.sep}`) && existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

async function serveLocalFile(request: Request, filePath: string, safeName: string): Promise<NextResponse> {
  const info = await stat(filePath);
  const contentType = contentTypeFor(safeName);
  const range = request.headers.get("range");
  const data = await readFile(filePath);

  if (range && range.startsWith("bytes=")) {
    const [startRaw, endRaw] = range.replace(/bytes=/, "").split("-");
    const start = Math.max(0, Number.parseInt(startRaw, 10) || 0);
    const end = endRaw ? Math.min(info.size - 1, Number.parseInt(endRaw, 10)) : info.size - 1;
    if (start <= end && start < info.size) {
      const chunk = data.subarray(start, end + 1);
      return new NextResponse(chunk, {
        status: 206,
        headers: {
          "Content-Type": contentType,
          "Content-Length": String(chunk.byteLength),
          "Content-Range": `bytes ${start}-${end}/${info.size}`,
          "Accept-Ranges": "bytes",
          "Cache-Control": "private, max-age=60",
        },
      });
    }
  }

  return new NextResponse(data, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(info.size),
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=60",
    },
  });
}

export async function GET(request: Request, context: { params: Promise<{ name: string }> }) {
  const { name } = await context.params;
  const safe = mediaBasename(decodeURIComponent(name));
  if (!safe) return NextResponse.json({ error: "File name is not allowed." }, { status: 400 });
  try {
    const upstream = await callWorker(`/v1/files/${encodeURIComponent(safe)}`);
    if (!upstream.ok || !upstream.body) {
      const localFallback = await findLocalFile(safe);
      if (localFallback) {
        return await serveLocalFile(request, localFallback, safe);
      }
      const payload = await upstream.json().catch(() => ({ error: "The worker could not read that file." }));
      return NextResponse.json(payload, { status: upstream.status });
    }
    const headers = new Headers();
    const type = upstream.headers.get("content-type");
    const length = upstream.headers.get("content-length");
    if (type) headers.set("Content-Type", type);
    if (length) headers.set("Content-Length", length);
    headers.set("Accept-Ranges", "bytes");
    headers.set("Cache-Control", "private, max-age=60");
    return new NextResponse(upstream.body, { status: 200, headers });
  } catch (error) {
    const localFallback = await findLocalFile(safe);
    if (localFallback) {
      return await serveLocalFile(request, localFallback, safe);
    }
    if (error instanceof WorkerUnavailable) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    const message = error instanceof Error ? error.message : "Could not stream the file.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
