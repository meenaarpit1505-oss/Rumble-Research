import { NextResponse } from "next/server";
import { z } from "zod";
import { STUDIO_PRESETS } from "@/lib/tv-news/brand";
import { directScript, setShotCopy, setShotType, setShotVisual, reorderShots } from "@/lib/tv-news/director";
import { assistScript } from "@/lib/tv-news/script-assist";
import { matchBroll } from "@/lib/tv-news/broll-match";
import { draftFromTopic } from "@/lib/tv-news/grounding";
import { estimateLipSyncCost } from "@/lib/tv-news/lipsync";
import { estimateAnimatorCost, selectAnimatorProvider } from "@/lib/tv-news/animator";
import { downloadBroll, searchBroll, writeGeneratedPlate } from "@/lib/tv-news/broll";
import { writeV2 } from "@/lib/tv-news/v2-store";
import { estimateVoiceCost } from "@/lib/tv-news/voice-provider";
import { SHOT_TYPES, parseTvNewsTimeline, type VisualAsset } from "@/lib/tv-news/schema";
import { assertTrackedAsset } from "@/lib/tv-news/license";
import { addTvNewsAsset, getTvNewsShow, saveTvNewsShow } from "@/lib/tv-news/store";
import { updateVideoProject } from "@/lib/video/store";
import { injectEmphasis } from "@/lib/tv-news/emphasis";
import { loadChannelAvatarStyle, saveChannelAvatarStyle } from "@/lib/tv-news/avatar-style";
import { getConfig } from "@/lib/env";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const PatchSchema = z.object({
  action: z.enum(["save", "direct", "assist", "topic-script", "broll", "broll-options", "reorder", "shot", "approve-paid"]).default("save"),
  preset: z.enum(STUDIO_PRESETS).optional(),
  anchorName: z.string().max(80).optional(),
  topic: z.string().max(500).optional(),
  script: z.string().max(25000).optional(),
  voiceKind: z.enum(["auto", "kokoro", "edge-tts", "upload", "chatterbox", "openvoice", "elevenlabs"]).optional(),
  neutral: z.boolean().optional(),
  allowPaidLipsync: z.boolean().optional(),
  allowPaidAnimator: z.boolean().optional(),
  latentsyncPost: z.boolean().optional(),
  style: z.enum(["realistic", "anime"]).optional(),
  animatorRequest: z.enum(["auto", "replicate", "fal", "local", "puppet"]).optional(),
  timeline: z.unknown().optional(),
  sources: z.array(z.string().max(500)).max(12).optional(),
  fromIndex: z.number().int().optional(),
  toIndex: z.number().int().optional(),
  shotId: z.string().optional(),
  shotType: z.enum(SHOT_TYPES).optional(),
  headline: z.string().max(180).optional(),
  subhead: z.string().max(180).optional(),
  query: z.string().max(160).optional(),
  candidate: z
    .object({
      provider: z.enum(["pexels", "pixabay", "wikimedia", "upload", "generated"]),
      downloadUrl: z.string().max(2000),
      previewUrl: z.string().max(2000).optional(),
      license: z.string().max(200),
      licenseUrl: z.string().max(500).optional(),
      author: z.string().max(200),
      sourceUrl: z.string().max(2000),
      attribution: z.string().max(500),
      requiresCredit: z.boolean(),
      keywords: z.string().max(200).optional(),
    })
    .optional(),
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
      const script = injectEmphasis(body.script?.trim() || show.script);
      const profile = await loadChannelAvatarStyle();
      const style = body.style ?? profile.style;
      const directed = directScript(script, {
        preset: body.preset ?? show.preset,
        anchorName: body.anchorName ?? show.anchorName,
        sources: (body.sources ?? []).map((url) => ({ url })),
      });
      const timeline = parseTvNewsTimeline({
        ...directed,
        animatorRequest: body.animatorRequest ?? show.timeline.animatorRequest,
        allowPaidAnimator: show.timeline.allowPaidAnimator,
        allowPaidLipsync: show.timeline.allowPaidLipsync,
        latentsyncPost: show.timeline.latentsyncPost,
        avatar: { ...directed.avatar, style },
      });
      if (body.style) await saveChannelAvatarStyle({ style: body.style });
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
    if (body.action === "topic-script") {
      const drafted = await draftFromTopic({
        topic: body.topic ?? show.topic,
        urls: body.sources ?? [],
        neutral: body.neutral ?? show.timeline.neutralTone,
      });
      await writeV2(show.id, { claims: drafted.claims });
      await updateVideoProject(show.projectId, { script: drafted.script, title: body.topic?.trim() || show.title });
      const timeline = directScript(drafted.script, {
        preset: show.preset,
        anchorName: show.anchorName,
        sources: (body.sources ?? []).map((url) => ({ url })),
      });
      const saved = await saveTvNewsShow(show.id, { timeline, topic: body.topic ?? show.topic });
      return NextResponse.json({ show: saved, draft: drafted });
    }
    if (body.action === "broll-options" && body.shotId) {
      const shot = show.timeline.shots.find((item) => item.id === body.shotId);
      const sentence = body.query || shot?.narration || shot?.keywords || "news";
      const matched = await matchBroll(sentence, body.query);
      return NextResponse.json({ show, match: matched });
    }
    if (body.action === "approve-paid") {
      const seconds = show.timeline.durationInFrames / Math.max(1, show.timeline.fps);
      const style = body.style ?? show.timeline.avatar.style;
      const animatorRequest = body.animatorRequest ?? show.timeline.animatorRequest;
      const timeline = parseTvNewsTimeline({
        ...show.timeline,
        allowPaidLipsync: body.allowPaidLipsync ?? show.timeline.allowPaidLipsync,
        allowPaidAnimator: body.allowPaidAnimator ?? show.timeline.allowPaidAnimator,
        latentsyncPost: body.latentsyncPost ?? show.timeline.latentsyncPost,
        animatorRequest,
        avatar: { ...show.timeline.avatar, style },
      });
      if (body.style) await saveChannelAvatarStyle({ style });
      const saved = await saveTvNewsShow(show.id, { timeline, voiceKind: body.voiceKind });
      const config = getConfig();
      const animatorChoice = selectAnimatorProvider({
        requested: animatorRequest,
        allowPaid: true,
        replicateKey: config.replicateToken,
        falKey: config.falKey,
        gpu: false,
        sidecarUrl: config.avatarAnimatorUrl,
      });
      const animator = estimateAnimatorCost({
        provider: animatorChoice.provider,
        seconds,
        model: animatorChoice.model || config.avatarFalModel || config.avatarReplicateModel,
      });
      animator.note = `${animator.note} ${animatorChoice.notice}`;
      return NextResponse.json({
        show: saved,
        lipsync: estimateLipSyncCost("replicate", seconds),
        animator,
        voice: estimateVoiceCost("elevenlabs", (body.script || show.script).length),
      });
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
      const query = body.query || body.candidate?.keywords || show.timeline.shots.find((shot) => shot.id === body.shotId)?.keywords || "news";
      const found = body.candidate
        ? { hits: [] as Awaited<ReturnType<typeof searchBroll>>["hits"], notices: [] as string[] }
        : await searchBroll(query);
      const hit = body.candidate
        ? {
            provider: body.candidate.provider,
            downloadUrl: body.candidate.downloadUrl,
            previewUrl: body.candidate.previewUrl || body.candidate.downloadUrl,
            license: body.candidate.license,
            licenseUrl: body.candidate.licenseUrl || "",
            author: body.candidate.author,
            sourceUrl: body.candidate.sourceUrl,
            attribution: body.candidate.attribution,
            requiresCredit: body.candidate.requiresCredit,
            keywords: body.candidate.keywords || query,
          }
        : found.hits[0];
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
    let timeline = body.timeline ? parseTvNewsTimeline(body.timeline) : undefined;
    if (!timeline && (body.style || body.animatorRequest || body.latentsyncPost !== undefined || body.allowPaidAnimator !== undefined || body.allowPaidLipsync !== undefined)) {
      const style = body.style ?? show.timeline.avatar.style;
      timeline = parseTvNewsTimeline({
        ...show.timeline,
        allowPaidLipsync: body.allowPaidLipsync ?? show.timeline.allowPaidLipsync,
        allowPaidAnimator: body.allowPaidAnimator ?? show.timeline.allowPaidAnimator,
        latentsyncPost: body.latentsyncPost ?? show.timeline.latentsyncPost,
        animatorRequest: body.animatorRequest ?? show.timeline.animatorRequest,
        avatar: { ...show.timeline.avatar, style },
      });
      if (body.style) await saveChannelAvatarStyle({ style });
    }
    if (body.script !== undefined) {
      await updateVideoProject(show.projectId, { script: injectEmphasis(body.script) });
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
