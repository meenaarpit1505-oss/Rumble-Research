import { NextResponse } from "next/server";
import { mediaBasename } from "@/lib/media-urls";
import { callWorker, WorkerUnavailable } from "@/lib/worker-client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(_request: Request, context: { params: Promise<{ name: string }> }) {
  const { name } = await context.params;
  const safe = mediaBasename(decodeURIComponent(name));
  if (!safe) return NextResponse.json({ error: "File name is not allowed." }, { status: 400 });
  try {
    const upstream = await callWorker(`/v1/files/${encodeURIComponent(safe)}`);
    if (!upstream.ok || !upstream.body) {
      const payload = await upstream.json().catch(() => ({ error: "The worker could not read that file." }));
      return NextResponse.json(payload, { status: upstream.status });
    }
    const headers = new Headers();
    const type = upstream.headers.get("content-type");
    const length = upstream.headers.get("content-length");
    if (type) headers.set("Content-Type", type);
    if (length) headers.set("Content-Length", length);
    headers.set("Cache-Control", "private, max-age=60");
    return new NextResponse(upstream.body, { status: 200, headers });
  } catch (error) {
    if (error instanceof WorkerUnavailable) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    const message = error instanceof Error ? error.message : "Could not stream the file.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
