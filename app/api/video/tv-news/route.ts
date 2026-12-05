import { NextResponse } from "next/server";
import { z } from "zod";
import { STUDIO_PRESETS } from "@/lib/tv-news/brand";
import { createTvNewsShow, listTvNewsShows } from "@/lib/tv-news/store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const CreateSchema = z.object({
  title: z.string().max(180).optional(),
  topic: z.string().max(500).optional(),
  script: z.string().max(25000).optional(),
  preset: z.enum(STUDIO_PRESETS).optional(),
  anchorName: z.string().max(80).optional(),
  sources: z.array(z.string().max(500)).max(12).optional(),
});

export async function GET() {
  const shows = await listTvNewsShows();
  return NextResponse.json({ shows, current: shows[0] ?? null });
}

export async function POST(request: Request) {
  try {
    const parsed = CreateSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid show." }, { status: 400 });
    }
    const show = await createTvNewsShow({
      ...parsed.data,
      sources: (parsed.data.sources ?? []).map((url) => ({ url })),
    });
    return NextResponse.json({ show }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not create the show.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
