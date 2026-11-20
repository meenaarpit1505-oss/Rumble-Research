import { NextResponse } from "next/server";
import { z } from "zod";
import { runVoiceAndTimestampsStep } from "@/lib/video/worker-jobs";
import { callWorker } from "@/lib/worker-client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const VoiceRequestSchema = z.object({
  projectId: z.string().min(1),
  voice: z.string().max(80).optional(),
});

export async function POST(request: Request) {
  try {
    const raw = await request.json();
    const parsed = VoiceRequestSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid voice request." },
        { status: 400 },
      );
    }

    try {
      const workerRes = await callWorker("/v1/video/voice", {
        method: "POST",
        body: parsed.data,
      });
      if (workerRes.ok) {
        return NextResponse.json(await workerRes.json());
      }
    } catch {
      // Fall back to local provider
    }

    const project = await runVoiceAndTimestampsStep(parsed.data);
    return NextResponse.json({ project });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Voice synthesis failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
