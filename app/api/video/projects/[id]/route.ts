import { NextResponse } from "next/server";
import { z } from "zod";
import {
  deleteVideoAsset,
  deleteVideoProject,
  getVideoProject,
  updateVideoAssetsOrder,
  updateVideoProject,
} from "@/lib/video/store";
import { normalizeTimeline, TimelineSchema } from "@/lib/video/timeline";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const PatchProjectSchema = z.object({
  title: z.string().min(1).max(180).optional(),
  script: z.string().max(25000).optional(),
  timeline: TimelineSchema.optional(),
  orderedAssetIds: z.array(z.string()).optional(),
  assetLabels: z.record(z.string(), z.string()).optional(),
  deleteAssetId: z.string().optional(),
});

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const project = await getVideoProject(id);
  if (!project) {
    return NextResponse.json({ error: "Video project not found." }, { status: 404 });
  }
  return NextResponse.json({ project });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const raw = await request.json();
    const parsed = PatchProjectSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid update payload." },
        { status: 400 },
      );
    }

    const data = parsed.data;
    if (data.deleteAssetId) {
      await deleteVideoAsset(id, data.deleteAssetId);
    }
    if (data.orderedAssetIds) {
      await updateVideoAssetsOrder(id, data.orderedAssetIds, data.assetLabels);
    }

    const normalizedTimeline = data.timeline ? normalizeTimeline(data.timeline) : undefined;
    const updated = await updateVideoProject(id, {
      title: data.title,
      script: data.script,
      timeline: normalizedTimeline,
    });
    if (!updated) {
      return NextResponse.json({ error: "Video project not found." }, { status: 404 });
    }
    return NextResponse.json({ project: updated });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not update project.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  await deleteVideoProject(id);
  return NextResponse.json({ ok: true });
}
