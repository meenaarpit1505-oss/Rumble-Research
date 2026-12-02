import { mkdir, writeFile } from "fs/promises";
import path from "path";
import { NextResponse } from "next/server";
import { z } from "zod";
import { mediaBasename } from "@/lib/media-urls";
import { videoAssetsDir } from "@/lib/storage";
import { addVideoAsset, getVideoProject, updateVideoProject } from "@/lib/video/store";
import { normalizeTimeline } from "@/lib/video/timeline";
import { callWorker } from "@/lib/worker-client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ALLOWED_IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/svg+xml",
]);

const ALLOWED_AVATAR_TYPES = new Set([
  ...ALLOWED_IMAGE_TYPES,
  "video/webm",
  "video/mp4",
]);

const MAX_IMAGE_BYTES = 15 * 1024 * 1024; // 15 MB
const MAX_VIDEO_BYTES = 50 * 1024 * 1024; // 50 MB

const UploadMetaSchema = z.object({
  projectId: z.string().min(1),
  type: z.enum(["background", "avatar"]),
  label: z.string().max(120).optional(),
});

function sanitizeUploadFileName(rawName: string): string {
  const cleaned = rawName.replace(/[^a-zA-Z0-9._-]/g, "-").replace(/-+/g, "-");
  return mediaBasename(cleaned) || `asset-${Date.now()}.png`;
}

export async function POST(request: Request) {
  try {
    const contentType = request.headers.get("content-type") ?? "";
    let projectId = "";
    let type: "background" | "avatar" = "background";
    let label = "";
    let fileName = "";
    let mimeType = "";
    let buffer: Buffer;

    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      const metaParsed = UploadMetaSchema.safeParse({
        projectId: String(form.get("projectId") ?? "").trim(),
        type: String(form.get("type") ?? "background").trim(),
        label: form.get("label") ? String(form.get("label")).trim() : undefined,
      });
      if (!metaParsed.success) {
        return NextResponse.json(
          { error: metaParsed.error.issues[0]?.message || "Invalid upload metadata." },
          { status: 400 },
        );
      }
      projectId = metaParsed.data.projectId;
      type = metaParsed.data.type;
      label = metaParsed.data.label ?? "";

      const file = form.get("file");
      if (!(file instanceof File)) {
        return NextResponse.json({ error: "A file is required." }, { status: 400 });
      }
      fileName = sanitizeUploadFileName(file.name);
      mimeType = file.type || "application/octet-stream";
      buffer = Buffer.from(await file.arrayBuffer());
    } else {
      const JsonUploadSchema = UploadMetaSchema.extend({
        fileName: z.string().min(1),
        mimeType: z.string().min(1),
        dataBase64: z.string().min(1),
      });
      const parsed = JsonUploadSchema.safeParse(await request.json());
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message || "Invalid upload payload." },
          { status: 400 },
        );
      }
      projectId = parsed.data.projectId;
      type = parsed.data.type;
      label = parsed.data.label ?? "";
      fileName = sanitizeUploadFileName(parsed.data.fileName);
      mimeType = parsed.data.mimeType;
      buffer = Buffer.from(parsed.data.dataBase64, "base64");
    }

    if (type === "background" && !ALLOWED_IMAGE_TYPES.has(mimeType)) {
      return NextResponse.json(
        { error: "Background assets must be PNG, JPG, WebP, or SVG images." },
        { status: 400 },
      );
    }
    if (type === "avatar" && !ALLOWED_AVATAR_TYPES.has(mimeType)) {
      return NextResponse.json(
        { error: "Avatar asset must be a portrait image (PNG/JPG/WebP/SVG) or a .webm/.mp4 video." },
        { status: 400 },
      );
    }

    const maxBytes = mimeType.startsWith("video/") ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
    if (buffer.byteLength > maxBytes) {
      return NextResponse.json(
        { error: `File exceeds the maximum allowed size (${Math.round(maxBytes / 1024 / 1024)}MB).` },
        { status: 400 },
      );
    }

    // Try forwarding to worker first; if worker is unreachable locally, save directly to videoAssetsDir()
    let asset = null;
    try {
      const workerRes = await callWorker("/v1/video/upload", {
        method: "POST",
        body: {
          projectId,
          type,
          fileName,
          label: label || fileName.replace(/\.[^.]+$/, ""),
          mimeType,
          dataBase64: buffer.toString("base64"),
        },
      });
      if (workerRes.ok) {
        const payload = (await workerRes.json()) as { asset?: Awaited<ReturnType<typeof addVideoAsset>> };
        asset = payload.asset ?? null;
      }
    } catch {
      // Fall back to local disk write
    }

    if (!asset) {
      const dir = videoAssetsDir();
      await mkdir(dir, { recursive: true });
      const storedName = `${Date.now()}-${fileName}`;
      const destPath = path.join(dir, storedName);
      await writeFile(destPath, buffer);
      asset = await addVideoAsset({
        projectId,
        type,
        path: destPath,
        label: label || fileName.replace(/\.[^.]+$/, ""),
        mimeType,
        sizeBytes: buffer.byteLength,
      });
    }

    // Sync project timeline with newly uploaded avatar or background
    const project = await getVideoProject(projectId);
    if (project && asset) {
      if (type === "avatar") {
        const isVideo = mimeType.startsWith("video/") || /\.(webm|mp4)$/i.test(fileName);
        const nextTimeline = normalizeTimeline({
          ...project.timeline,
          avatar: {
            type: isVideo ? "video" : "image",
            src: asset.url,
            transparent: /\.webm$/i.test(fileName) || !isVideo,
            mode: isVideo ? "chromakey" : "static-glow",
          },
        });
        await updateVideoProject(projectId, { timeline: nextTimeline });
      } else if (type === "background") {
        const bgAssets = project.assets.filter((a) => a.type === "background");
        if (bgAssets.length > 0) {
          const nextScenes = project.timeline.scenes.map((scene, idx) => {
            const bg = bgAssets[idx % bgAssets.length];
            return {
              ...scene,
              imageId: bg.id,
              imageSrc: bg.url,
              imageLabel: bg.label || scene.imageLabel,
            };
          });
          await updateVideoProject(projectId, {
            timeline: normalizeTimeline({ ...project.timeline, scenes: nextScenes }),
          });
        }
      }
    }

    const updatedProject = await getVideoProject(projectId);
    return NextResponse.json({ asset, project: updatedProject }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Upload failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
