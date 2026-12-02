import { NextResponse } from "next/server";
import { z } from "zod";
import { getVideoProject } from "@/lib/video/store";
import {
  runAvatarSyncStep,
  runStoryboardStep,
  runVoiceAndTimestampsStep,
} from "@/lib/video/worker-jobs";
import { callWorker } from "@/lib/worker-client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const RetryJobSchema = z.object({
  projectId: z.string().min(1),
  step: z.enum(["storyboard", "voice", "avatar", "render"]),
});

export async function GET(request: Request) {
  const url = new URL(request.url);
  const projectId = url.searchParams.get("projectId")?.trim();
  if (!projectId) {
    return NextResponse.json({ error: "projectId query param is required." }, { status: 400 });
  }
  const project = await getVideoProject(projectId);
  if (!project) {
    return NextResponse.json({ error: "Video project not found." }, { status: 404 });
  }
  const renderAsset = project.assets.find((a) => a.type === "render") ?? null;
  return NextResponse.json({
    projectId: project.id,
    status: project.status,
    jobs: project.jobs,
    renderAsset,
    project,
  });
}

export async function POST(request: Request) {
  try {
    const raw = await request.json();
    const parsed = RetryJobSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid retry payload." },
        { status: 400 },
      );
    }

    const { projectId, step } = parsed.data;
    if (step === "storyboard") {
      const project = await runStoryboardStep({ projectId, appendChat: false });
      return NextResponse.json({ project });
    }
    if (step === "voice") {
      const project = await runVoiceAndTimestampsStep({ projectId });
      return NextResponse.json({ project });
    }
    if (step === "avatar") {
      const project = await runAvatarSyncStep({ projectId });
      return NextResponse.json({ project });
    }
    if (step === "render") {
      try {
        const res = await callWorker("/v1/video/render", {
          method: "POST",
          body: { projectId },
        });
        if (res.ok) return NextResponse.json(await res.json(), { status: 202 });
      } catch {
        // Handled by client calling /api/video/render
      }
      const renderRes = await fetch(new URL("/api/video/render", request.url), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId }),
      });
      return NextResponse.json(await renderRes.json(), { status: renderRes.status });
    }

    return NextResponse.json({ error: "Unknown step." }, { status: 400 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not retry step.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
