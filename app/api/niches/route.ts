import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const SORTS = {
  score: { opportunityScore: "desc" },
  velocity: { velocity: "desc" },
  saturation: { saturation24h: "asc" },
  outlier: { maxOutlierRatio: "desc" },
  newest: { createdAt: "desc" },
} as const;

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const cpmTier = params.get("cpmTier") || undefined;
  const category = params.get("category") || undefined;
  const q = params.get("q")?.trim().toLowerCase() || undefined;
  const minScore = Number(params.get("minScore") || "0");
  const from = params.get("from");
  const to = params.get("to");
  const sortKey = params.get("sort") || "score";
  const limit = Math.min(100, Math.max(1, Number(params.get("limit") || "50")));
  const offset = Math.max(0, Number(params.get("offset") || "0"));
  const orderBy = SORTS[sortKey as keyof typeof SORTS] ?? SORTS.score;

  const where: Prisma.NicheWhereInput = {};
  if (cpmTier && cpmTier !== "all") where.cpmTier = cpmTier;
  if (category && category !== "all") where.category = category;
  if (q) where.keyword = { contains: q };
  if (Number.isFinite(minScore) && minScore > 0) where.opportunityScore = { gte: minScore };
  if (from || to) {
    where.createdAt = {};
    if (from) where.createdAt.gte = new Date(`${from}T00:00:00.000Z`);
    if (to) where.createdAt.lte = new Date(`${to}T23:59:59.999Z`);
  }

  try {
    const [total, rows, categories] = await Promise.all([
      prisma.niche.count({ where }),
      prisma.niche.findMany({
        where,
        orderBy,
        take: limit,
        skip: offset,
        include: {
          run: { select: { trigger: true, createdAt: true, status: true } },
          _count: { select: { videos: true } },
        },
      }),
      prisma.niche.findMany({
        distinct: ["category"],
        select: { category: true },
        orderBy: { category: "asc" },
      }),
    ]);
    return NextResponse.json({
      total,
      limit,
      offset,
      categories: categories.map((row) => row.category),
      niches: rows.map((row) => ({
        id: row.id,
        keyword: row.keyword,
        category: row.category,
        velocity: row.velocity,
        saturation24h: row.saturation24h,
        avgViews: row.avgViews,
        medianViews: row.medianViews,
        avgOutlierRatio: row.avgOutlierRatio,
        maxOutlierRatio: row.maxOutlierRatio,
        smallChannelWins: row.smallChannelWins,
        cpmTier: row.cpmTier,
        cpmMultiplier: row.cpmMultiplier,
        opportunityScore: row.opportunityScore,
        alertSent: row.alertSent,
        createdAt: row.createdAt,
        videoCount: row._count.videos,
        runTrigger: row.run.trigger,
        runStatus: row.run.status,
        supplyMode: row.supplyMode,
      })),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load niches.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
