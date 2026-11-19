import { NextResponse } from "next/server";
import { fetchSourceArticles } from "@/lib/media/articles";
import { buildCommentary, packageCopy } from "@/lib/media/script";
import { createChannel } from "@/lib/portfolio/channels";
import { registerTrackedVideo } from "@/lib/optimization/register";
import { callWorker, WorkerUnavailable } from "@/lib/worker-client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      action?: string;
      keyword?: string;
      script?: string;
      channelId?: string;
      name?: string;
      slug?: string;
      keywords?: string[];
      estimatedRpm?: number;
      url?: string;
      title?: string;
      variantBTitle?: string;
    };
    const keyword = body.keyword?.trim() || "today";
    if (body.action === "script") {
      const articles = await fetchSourceArticles(keyword);
      const beats = buildCommentary(keyword, articles);
      const copy = packageCopy(keyword, beats);
      return NextResponse.json({ beats, text: beats.map((beat) => beat.text).join("\n\n"), ...copy });
    }
    if (body.action === "channel") {
      if (!body.name || !body.slug || !body.keywords?.length) {
        return NextResponse.json({ error: "Name, slug, and at least one keyword are required." }, { status: 400 });
      }
      const channel = await createChannel({
        name: body.name,
        slug: body.slug,
        keywords: body.keywords,
        estimatedRpm: body.estimatedRpm ?? 0,
      });
      return NextResponse.json({ channel }, { status: 201 });
    }
    if (body.action === "thumbnail" || body.action === "render") {
      const response = await callWorker("/v1/package", { method: "POST", body });
      const payload = (await response.json()) as { kind?: string; name?: string; url?: string | null; error?: string; jobId?: string };
      if (!response.ok) return NextResponse.json(payload, { status: response.status });
      if (body.action === "thumbnail") {
        const url = payload.url || (payload.name ? `/api/media/${encodeURIComponent(payload.name)}` : null);
        return NextResponse.json({ kind: payload.kind, url });
      }
      return NextResponse.json({ jobId: payload.jobId }, { status: 202 });
    }
    if (body.action === "track") {
      if (!body.channelId || !body.url) return NextResponse.json({ error: "Channel and published URL are required." }, { status: 400 });
      const tracked = await registerTrackedVideo({
        channelId: body.channelId,
        url: body.url,
        title: body.title,
        variantBTitle: body.variantBTitle,
      });
      return NextResponse.json({ tracked }, { status: 201 });
    }
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (error) {
    if (error instanceof WorkerUnavailable) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    const message = error instanceof Error ? error.message : "Request failed.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
