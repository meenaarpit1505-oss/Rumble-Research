import { NextResponse } from "next/server";
import { friendlyDbError, prisma } from "@/lib/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    const [alerts, unreadCount] = await Promise.all([
      prisma.alertItem.findMany({
        orderBy: { createdAt: "desc" },
        take: 40,
      }),
      prisma.alertItem.count({ where: { read: false } }),
    ]);
    return NextResponse.json({
      unreadCount,
      alerts: alerts.map((a) => ({
        id: a.id,
        type: a.type,
        severity: a.severity,
        title: a.title,
        message: a.message,
        url: a.url,
        channelName: a.channelName,
        read: a.read,
        notifiedExternal: a.notifiedExternal,
        createdAt: a.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    return NextResponse.json(
      { error: friendlyDbError(error, "Could not load alerts.") },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { action?: string; id?: string };
    if (body.action === "mark_read") {
      if (body.id) {
        await prisma.alertItem.updateMany({
          where: { id: body.id },
          data: { read: true },
        });
      } else {
        await prisma.alertItem.updateMany({
          where: { read: false },
          data: { read: true },
        });
      }
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (error) {
    return NextResponse.json(
      { error: friendlyDbError(error, "Could not update alerts.") },
      { status: 500 },
    );
  }
}
