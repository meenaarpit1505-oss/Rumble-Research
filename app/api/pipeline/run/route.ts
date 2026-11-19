import { NextResponse } from "next/server";
import { callWorker, WorkerUnavailable } from "@/lib/worker-client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST() {
  try {
    const response = await callWorker("/v1/pipeline/run", { method: "POST", body: {} });
    const payload = await response.json();
    return NextResponse.json(payload, { status: response.status });
  } catch (error) {
    if (error instanceof WorkerUnavailable) {
      return NextResponse.json({ started: false, error: error.message }, { status: 503 });
    }
    const message = error instanceof Error ? error.message : "Could not start the pipeline.";
    return NextResponse.json({ started: false, error: message }, { status: 500 });
  }
}
