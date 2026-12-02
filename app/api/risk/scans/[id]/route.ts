import { NextResponse } from "next/server";
import { z } from "zod";
import { friendlyDbError, prisma } from "@/lib/db";
import { nudgeWorker } from "@/lib/risk/service";
import { getRiskReport, requeueRiskScan } from "@/lib/risk/store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const IdSchema = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/);

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!IdSchema.safeParse(id).success) return NextResponse.json({ error: "Invalid scan id." }, { status: 400 });
  try {
    const report = await getRiskReport(id);
    if (!report) return NextResponse.json({ error: "Scan not found." }, { status: 404 });
    return NextResponse.json(report);
  } catch (error) {
    return NextResponse.json({ error: friendlyDbError(error, "Could not load the report.") }, { status: 500 });
  }
}

/** { action: "rerun" } re-queues the scan (e.g. after adding API keys). */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!IdSchema.safeParse(id).success) return NextResponse.json({ error: "Invalid scan id." }, { status: 400 });
  const body = (await request.json().catch(() => ({}))) as { action?: string };
  if (body.action !== "rerun") return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  try {
    await requeueRiskScan(id);
    await nudgeWorker();
    return NextResponse.json({ ok: true }, { status: 202 });
  } catch (error) {
    return NextResponse.json({ error: friendlyDbError(error, "Could not re-run the scan.") }, { status: 500 });
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!IdSchema.safeParse(id).success) return NextResponse.json({ error: "Invalid scan id." }, { status: 400 });
  try {
    await prisma.riskScan.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: friendlyDbError(error, "Could not delete the scan.") }, { status: 500 });
  }
}
