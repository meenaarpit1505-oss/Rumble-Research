import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const runId = new URL(request.url).searchParams.get("runId");
  try {
    const run = runId
      ? await prisma.pipelineRun.findUnique({ where: { id: runId } })
      : await prisma.pipelineRun.findFirst({ orderBy: { createdAt: "desc" } });
    const recent = await prisma.pipelineRun.findMany({
      orderBy: { createdAt: "desc" },
      take: 6,
      select: {
        id: true,
        status: true,
        trigger: true,
        createdAt: true,
        nicheCount: true,
        alertCount: true,
      },
    });
    if (!run) {
      return NextResponse.json({ run: null, logs: [], recent, active: false });
    }
    const logs = await prisma.runLog.findMany({
      where: { runId: run.id },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    return NextResponse.json({
      run,
      logs: logs.reverse(),
      recent,
      active: run.status === "queued" || run.status === "running",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not read pipeline status.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
