import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { mediaHref } from "@/lib/media-urls";
import { portfolioView } from "@/lib/portfolio/channels";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const channelId = new URL(request.url).searchParams.get("channelId") ?? undefined;
  try {
    const portfolio = await portfolioView(channelId);
    const selectedId = portfolio.selected?.id;
    const [jobs, drafts, tracked, patterns] = await Promise.all([
      prisma.renderJob.findMany({
        where: selectedId ? { channelId: selectedId } : undefined,
        orderBy: { createdAt: "desc" },
        take: 8,
        include: { logs: { orderBy: { createdAt: "desc" }, take: 6 } },
      }),
      prisma.xDraft.findMany({
        where: selectedId ? { channelId: selectedId } : undefined,
        orderBy: { createdAt: "desc" },
        take: 6,
      }),
      prisma.trackedVideo.findMany({
        where: selectedId ? { channelId: selectedId } : undefined,
        orderBy: { publishedAt: "desc" },
        take: 8,
      }),
      prisma.visualPatternRecord.findMany({ orderBy: { fetchedAt: "desc" }, take: 6 }),
    ]);
    return NextResponse.json({
      portfolio,
      jobs: jobs.map((job) => ({
        ...job,
        videoUrl: mediaHref(job.videoPath),
        shortUrl: mediaHref(job.shortPath),
        teaserUrl: mediaHref(job.teaserPath),
        thumbnailUrl: mediaHref(job.thumbnailPath),
      })),
      drafts: drafts.map((draft) => ({
        ...draft,
        replies: parseJson(draft.replies, []),
        teaserUrl: mediaHref(draft.teaserPath),
      })),
      tracked,
      patterns,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load the growth desk.";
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
