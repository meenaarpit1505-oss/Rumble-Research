import { existsSync } from "fs";
import { NextResponse } from "next/server";
import {
  analyzeChannelVideos,
  buildMyChannelRecommendations,
  computeGrowthDeltas,
  computeUploadCadence,
  extractTopicPerformance,
} from "@/lib/analytics/channel-stats";
import { friendlyDbError, prisma } from "@/lib/db";
import { getConfig } from "@/lib/env";
import { registerTrackedVideo } from "@/lib/optimization/register";
import { portfolioView } from "@/lib/portfolio/channels";
import { normalizeRumbleChannelUrl } from "@/lib/scrapers/channel-parse";
import { callWorker, workerConfigured, WorkerUnavailable } from "@/lib/worker-client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    const config = getConfig();
    const [profile, portfolio, trackedVideos] = await Promise.all([
      prisma.myChannelProfile.findFirst({
        orderBy: { updatedAt: "desc" },
        include: {
          snapshots: { orderBy: { createdAt: "asc" }, take: 60 },
          videos: { orderBy: { views: "desc" }, take: 60 },
        },
      }),
      portfolioView(),
      prisma.trackedVideo.findMany({
        orderBy: { publishedAt: "desc" },
        take: 15,
        include: { checks: { orderBy: { checkedAt: "desc" }, take: 3 } },
      }),
    ]);

    const sessionFileExists = Boolean(
      config.rumbleStorageState && existsSync(config.rumbleStorageState),
    );

    if (!profile) {
      return NextResponse.json({
        workerConfigured: workerConfigured(),
        sessionFileExists,
        profile: null,
        portfolio,
        trackedVideos,
      });
    }

    const cadence = computeUploadCadence(profile.videos);
    const analyzed = analyzeChannelVideos(profile.videos);
    const growth = computeGrowthDeltas(profile.snapshots);
    const topTopics = extractTopicPerformance(analyzed.videos, analyzed.avgViews);
    const recommendations = buildMyChannelRecommendations({
      channelName: profile.name,
      avgViews: analyzed.avgViews,
      cadencePerWeek: cadence.cadencePerWeek,
      bestDay: cadence.bestDay,
      bestHourLabel: cadence.bestHourLabel,
      topTopics,
      outliers: analyzed.outliers,
      growth,
    });

    const trackedByUrl = new Map(trackedVideos.map((t) => [t.url, t]));

    return NextResponse.json({
      workerConfigured: workerConfigured(),
      sessionFileExists,
      profile: {
        id: profile.id,
        channelUrl: profile.channelUrl,
        name: profile.name,
        handle: profile.handle,
        avatarUrl: profile.avatarUrl,
        description: profile.description,
        followers: profile.followers,
        totalViews: profile.totalViews,
        videoCount: profile.videoCount || profile.videos.length,
        avgViews: analyzed.avgViews || Math.round(profile.avgViews),
        portfolioChannelId: profile.portfolioChannelId,
        manualRevenue: profile.manualRevenue,
        manualCtr: profile.manualCtr,
        manualWatchHours: profile.manualWatchHours,
        manualRpm: profile.manualRpm,
        manualUpdatedAt: profile.manualUpdatedAt ? profile.manualUpdatedAt.toISOString() : null,
        studioSyncStatus: profile.studioSyncStatus,
        lastSyncedAt: profile.lastSyncedAt ? profile.lastSyncedAt.toISOString() : null,
        lastError: profile.lastError,
        growth,
        cadence,
        topTopics,
        recommendations,
        outliers: analyzed.outliers,
        snapshots: profile.snapshots.map((s) => ({
          id: s.id,
          followers: s.followers,
          totalViews: s.totalViews,
          videoCount: s.videoCount,
          avgViews: Math.round(s.avgViews),
          createdAt: s.createdAt.toISOString(),
        })),
        videos: analyzed.videos.map((v) => {
          const tracked = trackedByUrl.get(v.url);
          return {
            ...v,
            trackedStatus: tracked?.status ?? null,
            trackedId: tracked?.id ?? null,
          };
        }),
      },
      portfolio,
      trackedVideos,
    });
  } catch (error) {
    return NextResponse.json(
      { error: friendlyDbError(error, "Could not load My Channel stats.") },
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
      tryStudioSession?: boolean;
      manualRevenue?: number | null;
      manualCtr?: number | null;
      manualWatchHours?: number | null;
      manualRpm?: number | null;
      videoUrl?: string;
      title?: string;
    };
    const action = body.action ?? "save_url";

    if (action === "manual_metrics") {
      const profile = await prisma.myChannelProfile.findFirst({
        orderBy: { updatedAt: "desc" },
      });
      if (!profile) {
        return NextResponse.json(
          { error: "Save your Rumble channel URL first before entering Studio metrics." },
          { status: 400 },
        );
      }

      const toNum = (v: unknown): number | null => {
        if (v === null || v === undefined || v === "") return null;
        const n = Number(v);
        return Number.isFinite(n) ? n : null;
      };

      const manualRevenue = toNum(body.manualRevenue);
      const manualCtr = toNum(body.manualCtr);
      const manualWatchHours = toNum(body.manualWatchHours);
      const manualRpm = toNum(body.manualRpm);

      const updated = await prisma.myChannelProfile.update({
        where: { id: profile.id },
        data: {
          manualRevenue,
          manualCtr,
          manualWatchHours,
          manualRpm,
          manualUpdatedAt: new Date(),
          studioSyncStatus: "manual",
        },
      });

      if (manualRpm !== null && updated.portfolioChannelId) {
        await prisma.portfolioChannel
          .update({
            where: { id: updated.portfolioChannelId },
            data: { estimatedRpm: manualRpm },
          })
          .catch(() => undefined);
      }

      return NextResponse.json({ ok: true });
    }

    if (action === "track_video") {
      if (!body.videoUrl) {
        return NextResponse.json({ error: "videoUrl is required." }, { status: 400 });
      }
      const profile = await prisma.myChannelProfile.findFirst({
        orderBy: { updatedAt: "desc" },
      });
      let channelId = profile?.portfolioChannelId ?? null;
      if (!channelId) {
        const firstChannel = await prisma.portfolioChannel.findFirst({
          orderBy: { createdAt: "asc" },
        });
        channelId = firstChannel?.id ?? null;
      }
      if (!channelId) {
        return NextResponse.json(
          { error: "Create or link a portfolio channel first." },
          { status: 400 },
        );
      }
      const tracked = await registerTrackedVideo({
        channelId,
        url: body.videoUrl,
        title: body.title,
        variantBTitle: body.title ? `${body.title.slice(0, 72)} (Variant B)` : undefined,
      });
      return NextResponse.json({ tracked }, { status: 201 });
    }

    if (action === "save_url" || action === "sync") {
      const existing = await prisma.myChannelProfile.findFirst({
        orderBy: { updatedAt: "desc" },
      });
      const rawUrl = body.channelUrl?.trim() || existing?.channelUrl || "";
      const normalized = normalizeRumbleChannelUrl(rawUrl);
      if (!normalized) {
        return NextResponse.json(
          { error: "Enter a valid Rumble channel URL (/c/YourChannel or /user/YourHandle)." },
          { status: 400 },
        );
      }

      await prisma.setting.upsert({
        where: { key: "my_channel_url" },
        create: { key: "my_channel_url", value: normalized.channelUrl },
        update: { value: normalized.channelUrl },
      });

      let portfolioChannel = await prisma.portfolioChannel.findFirst({
        where: { rumbleUrl: normalized.channelUrl },
      });
      if (!portfolioChannel) {
        portfolioChannel = await prisma.portfolioChannel.findFirst({
          orderBy: { createdAt: "asc" },
        });
      }

      const fallbackName =
        body.name?.trim() ||
        existing?.name ||
        normalized.handle.split("/").pop() ||
        "My Rumble Channel";

      await prisma.myChannelProfile.upsert({
        where: { channelUrl: normalized.channelUrl },
        create: {
          channelUrl: normalized.channelUrl,
          name: fallbackName,
          handle: normalized.handle,
          portfolioChannelId: portfolioChannel?.id ?? null,
        },
        update: {
          name: body.name?.trim() || undefined,
          handle: normalized.handle,
          portfolioChannelId: portfolioChannel?.id ?? undefined,
        },
      });

      let workerWarning: string | null = null;
      let blocked: string | null = null;
      try {
        const res = await callWorker("/v1/my-channel/sync", {
          method: "POST",
          body: {
            channelUrl: normalized.channelUrl,
            tryStudioSession: Boolean(body.tryStudioSession),
          },
        });
        const payload = (await res.json()) as {
          blocked?: string | null;
          studioSyncStatus?: string;
          error?: string;
        };
        if (res.ok) {
          blocked = payload.blocked ?? null;
        } else {
          workerWarning = payload.error || "Worker returned an error during channel sync.";
        }
      } catch (err) {
        workerWarning =
          err instanceof WorkerUnavailable
            ? "Channel URL saved. Start npm run worker to auto-import public videos and followers from Rumble."
            : "Channel URL saved. Worker is currently unreachable; stored videos are shown below.";
      }

      return NextResponse.json({
        ok: true,
        channelUrl: normalized.channelUrl,
        blocked,
        workerWarning,
      });
    }

    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (error) {
    return NextResponse.json(
      { error: friendlyDbError(error, "My Channel request failed.") },
      { status: 500 },
    );
  }
}
