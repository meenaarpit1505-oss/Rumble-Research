import { createHash } from "crypto";
import { mkdir, writeFile } from "fs/promises";
import path from "path";
import { NextResponse } from "next/server";
import { prepareAnchor } from "@/lib/tv-news/avatar";
import { addTvNewsAsset, getTvNewsShow, saveTvNewsShow } from "@/lib/tv-news/store";
import { setShotVisual } from "@/lib/tv-news/director";
import { videoAssetsDir } from "@/lib/storage";
import type { VisualAsset } from "@/lib/tv-news/schema";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BYTES = 20 * 1024 * 1024;

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const show = await getTvNewsShow(id);
  if (!show) return NextResponse.json({ error: "Show not found." }, { status: 404 });
  try {
    const form = await request.formData();
    const kind = String(form.get("kind") ?? "avatar");
    const file = form.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "A file is required." }, { status: 400 });
    if (file.size > MAX_BYTES) return NextResponse.json({ error: "File is larger than 20 MB." }, { status: 400 });
    const bytes = Buffer.from(await file.arrayBuffer());
    const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 16);
    const ext = path.extname(file.name).toLowerCase().replace(/[^.a-z0-9]/g, "") || ".bin";
    const safeExt = [".png", ".jpg", ".jpeg", ".webp", ".wav", ".mp3", ".m4a", ".webm"].includes(ext) ? ext : ".bin";
    const filename = `upload-${kind}-${hash}${safeExt}`;
    const dest = path.join(videoAssetsDir(), filename);
    await mkdir(videoAssetsDir(), { recursive: true });
    await writeFile(dest, bytes);

    if (kind === "voice") {
      const saved = await saveTvNewsShow(show.id, { voiceKind: "upload", voicePath: dest });
      return NextResponse.json({ show: saved, note: "Uploaded voiceover will keep its timing at render." });
    }

    if (kind === "still") {
      const shotId = String(form.get("shotId") ?? "");
      const visual: VisualAsset = {
        id: `upload-${hash}`,
        src: dest,
        provider: "upload",
        license: "user-upload",
        licenseUrl: "",
        author: show.anchorName,
        sourceUrl: "",
        attribution: "",
        requiresCredit: false,
        keywords: "upload",
      };
      await addTvNewsAsset(show.id, {
        role: "broll",
        provider: "upload",
        license: "user-upload",
        author: show.anchorName,
        localPath: dest,
        contentHash: hash,
        requiresCredit: false,
      });
      const timeline = shotId ? setShotVisual(show.timeline, shotId, visual) : show.timeline;
      const saved = await saveTvNewsShow(show.id, { timeline });
      return NextResponse.json({ show: saved });
    }

    const anchor = await prepareAnchor(dest);
    const timeline = {
      ...show.timeline,
      avatar: {
        ...show.timeline.avatar,
        src: dest,
        cutoutSrc: anchor.cutoutPath,
        halfBodySrc: anchor.halfBodyPath,
        tier: anchor.tier,
        transparent: anchor.transparent,
      },
    };
    await addTvNewsAsset(show.id, {
      role: "avatar",
      provider: "upload",
      license: "user-upload",
      author: show.anchorName,
      localPath: anchor.cutoutPath,
      contentHash: hash,
      requiresCredit: false,
    });
    const saved = await saveTvNewsShow(show.id, { timeline, avatarTier: anchor.tier, notices: [anchor.note] });
    return NextResponse.json({ show: saved, note: anchor.note, preview: anchor.cutoutPath });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Upload failed.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
