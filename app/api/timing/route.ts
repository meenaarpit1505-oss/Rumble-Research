import { NextResponse } from "next/server";
import { z } from "zod";
import { friendlyDbError } from "@/lib/db";
import { getUploadTiming } from "@/lib/timing/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const QuerySchema = z.object({
  scope: z.enum(["all", "competitors", "keywords", "mine"]).default("all"),
  niche: z.string().trim().max(120).optional(),
  channels: z
    .string()
    .max(4000)
    .optional()
    .transform((value) => (value ? value.split(",").map((c) => c.trim()).filter(Boolean).slice(0, 50) : [])),
  minSample: z.coerce.number().int().min(1).max(30).default(3),
  days: z.coerce.number().int().min(7).max(730).default(180),
  top: z.coerce.number().int().min(3).max(5).default(5),
});

export async function GET(request: Request) {
  const url = new URL(request.url);
  const raw = Object.fromEntries([...url.searchParams.entries()].filter(([, v]) => v !== ""));
  const parsed = QuerySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid filters.", issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) },
      { status: 400 },
    );
  }
  const q = parsed.data;
  try {
    const result = await getUploadTiming({
      scope: q.scope,
      niche: q.niche || null,
      channels: q.channels,
      minSample: q.minSample,
      days: q.days,
      topN: q.top,
    });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      { error: friendlyDbError(error, "Could not load upload-timing data.") },
      { status: 500 },
    );
  }
}
