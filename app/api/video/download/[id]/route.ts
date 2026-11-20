import { NextResponse } from "next/server";
import { z } from "zod";
import { GET as getMedia } from "@/app/api/media/[name]/route";
import { mediaBasename } from "@/lib/media-urls";
import { getVideoProject } from "@/lib/video/store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const IdSchema = z.string().min(1).max(128);

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const parsedId = IdSchema.safeParse(id);
  if (!parsedId.success) {
    return NextResponse.json({ error: "Invalid project id." }, { status: 400 });
  }

  const project = await getVideoProject(parsedId.data);
  if (!project) {
    return NextResponse.json({ error: "Video project not found." }, { status: 404 });
  }

  const renderAsset = project.assets.find((a) => a.type === "render");
  const renderJob = project.jobs.find((j) => j.step === "render" && j.outputPath);
  const storedPath = renderAsset?.path || renderJob?.outputPath;
  if (!storedPath) {
    return NextResponse.json(
      { error: "No rendered 1080p MP4 found for this project yet." },
      { status: 404 },
    );
  }

  const name = mediaBasename(storedPath);
  if (!name) {
    return NextResponse.json({ error: "Invalid output file name." }, { status: 400 });
  }

  const response = await getMedia(request, { params: Promise.resolve({ name }) });
  if (response.status === 200) {
    const headers = new Headers(response.headers);
    headers.set("Content-Disposition", `attachment; filename="${name}"`);
    return new NextResponse(response.body, { status: 200, headers });
  }
  return response;
}
