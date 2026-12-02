import { NextResponse } from "next/server";
import { z } from "zod";
import { STUDIO_PRESETS } from "@/lib/tv-news/brand";
import { directScript, setShotCopy, setShotType, setShotVisual, reorderShots } from "@/lib/tv-news/director";
import { assistScript } from "@/lib/tv-news/script-assist";
import { downloadBroll, searchBroll, writeGeneratedPlate } from "@/lib/tv-news/broll";
import { SHOT_TYPES, parseTvNewsTimeline, type VisualAsset } from "@/lib/tv-news/schema";
import { assertTrackedAsset } from "@/lib/tv-news/license";
import { addTvNewsAsset, getTvNewsShow, saveTvNewsShow } from "@/lib/tv-news/store";
import { updateVideoProject } from "@/lib/video/store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const PatchSchema = z.object({
  action: z.enum(["save", "direct", "assist", "broll", "reorder", "shot"]).default("save"),
  preset: z.enum(STUDIO_PRESETS).optional(),
  anchorName: z.string().max(80).optional(),
  topic: z.string().max(500).optional(),
  script: z.string().max(25000).optional(),
  voiceKind: z.enum(["auto", "kokoro", "edge-tts", "upload"]).optional(),
  timeline: z.unknown().optional(),
  sources: z.array(z.string().max(500)).max(12).optional(),
  fromIndex: z.number().int().optional(),
  toIndex: z.number().int().optional(),
  shotId: z.string().optional(),
  shotType: z.enum(SHOT_TYPES).optional(),
  headline: z.string().max(180).optional(),
  subhead: z.string().max(180).optional(),
  query: z.string().max(160).optional(),
});

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const show = await getTvNewsShow(id);
  if (!show) return NextResponse.json({ error: "Show not found." }, { status: 404 });
  return NextResponse.json({ show });
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const show = await getTvNewsShow(id);
  if (!show) return NextResponse.json({ error: "Show not found." }, { status: 404 });
  const parsed = PatchSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid edit." }, { status: 400 });
  }
  const body = parsed.data;
  try {
    if (body.action === "direct") {
      const script = body.script?.trim() || show.script;
      const timeline = directScript(script, {
        preset: body.preset ?? show.preset,
        anchorName: body.anchorName ?? show.anchorName,
        sources: (body.sources ?? []).map((url) => ({ url })),
      });
      await updateVideoProject(show.projectId, { script, title: body.topic?.trim() || show.title });
      const saved = await saveTvNewsShow(show.id, {
        timeline,
        preset: body.preset ?? show.preset,
        anchorName: body.anchorName ?? show.anchorName,
        topic: body.topic ?? show.topic,
      });
      return NextResponse.json({ show: saved });
    }
    if (body.action === "assist") {
      const result = await assistScript({
        topic: body.topic ?? show.topic,
        script: body.script,
        sources: body.sources,
      });
      return NextResponse.json({ show, assist: result });
    }
    if (body.action === "reorder" && body.fromIndex !== undefined && body.toIndex !== undefined) {
      const timeline = reorderShots(show.timeline, body.fromIndex, body.toIndex);
      const saved = await saveTvNewsShow(show.id, { timeline });
      return NextResponse.json({ show: saved });
    }
    if (body.action === "shot" && body.shotId) {
      let timeline = show.timeline;
      if (body.shotType) timeline = setShotType(timeline, body.shotId, body.shotType);
      if (body.headline !== undefined || body.subhead !== undefined) {
        timeline = setShotCopy(timeline, body.shotId, { headline: body.headline, subhead: body.subhead });
      }
      const saved = await saveTvNewsShow(show.id, { timeline });
      return NextResponse.json({ show: saved });
    }
    if (body.action === "broll" && body.shotId) {
      const query = body.query || show.timeline.shots.find((shot) => shot.id === body.shotId)?.keywords || "news";
      const found = await searchBroll(query);
      const hit = found.hits[0];
      const downloaded = hit ? await downloadBroll(hit).catch(() => null) : null;
      const plate = downloaded && hit ? { path: downloaded, hit } : await writeGeneratedPlate(query, query);
      const visual: VisualAsset = {
        id: `vis-${body.shotId}`,
        src: plate.path,
        provider: plate.hit.provider,
        license: plate.hit.license,
        licenseUrl: plate.hit.licenseUrl,
        author: plate.hit.author,
        sourceUrl: plate.hit.sourceUrl,
        attribution: plate.hit.attribution,
        requiresCredit: plate.hit.requiresCredit,
        keywords: query,
      };
      assertTrackedAsset({
        provider: visual.provider,
        license: visual.license,
        author: visual.author,
        sourceUrl: visual.sourceUrl,
        attribution: visual.attribution,
        requiresCredit: visual.requiresCredit,
        localPath: plate.path,
      });
      await addTvNewsAsset(show.id, {
        role: "broll",
        provider: visual.provider,
        license: visual.license,
        licenseUrl: visual.licenseUrl,
        author: visual.author,
        sourceUrl: visual.sourceUrl,
        attribution: visual.attribution,
        localPath: plate.path,
        keywords: query,
        requiresCredit: visual.requiresCredit,
      });
      const timeline = setShotVisual(show.timeline, body.shotId, visual);
      const saved = await saveTvNewsShow(show.id, { timeline, notices: found.notices });
      return NextResponse.json({ show: saved, notices: found.notices });
    }
    const timeline = body.timeline ? parseTvNewsTimeline(body.timeline) : undefined;
    if (body.script !== undefined) {
      await updateVideoProject(show.projectId, { script: body.script });
    }
    const saved = await saveTvNewsShow(show.id, {
      preset: body.preset,
      anchorName: body.anchorName,
      topic: body.topic,
      voiceKind: body.voiceKind,
      timeline,
    });
    return NextResponse.json({ show: saved });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not update the show.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
