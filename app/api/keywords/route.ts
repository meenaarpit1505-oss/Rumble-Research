import { NextResponse } from "next/server";
import { friendlyDbError, prisma } from "@/lib/db";
import {
  buildKeywordAnalysis,
  type KeywordAnalysis,
  type KeywordVideoSummary,
  type RelatedKeywordItem,
} from "@/lib/keywords/explorer";
import { classifyKeyword } from "@/lib/scoring/classifier";
import { computeOpportunityScore } from "@/lib/scoring/opportunity";
import { normalizeKeyword } from "@/lib/scrapers/keywords";
import { callWorker, workerConfigured, WorkerUnavailable } from "@/lib/worker-client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function formatSnapshot(row: {
  id: string;
  keyword: string;
  category: string;
  cpmTier: string;
  cpmMultiplier: number;
  resultCount: number;
  competitionScore: number;
  competitionLevel: string;
  velocity: number;
  saturation24h: number;
  avgViews: number;
  medianViews: number;
  avgOutlierRatio: number;
  maxOutlierRatio: number;
  smallChannelWins: number;
  opportunityScore: number;
  scoreBreakdown: string;
  relatedKeywords: string;
  topVideos: string;
  recentVideos: string;
  supplyMode: string;
  createdAt: Date;
}) {
  return {
    id: row.id,
    keyword: row.keyword,
    category: row.category,
    cpmTier: row.cpmTier,
    cpmMultiplier: row.cpmMultiplier,
    resultCount: row.resultCount,
    competitionScore: row.competitionScore,
    competitionLevel: row.competitionLevel,
    velocity: row.velocity,
    saturation24h: row.saturation24h,
    avgViews: row.avgViews,
    medianViews: row.medianViews,
    avgOutlierRatio: row.avgOutlierRatio,
    maxOutlierRatio: row.maxOutlierRatio,
    smallChannelWins: row.smallChannelWins,
    opportunityScore: row.opportunityScore,
    scoreBreakdown: safeParseJson(row.scoreBreakdown, null),
    relatedKeywords: safeParseJson<RelatedKeywordItem[]>(row.relatedKeywords, []),
    topVideos: safeParseJson<KeywordVideoSummary[]>(row.topVideos, []),
    recentVideos: safeParseJson<KeywordVideoSummary[]>(row.recentVideos, []),
    supplyMode: row.supplyMode,
    createdAt: row.createdAt.toISOString(),
  };
}

