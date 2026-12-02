import { NextResponse } from "next/server";
import { z } from "zod";
import { getTvNewsShow } from "@/lib/tv-news/store";
import { suggestUploadTime, uploadGate } from "@/lib/tv-news/schedule";
import { sessionStatus } from "@/lib/tv-news/rumble-upload";
import { enqueueUpload } from "@/lib/tv-news/upload-queue";
import { readV2, writeV2 } from "@/lib/tv-news/v2-store";
import type { TrackedAsset } from "@/lib/tv-news/license";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const Body = z.object({
  approved: z.boolean().default(false),
  title: z.string().max(140).optional(),
  description: z.string().max(8000).optional(),
  when: z.string().optional(),
  thumbnailIndex: z.number().int().min(0).max(4).optional(),
  includeShorts: z.boolean().optional(),
});

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const show = await getTvNewsShow(id);
  if (!show) return NextResponse.json({ error: "Show not found." }, { status: 404 });
  const slot = await suggestUploadTime();
  const v2 = await readV2(show.id);
  const session = sessionStatus();
  return NextResponse.json({
    slot: { ist: slot.ist, et: slot.et, utc: slot.when.toISOString(), reason: slot.reason },
    session,
    v2,
    riskScore: show.riskScore,
    riskBlocked: show.riskBlocked,
  });
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const show = await getTvNewsShow(id);
  if (!show) return NextResponse.json({ error: "Show not found." }, { status: 404 });
  const parsed = Body.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid schedule." }, { status: 400 });
  const assets: TrackedAsset[] = show.assets.map((asset) => ({
    provider: asset.provider as TrackedAsset["provider"],
    license: asset.license,
    author: asset.author,
    sourceUrl: asset.sourceUrl,
    attribution: asset.attribution,
    requiresCredit: asset.requiresCredit,
    localPath: asset.localPath,
  }));
  const gate = uploadGate({ riskScore: show.riskScore, approved: parsed.data.approved, assets });
  if (!gate.ok) return NextResponse.json({ error: gate.reasons.join(" "), reasons: gate.reasons }, { status: 400 });
  const session = sessionStatus();
  if (!session.ok) return NextResponse.json({ error: session.notice, needsLogin: true }, { status: 400 });
  const slot = parsed.data.when ? new Date(parsed.data.when) : (await suggestUploadTime()).when;
  if (Number.isNaN(slot.getTime())) return NextResponse.json({ error: "That time is not valid." }, { status: 400 });
  const v2 = await readV2(show.id);
  const thumb = v2?.thumbnails[parsed.data.thumbnailIndex ?? 0] || show.outputs.thumbnail;
  const file = show.outputs.landscape;
  if (!file) return NextResponse.json({ error: "Render the show before scheduling." }, { status: 400 });
  const title = parsed.data.title?.trim() || show.title;
  const description =
    parsed.data.description?.trim() ||
    `${show.script}\n\nSources:\n${show.timeline.sources.map((source) => source.url).join("\n")}\n\nCredits:\n${show.assets
      .filter((asset) => asset.requiresCredit)
      .map((asset) => asset.attribution)
      .join("\n")}`.trim();
  await enqueueUpload({
    id: `${show.id}-long`,
    showId: show.id,
    filePath: file,
    title,
    description,
    tags: ["HeartlandReport", "news"],
    category: "News",
    thumbnailPath: thumb,
    visibility: "public",
    when: slot,
    status: "queued",
  });
  if (parsed.data.includeShorts && v2?.shorts) {
    for (let index = 0; index < v2.shorts.length; index += 1) {
      const short = v2.shorts[index];
      const when = new Date(slot.getTime() + (index + 1) * 24 * 60 * 60 * 1000);
      await enqueueUpload({
        id: `${show.id}-short-${index + 1}`,
        showId: show.id,
        filePath: short.path,
        title: short.title,
        description: short.description,
        tags: short.tags,
        category: "News",
        thumbnailPath: thumb,
        visibility: "public",
        when,
        status: "queued",
      });
    }
  }
  const saved = await writeV2(show.id, {
    schedule: { when: slot.toISOString(), status: "queued", approved: true, ist: slot.toISOString() },
  });
  return NextResponse.json({ ok: true, v2: saved, notice: "Approved and queued. The worker uploads at the chosen time if Rumble has no schedule field." });
}
