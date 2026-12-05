// Shared handler for /api/risk/scans/[id]/media and /thumbnail: serve from local
// disk when the web app and worker share a machine, otherwise proxy the worker.
import { Readable } from "stream";
import { NextResponse } from "next/server";
import { streamRiskMedia } from "@/lib/risk/media";
import { workerBase, workerConfigured } from "@/lib/worker-client";

export async function serveRiskMedia(request: Request, id: string, kind: "media" | "thumbnail"): Promise<Response> {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return NextResponse.json({ error: "Invalid scan id." }, { status: 400 });
  const range = request.headers.get("range");
  try {
    const local = await streamRiskMedia(id, kind, range);
    if (local.status !== 404) {
      const body = local.body ? (Readable.toWeb(local.body) as unknown as ReadableStream) : local.message ?? null;
      return new Response(body, { status: local.status, headers: local.headers });
    }
  } catch {
    /* fall through to the worker */
  }
  if (!workerConfigured()) return NextResponse.json({ error: "Media not found." }, { status: 404 });
  const res = await fetch(`${workerBase()}/v1/risk/scans/${id}/${kind}`, {
    headers: { Authorization: `Bearer ${(process.env.WORKER_API_TOKEN ?? "").trim()}`, ...(range ? { Range: range } : {}) },
    cache: "no-store",
  }).catch(() => null);
  if (!res) return NextResponse.json({ error: "Worker unreachable." }, { status: 502 });
  const headers = new Headers();
  for (const h of ["content-type", "content-length", "content-range", "accept-ranges", "cache-control"]) {
    const v = res.headers.get(h);
    if (v) headers.set(h, v);
  }
  return new Response(res.body, { status: res.status, headers });
}
