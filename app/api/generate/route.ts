import { NextResponse } from "next/server";
import { friendlyDbError, prisma } from "@/lib/db";
import { getConfig } from "@/lib/env";
import {
  detectGeneratorInputType,
  generateSeoPackage,
  resolveKeywordFromInput,
  type CompetingVideoContext,
  type GeneratedTitleOption,
  type ScoredTag,
} from "@/lib/generator/seo";
import { normalizeKeyword } from "@/lib/scrapers/keywords";
import { callWorker } from "@/lib/worker-client";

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

function formatHistoryRow(row: {
  id: string;
  input: string;
  inputType: string;
  resolvedKeyword: string;
  category: string;
  cpmTier: string;
  provider: string;
  titles: string;
  description: string;
  tags: string;
  contextTitles: string;
  saved: boolean;
  createdAt: Date;
}) {
  return {
    id: row.id,
    input: row.input,
    inputType: row.inputType,
    resolvedKeyword: row.resolvedKeyword,
    category: row.category,
    cpmTier: row.cpmTier,
    provider: row.provider,
    titles: safeParseJson<GeneratedTitleOption[]>(row.titles, []),
    description: row.description,
    tags: safeParseJson<ScoredTag[]>(row.tags, []),
    contextTitles: safeParseJson<string[]>(row.contextTitles, []),
    saved: row.saved,
    createdAt: row.createdAt.toISOString(),
  };
}

function titleFromRumbleSlug(url: string): string {
  try {
    const parsed = new URL(url.startsWith("http") ? url : `https://${url}`);
    const slug = parsed.pathname
      .replace(/^\/v[a-z0-9]+-/i, "")
      .replace(/\.html$/i, "")
      .replace(/[-_]+/g, " ")
      .trim();
    return slug;
  } catch {
    return "";
  }
}

async function loadCompetingVideos(keyword: string): Promise<CompetingVideoContext[]> {
  const norm = normalizeKeyword(keyword);
  const words = norm.split(" ").filter((w) => w.length >= 3);

  const snapshot = await prisma.keywordSnapshot.findFirst({
    where: { keyword: { contains: words[0] || norm, mode: "insensitive" } },
    orderBy: { createdAt: "desc" },
  });
  if (snapshot) {
    const top = safeParseJson<Array<{ title: string; views: number; outlierRatio?: number | null; channelName?: string | null }>>(
      snapshot.topVideos,
      [],
    );
    if (top.length > 0) return top;
  }

  const niche = await prisma.niche.findFirst({
    where: {
      OR: [
        { keyword: { contains: norm, mode: "insensitive" } },
        ...(words[0] ? [{ keyword: { contains: words[0], mode: "insensitive" as const } }] : []),
      ],
    },
    orderBy: { opportunityScore: "desc" },
    include: { videos: { orderBy: { views: "desc" }, take: 15 } },
  });
  if (niche && niche.videos.length > 0) {
    return niche.videos.map((v) => ({
      title: v.title,
      views: v.views,
      outlierRatio: v.outlierRatio,
      channelName: v.channelName,
    }));
  }

  const fallbackVideos = await prisma.rumbleVideo.findMany({
    orderBy: { views: "desc" },
    take: 15,
  });
  return fallbackVideos.map((v) => ({
    title: v.title,
    views: v.views,
    outlierRatio: v.outlierRatio,
    channelName: v.channelName,
  }));
}

export async function GET() {
  try {
    const rows = await prisma.generatorHistory.findMany({
      orderBy: { createdAt: "desc" },
      take: 25,
    });
    return NextResponse.json({
      openaiConfigured: Boolean(getConfig().openaiKey),
      history: rows.map(formatHistoryRow),
    });
  } catch (error) {
    return NextResponse.json(
      { error: friendlyDbError(error, "Could not load generator history.") },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      action?: string;
      input?: string;
      id?: string;
      save?: boolean;
    };
    const action = body.action ?? "generate";

    if (action === "delete") {
      if (!body.id) return NextResponse.json({ error: "id is required." }, { status: 400 });
      await prisma.generatorHistory.deleteMany({ where: { id: body.id } });
      return NextResponse.json({ ok: true });
    }

    const rawInput = body.input?.trim() ?? "";
    if (!rawInput) {
      return NextResponse.json(
        { error: "Enter a topic, keyword, draft title, or Rumble video URL." },
        { status: 400 },
      );
    }

    const inputType = detectGeneratorInputType(rawInput);
    let inspectedTitle: string | undefined;

    if (inputType === "url") {
      try {
        const res = await callWorker("/v1/video/inspect", {
          method: "POST",
          body: { url: rawInput },
        });
        if (res.ok) {
          const payload = (await res.json()) as { video?: { title?: string } };
          if (payload.video?.title) {
            inspectedTitle = payload.video.title;
          }
        }
      } catch {
        // Fall back to parsing slug from URL
      }
      if (!inspectedTitle) {
        inspectedTitle = titleFromRumbleSlug(rawInput);
      }
    } else if (inputType === "draft_title") {
      inspectedTitle = rawInput;
    }

    const resolvedKeyword = resolveKeywordFromInput(rawInput, inspectedTitle);
    const videos = await loadCompetingVideos(resolvedKeyword);

    const pkg = await generateSeoPackage({
      rawInput,
      inputType,
      resolvedKeyword,
      draftTitle: inspectedTitle,
      videos,
    });

    const record = await prisma.generatorHistory.create({
      data: {
        input: pkg.input,
        inputType: pkg.inputType,
        resolvedKeyword: pkg.resolvedKeyword,
        category: pkg.category,
        cpmTier: pkg.cpmTier,
        provider: pkg.provider,
        titles: JSON.stringify(pkg.titles),
        description: pkg.description,
        tags: JSON.stringify(pkg.tags),
        contextTitles: JSON.stringify(pkg.contextTitles),
        saved: body.save !== false,
      },
    });

    return NextResponse.json({
      result: formatHistoryRow(record),
    });
  } catch (error) {
    return NextResponse.json(
      { error: friendlyDbError(error, "Could not generate SEO package.") },
      { status: 500 },
    );
  }
}
