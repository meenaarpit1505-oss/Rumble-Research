import { NextResponse } from "next/server";
import { z } from "zod";
import { runAvatarSyncStep } from "@/lib/video/worker-jobs";
import { callWorker } from "@/lib/worker-client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const AvatarRequestSchema = z.object({
  projectId: z.string().min(1),
  chromaKeyColor: z.string().max(24).optional(),
});

export async function POST(request: Request) {
  try {
    const raw = await request.json();
    const parsed = AvatarRequestSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid avatar sync request." },
        { status: 400 },
      );
    }

    try {
      const workerRes = await callWorker("/v1/video/avatar", {
        method: "POST",
        body: parsed.data,
      });
      if (workerRes.ok) {
        return NextResponse.json(await workerRes.json());
      }
    } catch {
      // Fall back to local provider
    }

    const project = await runAvatarSyncStep(parsed.data);
    return NextResponse.json({ project });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Avatar sync failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
