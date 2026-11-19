import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  try {
    const niche = await prisma.niche.findUnique({
      where: { id },
      include: {
        videos: { orderBy: { position: "asc" } },
        run: { select: { trigger: true, status: true, createdAt: true } },
      },
    });
    if (!niche) return NextResponse.json({ error: "Niche not found." }, { status: 404 });
    return NextResponse.json({
      niche: {
        ...niche,
        titles: parseJson(niche.titles, []),
        variants: parseJson(niche.variants || "null", null),
        scoreBreakdown: parseJson(niche.scoreBreakdown, null),
        runTrigger: niche.run.trigger,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load the niche.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

function parseJson<T>(value: string, fallback: T): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}
