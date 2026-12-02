import { NextResponse } from "next/server";
import {
  analyzeChannelVideos,
  computeGrowthDeltas,
  computeUploadCadence,
} from "@/lib/analytics/channel-stats";
import { friendlyDbError, prisma } from "@/lib/db";
import { getConfig } from "@/lib/env";
import { normalizeRumbleChannelUrl } from "@/lib/scrapers/channel-parse";
import { callWorker, workerConfigured, WorkerUnavailable } from "@/lib/worker-client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const selectedId = new URL(request.url).searchParams.get("id") ?? undefined;
  try {
    const [channels, alerts] = await Promise.all([
      prisma.competitorChannel.findMany({
        orderBy: [{ followers: "desc" }, { createdAt: "asc" }],
        include: {
          snapshots: { orderBy: { createdAt: "asc" }, take: 60 },
          videos: { orderBy: { views: "desc" }, take: 50 },
        },
      }),
      prisma.alertItem.findMany({
        where: { type: { in: ["competitor_upload", "competitor_spike"] } },
        orderBy: { createdAt: "desc" },
        take: 25,
      }),
    ]);

    const enriched = channels.map((channel) => {
      const cadence = computeUploadCadence(channel.videos);
      const analyzed = analyzeChannelVideos(channel.videos);
      const growth = computeGrowthDeltas(channel.snapshots);

      return {
        id: channel.id,
        name: channel.name,
        handle: channel.handle,
        channelUrl: channel.channelUrl,
        avatarUrl: channel.avatarUrl,
        description: channel.description,
        category: channel.category,
        followers: channel.followers,
        totalViews: channel.totalViews,
        videoCount: channel.videoCount || channel.videos.length,
        avgViews: analyzed.avgViews || Math.round(channel.avgViews),
        cadencePerWeek: cadence.cadencePerWeek || channel.cadencePerWeek,
        bestDay: cadence.bestDay ?? channel.bestDay,
        bestHour: cadence.bestHour ?? channel.bestHour,
        bestHourLabel: cadence.bestHourLabel,
        lastScannedAt: channel.lastScannedAt ? channel.lastScannedAt.toISOString() : null,
        lastError: channel.lastError,
        growth,
        dayBreakdown: cadence.dayBreakdown,
        hourBreakdown: cadence.hourBreakdown,
        snapshots: channel.snapshots.map((s) => ({
          id: s.id,
          followers: s.followers,
          totalViews: s.totalViews,
          videoCount: s.videoCount,
          avgViews: Math.round(s.avgViews),
          createdAt: s.createdAt.toISOString(),
        })),
        top7d: analyzed.top7d,
        top30d: analyzed.top30d,
        outliers: analyzed.outliers,
        videos: analyzed.videos,
      };
    });

    const selected = enriched.find((c) => c.id === selectedId) ?? enriched[0] ?? null;

    return NextResponse.json({
      workerConfigured: workerConfigured(),
      competitorCron: getConfig().competitorCron,
      channels: enriched,
      selected,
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
      { error: friendlyDbError(error, "Could not load competitor channels.") },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      action?: string;
      channelUrl?: string;
      name?: string;
      competitorId?: string;
    };
    const action = body.action ?? "add";

    if (action === "remove") {
      if (!body.competitorId) {
        return NextResponse.json({ error: "competitorId is required." }, { status: 400 });
      }
      await prisma.competitorChannel.deleteMany({ where: { id: body.competitorId } });
      return NextResponse.json({ ok: true });
    }

    if (action === "scan") {
      try {
        const res = await callWorker("/v1/competitors/scan", {
          method: "POST",
          body: { competitorId: body.competitorId },
        });
        const payload = (await res.json()) as {
          scanned?: number;
          videoCount?: number;
          alertsCreated?: number;
          blocked?: string | null;
          error?: string;
        };
        if (!res.ok) {
          return NextResponse.json(
            { error: payload.error || "Worker competitor scan failed." },
            { status: res.status },
          );
        }
        return NextResponse.json(payload);
      } catch (err) {
        const message =
          err instanceof WorkerUnavailable
            ? err.message
            : "Could not reach worker to scan competitor channels.";
        return NextResponse.json({ error: message }, { status: 503 });
      }
    }

    if (action === "add") {
      const normalized = normalizeRumbleChannelUrl(body.channelUrl ?? "");
      if (!normalized) {
        return NextResponse.json(
          { error: "Enter a valid Rumble channel URL (/c/ChannelName or /user/UserName)." },
          { status: 400 },
        );
      }

      const fallbackName = body.name?.trim() || normalized.handle.split("/").pop() || "Rumble Channel";
      const channel = await prisma.competitorChannel.upsert({
        where: { channelUrl: normalized.channelUrl },
        create: {
          name: fallbackName,
          handle: normalized.handle,
          channelUrl: normalized.channelUrl,
        },
        update: {
          name: body.name?.trim() || undefined,
          handle: normalized.handle,
        },
      });

      let workerWarning: string | null = null;
      let blocked: string | null = null;
      try {
        const res = await callWorker("/v1/competitors/scan", {
          method: "POST",
          body: { competitorId: channel.id },
        });
        if (res.ok) {
          const payload = (await res.json()) as { blocked?: string | null };
          blocked = payload.blocked ?? null;
        } else {
          workerWarning = "Channel saved. The worker returned an error on initial scan and will retry on schedule.";
        }
      } catch {
        workerWarning =
          "Channel added to tracking list. Start npm run worker (or wait for the 6h cron) to scrape live followers and videos.";
      }

      return NextResponse.json(
        {
          channel,
          blocked,
          workerWarning,
        },
        { status: 201 },
      );
    }

    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (error) {
    return NextResponse.json(
      { error: friendlyDbError(error, "Competitor request failed.") },
      { status: 500 },
    );
  }
}
