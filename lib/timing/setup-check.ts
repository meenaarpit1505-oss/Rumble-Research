import { prisma } from "@/lib/db";
import type { DoctorCheck } from "@/lib/doctor-types";

/** /setup doctor row: how much data the Best Upload Time estimate can use. */
export async function uploadTimingCheck(): Promise<DoctorCheck> {
  const base = { id: "upload-timing", label: "Best upload time data" };
  const fix = "Track 3–5 competitors on /competitors, run keyword scans on /keywords, and keep the worker running so it records view snapshots.";
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    return { ...base, ok: false, detail: "Waiting for Postgres connection.", fix };
  }
  try {
    const [snapshots, videos, competitorVideos, myVideos] = await Promise.all([
      prisma.videoViewSnapshot.count(),
      prisma.videoViewSnapshot.findMany({ distinct: ["videoUrl"], select: { videoUrl: true }, take: 5000 }).then((r) => r.length),
      prisma.competitorVideo.count({ where: { uploadedAt: { not: null } } }),
      prisma.myChannelVideo.count({ where: { uploadedAt: { not: null } } }),
    ]);
    const ok = snapshots > 0 || competitorVideos >= 10;
    return {
      ...base,
      ok,
      detail: `${snapshots} view snapshot${snapshots === 1 ? "" : "s"} across ${videos} video${videos === 1 ? "" : "s"}, ${competitorVideos} competitor videos and ${myVideos} of your videos with publish times. Open /upload-timing for the heatmap.`,
      fix,
    };
  } catch {
    return { ...base, ok: false, detail: "The VideoViewSnapshot table is missing.", fix: "Run prisma migrate deploy (migration 20261124000000_upload_timing), then restart the worker." };
  }
}
