import { NextResponse } from "next/server";
import { createChannel, listChannels } from "@/lib/portfolio/channels";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const channels = await listChannels();
  return NextResponse.json({ channels });
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { name?: string; slug?: string; keywords?: string[]; rumbleUrl?: string; estimatedRpm?: number };
    if (!body.name || !body.slug || !body.keywords?.length) {
      return NextResponse.json({ error: "Name, slug, and keywords are required." }, { status: 400 });
    }
    const channel = await createChannel({
      name: body.name,
      slug: body.slug,
      keywords: body.keywords,
      rumbleUrl: body.rumbleUrl,
      estimatedRpm: body.estimatedRpm,
    });
    return NextResponse.json({ channel }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not create the channel.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
