import { NextResponse } from "next/server";
import { registerTrackedVideo } from "@/lib/optimization/register";
import { callWorker, WorkerUnavailable } from "@/lib/worker-client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  const url = new URL(request.url);
  if (url.searchParams.get("check") === "1") {
    try {
      const response = await callWorker("/v1/ab/check", { method: "POST", body: {} });
      const payload = await response.json();
      return NextResponse.json(payload, { status: response.status });
    } catch (error) {
      if (error instanceof WorkerUnavailable) return NextResponse.json({ error: error.message }, { status: 503 });
      const message = error instanceof Error ? error.message : "Could not check videos.";
      return NextResponse.json({ error: message }, { status: 500 });
    }
  }
  try {
    const body = (await request.json()) as {
      channelId?: string;
      url?: string;
      title?: string;
      variantBTitle?: string;
      variantBThumb?: string;
    };
    if (!body.channelId || !body.url) return NextResponse.json({ error: "Channel and video URL are required." }, { status: 400 });
    const tracked = await registerTrackedVideo(body as { channelId: string; url: string; title?: string; variantBTitle?: string; variantBThumb?: string });
    return NextResponse.json({ tracked }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not register the video.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
