import { NextResponse } from "next/server";
import { envCapabilities, fullCapabilities } from "@/lib/risk/capabilities";
import { callWorker, workerConfigured } from "@/lib/worker-client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// The worker runs the scans, so ask it first. When it's down, probe this
// machine (same PC in the local setup), and on serverless show env keys only.
export async function GET() {
  if (workerConfigured()) {
    try {
      const res = await callWorker("/v1/risk/capabilities");
      if (res.ok) return NextResponse.json({ source: "worker", ...(await res.json()) });
    } catch {
      /* fall back */
    }
  }
  if (process.env.VERCEL) return NextResponse.json({ source: "env", capabilities: envCapabilities(), python: null });
  try {
    return NextResponse.json({ source: "local", ...(await fullCapabilities()) });
  } catch {
    return NextResponse.json({ source: "env", capabilities: envCapabilities(), python: null });
  }
}
