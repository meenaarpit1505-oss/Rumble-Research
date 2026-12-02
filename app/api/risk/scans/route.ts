import { NextResponse } from "next/server";
import { friendlyDbError } from "@/lib/db";
import { createScanFromInput, CreateScanSchema, nudgeWorker, ScanInputError } from "@/lib/risk/service";
import { listRiskScans } from "@/lib/risk/store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    return NextResponse.json({ scans: await listRiskScans(30) });
  } catch (error) {
    return NextResponse.json({ error: friendlyDbError(error, "Could not load risk scans."), scans: [] }, { status: 500 });
  }
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Send JSON." }, { status: 400 });
  }
  const parsed = CreateScanSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ") }, { status: 400 });
  }
  try {
    const scan = await createScanFromInput(parsed.data);
    const nudge = await nudgeWorker();
    const note =
      nudge.worker === "notified"
        ? null
        : nudge.worker === "not_configured"
          ? "Scan queued. Set WORKER_URL and WORKER_API_TOKEN and start the worker (npm run worker) to process it."
          : "Scan queued, but the worker did not answer. Start it with npm run worker; it picks up queued scans automatically.";
    return NextResponse.json({ id: scan.id, status: scan.status, note }, { status: 202 });
  } catch (error) {
    if (error instanceof ScanInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ error: friendlyDbError(error, "Could not create the scan.") }, { status: 500 });
  }
}
