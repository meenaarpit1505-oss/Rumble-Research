import { NextResponse } from "next/server";
import { z } from "zod";
import {
  createDemoVideoProject,
  createVideoProject,
  deleteVideoProject,
  getVideoProject,
  listVideoProjects,
} from "@/lib/video/store";
import { TimelineSchema } from "@/lib/video/timeline";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const CreateProjectBodySchema = z.object({
  action: z.enum(["create", "demo", "delete"]).default("create"),
  id: z.string().optional(),
  title: z.string().max(180).optional(),
  script: z.string().max(25000).optional(),
  timeline: TimelineSchema.optional(),
});

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const id = url.searchParams.get("id")?.trim();
    if (id) {
      const project = await getVideoProject(id);
      if (!project) {
        return NextResponse.json({ error: "Video project not found." }, { status: 404 });
      }
      return NextResponse.json({ project });
    }
    let projects = await listVideoProjects();
    if (projects.length === 0) {
      const demo = await createDemoVideoProject();
      projects = [demo];
    }
    return NextResponse.json({ projects, current: projects[0] ?? null });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load video projects.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const raw = await request.json();
    const parsed = CreateProjectBodySchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid project payload." },
        { status: 400 },
      );
    }

    const body = parsed.data;
    if (body.action === "demo") {
      const project = await createDemoVideoProject();
      return NextResponse.json({ project }, { status: 201 });
    }

    if (body.action === "delete") {
      if (!body.id) {
        return NextResponse.json({ error: "Project id is required." }, { status: 400 });
      }
      await deleteVideoProject(body.id);
      return NextResponse.json({ ok: true });
    }

    const project = await createVideoProject({
      title: body.title,
      script: body.script,
      timeline: body.timeline,
    });
    return NextResponse.json({ project }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not create video project.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
