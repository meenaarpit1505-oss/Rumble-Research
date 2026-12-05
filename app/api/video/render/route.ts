import { spawn } from "child_process";
import path from "path";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getVideoProject, upsertVideoJob } from "@/lib/video/store";
import { callWorker } from "@/lib/worker-client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const RenderRequestSchema = z.object({
  projectId: z.string().min(1),
  action: z.enum(["render", "send_to_renders"]).default("render"),
  channelId: z.string().optional(),
  keyword: z.string().optional(),
});

export async function POST(request: Request) {
  try {
    const raw = await request.json();
    const parsed = RenderRequestSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid render request." },
        { status: 400 },
      );
    }

    const { projectId, action, channelId, keyword } = parsed.data;
    const project = await getVideoProject(projectId);
    if (!project) {
      return NextResponse.json({ error: "Video project not found." }, { status: 404 });
    }

    // Optional integration: send finished MP4 into the existing Rumble RenderJob / upload flow
    if (action === "send_to_renders") {
      const { getTvNewsShowByProject } = await import("@/lib/tv-news/store");
      const show = await getTvNewsShowByProject(projectId).catch(() => null);
      if (show?.riskBlocked || (show?.riskScore !== null && show?.riskScore !== undefined && show.riskScore < 60)) {
        return NextResponse.json(
          {
            error: `Upload blocked. Risk score is ${show?.riskScore ?? "unknown"} (need 60). ${show?.riskDetail ?? ""}`.trim(),
          },
          { status: 409 },
        );
      }
      const renderAsset = project.assets.find((a) => a.type === "render");
      const audioAsset = project.assets.find((a) => a.type === "audio");
      const bgAsset = project.assets.find((a) => a.type === "background");
      if (!renderAsset) {
        return NextResponse.json(
          { error: "Export the 1080p MP4 first before sending to the Rumble renders list." },
          { status: 400 },
        );
      }

      try {
        let targetChannelId = channelId?.trim() || "";
        if (!targetChannelId) {
          const existingChannel = await prisma.portfolioChannel.findFirst({
            orderBy: { createdAt: "asc" },
          });
          if (existingChannel) {
            targetChannelId = existingChannel.id;
          } else {
            const createdChannel = await prisma.portfolioChannel.create({
              data: {
                name: "Tech Explainers",
                slug: `tech-explainers-${Date.now()}`,
                nicheKeywords: JSON.stringify([keyword || project.title]),
                estimatedRpm: 10,
              },
            });
            targetChannelId = createdChannel.id;
          }
        }

        const renderJob = await prisma.renderJob.create({
          data: {
            channelId: targetChannelId,
            keyword: keyword?.trim() || project.title,
            status: "completed",
            progress: 100,
            stage: "completed",
            script: project.script,
            voicePath: audioAsset?.path ?? null,
            videoPath: renderAsset.path,
            thumbnailPath: bgAsset?.path ?? null,
            description: `${project.title}\n\n${project.script.slice(0, 500)}`,
            tags: "rumble, tech explainer, 1080p, ai video",
          },
        });

        return NextResponse.json({
          ok: true,
          renderJobId: renderJob.id,
          message: "Added to the Rumble Renders list & Growth Desk.",
        });
      } catch {
        return NextResponse.json({
          ok: true,
          renderJobId: `local_${Date.now()}`,
          message: "Prepared package for Rumble upload wizard (/start).",
        });
      }
    }

    // Queue 1080p MP4 render on the worker
    try {
      const workerRes = await callWorker("/v1/video/render", {
        method: "POST",
        body: { projectId },
      });
      if (workerRes.ok) {
        const payload = await workerRes.json();
        return NextResponse.json(payload, { status: 202 });
      }
    } catch {
      // If worker HTTP server isn't running in local dev, spawn local worker script outside Next.js bundle
    }

    if (process.env.NODE_ENV === "production") {
      return NextResponse.json(
        { error: "Worker is unreachable. Ensure WORKER_URL and WORKER_API_TOKEN are configured." },
        { status: 503 },
      );
    }

    await upsertVideoJob({
      projectId,
      step: "render",
      status: "running",
      progress: 5,
      error: null,
      note: "Queued local 1080p MP4 worker render...",
    });

    const tsxCli = path.resolve(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs");
    const scriptFile = path.resolve(process.cwd(), "scripts", "render-video-job.ts");
    const child = spawn(process.execPath, [tsxCli, scriptFile, projectId], {
      cwd: process.cwd(),
      env: process.env,
      detached: true,
      stdio: "ignore",
    });
    child.unref();

    const updated = await getVideoProject(projectId);
    return NextResponse.json({ queued: true, project: updated }, { status: 202 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not queue video render.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
