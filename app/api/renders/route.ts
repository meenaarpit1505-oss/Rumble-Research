import { NextResponse } from "next/server";
import { callWorker, WorkerUnavailable } from "@/lib/worker-client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { keyword?: string; channelId?: string; process?: boolean };
    if (!body.keyword?.trim() || !body.channelId?.trim()) {
      return NextResponse.json({ error: "A keyword and a channel are required." }, { status: 400 });
    }
    const response = await callWorker("/v1/renders", {
      method: "POST",
      body: { keyword: body.keyword.trim(), channelId: body.channelId.trim(), process: body.process !== false },
    });
    const payload = await response.json();
    return NextResponse.json(payload, { status: response.status });
  } catch (error) {
    if (error instanceof WorkerUnavailable) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    const message = error instanceof Error ? error.message : "Could not queue the render.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
