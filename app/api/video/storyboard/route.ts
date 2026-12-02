import { NextResponse } from "next/server";
import { z } from "zod";
import { runFullPreparationPipeline, runStoryboardStep } from "@/lib/video/worker-jobs";
import { callWorker } from "@/lib/worker-client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const StoryboardRequestSchema = z.object({
  projectId: z.string().min(1),
  script: z.string().max(25000).optional(),
  instruction: z.string().max(4000).optional(),
  runPipeline: z.boolean().default(true),
  chromaKeyColor: z.string().optional(),
});

export async function POST(request: Request) {
  try {
    const raw = await request.json();
    const parsed = StoryboardRequestSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid storyboard request." },
        { status: 400 },
      );
    }

    const body = parsed.data;
    try {
      const workerRes = await callWorker("/v1/video/storyboard", {
        method: "POST",
        body,
      });
      if (workerRes.ok) {
        const payload = await workerRes.json();
        return NextResponse.json(payload);
      }
    } catch {
      // Fall back to running storyboard + mock-capable voice/avatar pipeline directly
    }

    const project = body.runPipeline
      ? await runFullPreparationPipeline({
          projectId: body.projectId,
          script: body.script,
          instruction: body.instruction,
          chromaKeyColor: body.chromaKeyColor,
        })
      : await runStoryboardStep({
          projectId: body.projectId,
          script: body.script,
          instruction: body.instruction,
        });

    return NextResponse.json({ project });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not generate storyboard.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