async function buildOrLoadAnalysis(rawKeyword: string): Promise<{
  current: ReturnType<typeof formatSnapshot> | null;
  history: Array<{
    id: string;
    createdAt: string;
    opportunityScore: number;
    avgViews: number;
    saturation24h: number;
    velocity: number;
    competitionScore: number;
  }>;
}> {
  const keyword = normalizeKeyword(rawKeyword) || rawKeyword.trim().toLowerCase();
  const snapshots = await prisma.keywordSnapshot.findMany({
    where: { keyword },
    orderBy: { createdAt: "asc" },
    take: 30,
  });

  if (snapshots.length > 0) {
    const latest = snapshots[snapshots.length - 1];
    return {
      current: formatSnapshot(latest),
      history: snapshots.map((s) => ({
        id: s.id,
        createdAt: s.createdAt.toISOString(),
        opportunityScore: Math.round(s.opportunityScore),
        avgViews: Math.round(s.avgViews),
        saturation24h: s.saturation24h,
        velocity: Math.round(s.velocity),
        competitionScore: Math.round(s.competitionScore),
      })),
    };
  }

  const matchingNiche = await prisma.niche.findFirst({
    where: { keyword: { contains: keyword, mode: "insensitive" } },
    orderBy: { createdAt: "desc" },
    include: { videos: { orderBy: { position: "asc" } } },
  });

  if (matchingNiche) {
    const analysis = buildKeywordAnalysis({
      keyword,
      videos: matchingNiche.videos.map((v) => ({
        title: v.title,
        url: v.url,
        thumbnail: v.thumbnail,
        views: v.views,
        viewsText: v.viewsText,
        uploadText: v.uploadText,
        uploadedAt: v.uploadedAt,
        channelName: v.channelName,
        channelUrl: v.channelUrl,
        subscribers: v.subscribers,
        outlierRatio: v.outlierRatio,
        isLast24h: v.isLast24h,
        position: v.position,
      })),
      velocity: matchingNiche.velocity,
      categoryHint: matchingNiche.category,
      supplyMode: matchingNiche.supplyMode,
    });
    const created = await prisma.keywordSnapshot.create({
      data: {
        keyword: analysis.keyword,
        category: analysis.category,
        cpmTier: analysis.cpmTier,
        cpmMultiplier: analysis.cpmMultiplier,
        resultCount: analysis.resultCount,
        competitionScore: analysis.competitionScore,
        competitionLevel: analysis.competitionLevel,
        velocity: analysis.velocity,
        saturation24h: analysis.saturation24h,
        avgViews: analysis.avgViews,
        medianViews: analysis.medianViews,
        avgOutlierRatio: analysis.avgOutlierRatio,
        maxOutlierRatio: analysis.maxOutlierRatio,
        smallChannelWins: analysis.smallChannelWins,
        opportunityScore: analysis.opportunityScore,
        scoreBreakdown: JSON.stringify(analysis.scoreBreakdown),
        relatedKeywords: JSON.stringify(analysis.relatedKeywords),
        topVideos: JSON.stringify(analysis.topVideos),
        recentVideos: JSON.stringify(analysis.recentVideos),
        supplyMode: analysis.supplyMode,
      },
    });
    return {
      current: formatSnapshot(created),
      history: [
        {
          id: created.id,
          createdAt: created.createdAt.toISOString(),
          opportunityScore: Math.round(created.opportunityScore),
          avgViews: Math.round(created.avgViews),
          saturation24h: created.saturation24h,
          velocity: Math.round(created.velocity),
          competitionScore: Math.round(created.competitionScore),
        },
      ],
    };
  }

  return { current: null, history: [] };
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const q = url.searchParams.get("q")?.trim() ?? "";

  try {
    const [watches, allSnapshots, latestNiches, latestTrends] = await Promise.all([
      prisma.keywordWatch.findMany({ orderBy: { createdAt: "desc" } }),
      prisma.keywordSnapshot.findMany({ orderBy: { createdAt: "desc" }, take: 80 }),
      prisma.niche.findMany({
        orderBy: { createdAt: "desc" },
        take: 40,
        include: { _count: { select: { videos: true } } },
      }),
      prisma.trend.findMany({
        orderBy: [{ fetchedAt: "desc" }, { velocity: "desc" }],
        take: 40,
      }),
    ]);

    const latestByKeyword = new Map<string, (typeof allSnapshots)[number]>();
    for (const snap of allSnapshots) {
      if (!latestByKeyword.has(snap.keyword)) {
        latestByKeyword.set(snap.keyword, snap);
      }
    }

    const nicheByKeyword = new Map<string, (typeof latestNiches)[number]>();
    for (const niche of latestNiches) {
      const k = normalizeKeyword(niche.keyword);
      if (!nicheByKeyword.has(k)) {
        nicheByKeyword.set(k, niche);
      }
    }

    const watchlist = watches.map((item) => {
      const norm = normalizeKeyword(item.keyword);
      const snap = latestByKeyword.get(norm);
      const niche = nicheByKeyword.get(norm);
      return {
        id: item.id,
        keyword: item.keyword,
        category: snap?.category ?? niche?.category ?? item.category,
        cpmTier: snap?.cpmTier ?? niche?.cpmTier ?? classifyKeyword(item.keyword).cpmTier,
        opportunityScore: Math.round(snap?.opportunityScore ?? niche?.opportunityScore ?? 0),
        velocity: Math.round(snap?.velocity ?? niche?.velocity ?? 0),
        saturation24h: snap?.saturation24h ?? niche?.saturation24h ?? 0,
        avgViews: Math.round(snap?.avgViews ?? niche?.avgViews ?? 0),
        maxOutlierRatio: snap?.maxOutlierRatio ?? niche?.maxOutlierRatio ?? 0,
        competitionLevel: snap?.competitionLevel ?? "Medium",
        updatedAt: (snap?.createdAt ?? niche?.createdAt ?? item.updatedAt).toISOString(),
      };
    });

    const seenTrends = new Set<string>();
    const trending = [];
    for (const trend of latestTrends) {
      const norm = normalizeKeyword(trend.keyword);
      if (!norm || seenTrends.has(norm)) continue;
      seenTrends.add(norm);

      const snap = latestByKeyword.get(norm);
      const niche = nicheByKeyword.get(norm);
      const classification = classifyKeyword(trend.keyword, trend.category);
      const fallbackScore = computeOpportunityScore({
        velocity: trend.velocity,
        avgOutlier: snap?.avgOutlierRatio ?? niche?.avgOutlierRatio ?? 1.2,
        maxOutlier: snap?.maxOutlierRatio ?? niche?.maxOutlierRatio ?? 1.8,
        saturation24h: snap?.saturation24h ?? niche?.saturation24h ?? 2,
        cpmMultiplier: classification.cpmMultiplier,
        smallChannelWins: snap?.smallChannelWins ?? niche?.smallChannelWins ?? 0,
        appliedTier: classification.cpmTier,
      });

      trending.push({
        id: trend.id,
        keyword: trend.keyword,
        source: trend.source,
        category: snap?.category ?? niche?.category ?? classification.category,
        cpmTier: snap?.cpmTier ?? niche?.cpmTier ?? classification.cpmTier,
        cpmMultiplier: snap?.cpmMultiplier ?? niche?.cpmMultiplier ?? classification.cpmMultiplier,
        velocity: Math.round(trend.velocity),
        traffic: Math.round(trend.traffic),
        mentions: trend.mentions,
        saturation24h: snap?.saturation24h ?? niche?.saturation24h ?? null,
        avgViews: snap ? Math.round(snap.avgViews) : niche ? Math.round(niche.avgViews) : null,
        maxOutlierRatio: snap?.maxOutlierRatio ?? niche?.maxOutlierRatio ?? null,
        resultCount: snap?.resultCount ?? niche?._count.videos ?? null,
        competitionLevel: snap?.competitionLevel ?? (niche ? (niche.saturation24h >= 5 ? "High" : "Low") : "Unscanned"),
        opportunityScore: Math.round(snap?.opportunityScore ?? niche?.opportunityScore ?? fallbackScore.score),
        supplyKnown: Boolean(snap || niche),
        fetchedAt: trend.fetchedAt.toISOString(),
      });
      if (trending.length >= 24) break;
    }

    const recentSnapshots = [...latestByKeyword.values()].slice(0, 12).map((row) => ({
      id: row.id,
      keyword: row.keyword,
      category: row.category,
      cpmTier: row.cpmTier,
      opportunityScore: Math.round(row.opportunityScore),
      competitionLevel: row.competitionLevel,
      saturation24h: row.saturation24h,
      avgViews: Math.round(row.avgViews),
      maxOutlierRatio: row.maxOutlierRatio,
      resultCount: row.resultCount,
      createdAt: row.createdAt.toISOString(),
    }));

    const selectedKeyword = q || watchlist[0]?.keyword || recentSnapshots[0]?.keyword || "";
    const detail = selectedKeyword ? await buildOrLoadAnalysis(selectedKeyword) : { current: null, history: [] };

    return NextResponse.json({
      workerConfigured: workerConfigured(),
      selectedKeyword,
      current: detail.current,
      history: detail.history,
      watchlist,
      recentSnapshots,
      trending,
    });
  } catch (error) {
    return NextResponse.json(
      { error: friendlyDbError(error, "Could not load keyword explorer.") },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      action?: string;
      keyword?: string;
      id?: string;
      notes?: string;
    };
    const action = body.action ?? "scan";
    const rawKeyword = body.keyword?.trim() ?? "";

    if (action === "watch") {
      const keyword = normalizeKeyword(rawKeyword) || rawKeyword.toLowerCase();
      if (!keyword) {
        return NextResponse.json({ error: "Enter a keyword to watch." }, { status: 400 });
      }
      const classification = classifyKeyword(keyword);
      const watch = await prisma.keywordWatch.upsert({
        where: { keyword },
        create: {
          keyword,
          category: classification.category,
          notes: body.notes?.trim() || null,
        },
        update: {
          category: classification.category,
          notes: body.notes?.trim() || undefined,
        },
      });
      return NextResponse.json({ watch }, { status: 201 });
    }

    if (action === "unwatch") {
      if (body.id) {
        await prisma.keywordWatch.deleteMany({ where: { id: body.id } });
      } else if (rawKeyword) {
        await prisma.keywordWatch.deleteMany({
          where: { keyword: normalizeKeyword(rawKeyword) || rawKeyword.toLowerCase() },
        });
      }
      return NextResponse.json({ ok: true });
    }

    if (action === "scan") {
      const keyword = normalizeKeyword(rawKeyword) || rawKeyword.toLowerCase();
      if (!keyword) {
        return NextResponse.json({ error: "Enter a keyword to explore." }, { status: 400 });
      }

      let workerWarning: string | null = null;
      let blocked: string | null = null;

      try {
        const response = await callWorker("/v1/keywords/scan", {
          method: "POST",
          body: { keyword },
        });
        const payload = (await response.json()) as {
          snapshotId?: string;
          analysis?: KeywordAnalysis;
          blocked?: string | null;
          error?: string;
        };
        if (response.ok && payload.analysis) {
          blocked = payload.blocked ?? null;
          const detail = await buildOrLoadAnalysis(keyword);
          return NextResponse.json({
            current: detail.current,
            history: detail.history,
            blocked,
            workerWarning: null,
          });
        }
        workerWarning = payload.error || "Worker scan returned an error; using stored database supply.";
      } catch (err) {
        workerWarning =
          err instanceof WorkerUnavailable
            ? "Worker is not connected — computed snapshot from stored database supply and trend feeds."
            : "Could not reach worker for live scan — using stored database supply.";
      }

      const matchingNiche = await prisma.niche.findFirst({
        where: { keyword: { contains: keyword, mode: "insensitive" } },
        orderBy: { createdAt: "desc" },
        include: { videos: { orderBy: { position: "asc" } } },
      });
      const matchingTrend = await prisma.trend.findFirst({
        where: { keyword: { contains: keyword, mode: "insensitive" } },
        orderBy: { fetchedAt: "desc" },
      });

      const fallbackVideos =
        matchingNiche?.videos.map((v) => ({
          title: v.title,
          url: v.url,
          thumbnail: v.thumbnail,
          views: v.views,
          viewsText: v.viewsText,
          uploadText: v.uploadText,
          uploadedAt: v.uploadedAt,
          channelName: v.channelName,
          channelUrl: v.channelUrl,
          subscribers: v.subscribers,
          outlierRatio: v.outlierRatio,
          isLast24h: v.isLast24h,
          position: v.position,
        })) ?? [];

      const analysis = buildKeywordAnalysis({
        keyword,
        videos: fallbackVideos,
        velocity: matchingTrend?.velocity ?? matchingNiche?.velocity ?? 54,
        categoryHint: matchingTrend?.category ?? matchingNiche?.category,
        supplyMode: fallbackVideos.length > 0 ? "cached" : "trend-only",
      });

      await prisma.keywordSnapshot.create({
        data: {
          keyword: analysis.keyword,
          category: analysis.category,
          cpmTier: analysis.cpmTier,
          cpmMultiplier: analysis.cpmMultiplier,
          resultCount: analysis.resultCount,
          competitionScore: analysis.competitionScore,
          competitionLevel: analysis.competitionLevel,
          velocity: analysis.velocity,
          saturation24h: analysis.saturation24h,
          avgViews: analysis.avgViews,
          medianViews: analysis.medianViews,
          avgOutlierRatio: analysis.avgOutlierRatio,
          maxOutlierRatio: analysis.maxOutlierRatio,
          smallChannelWins: analysis.smallChannelWins,
          opportunityScore: analysis.opportunityScore,
          scoreBreakdown: JSON.stringify(analysis.scoreBreakdown),
          relatedKeywords: JSON.stringify(analysis.relatedKeywords),
          topVideos: JSON.stringify(analysis.topVideos),
          recentVideos: JSON.stringify(analysis.recentVideos),
          supplyMode: analysis.supplyMode,
        },
      });

      const detail = await buildOrLoadAnalysis(keyword);
      return NextResponse.json({
        current: detail.current,
        history: detail.history,
        blocked,
        workerWarning,
      });
    }

    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (error) {
    return NextResponse.json(
      { error: friendlyDbError(error, "Keyword request failed.") },
      { status: 500 },
    );
  }
}
