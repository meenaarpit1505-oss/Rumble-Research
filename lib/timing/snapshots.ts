// Append-only view snapshots for the Best Upload Time feature.
// Called from the worker scrapes. A failure here never breaks the scrape itself.
import { prisma } from "@/lib/db";
import { isPrecisePublishTime } from "@/lib/timing/analyze";

export type SnapshotSource = "competitor" | "keyword" | "mine";

type VideoLike = {
  url: string;
  views: number;
  uploadText?: string | null;
  uploadedAt?: Date | string | null;
  channelName?: string | null;
  channelUrl?: string | null;
  topic?: string | null;
};

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function buildViewSnapshots(
  videos: VideoLike[],
  context: { source: SnapshotSource; niche?: string | null; channelName?: string | null; channelUrl?: string | null },
  capturedAt = new Date(),
) {
  return videos
    .filter((v) => v.url && Number.isFinite(v.views))
    .map((v) => {
      const publishedAt = toDate(v.uploadedAt);
      return {
        videoUrl: v.url,
        source: context.source,
        channelName: v.channelName ?? context.channelName ?? null,
        channelUrl: v.channelUrl ?? context.channelUrl ?? null,
        niche: context.niche ?? v.topic ?? null,
        publishedAt,
        publishTimePrecise: isPrecisePublishTime(publishedAt, v.uploadText),
        views: Math.max(0, Math.round(v.views)),
        capturedAt,
      };
    });
}

export async function recordViewSnapshots(
  videos: VideoLike[],
  context: { source: SnapshotSource; niche?: string | null; channelName?: string | null; channelUrl?: string | null },
): Promise<number> {
  try {
    const data = buildViewSnapshots(videos, context);
    if (data.length === 0) return 0;
    const result = await prisma.videoViewSnapshot.createMany({ data });
    return result.count;
  } catch (error) {
    console.warn(`[warn] Upload-timing snapshot skipped: ${error instanceof Error ? error.message : "unknown error"}`);
    return 0;
  }
}
