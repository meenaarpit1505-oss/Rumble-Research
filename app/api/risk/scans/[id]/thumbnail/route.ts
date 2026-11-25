import { serveRiskMedia } from "@/lib/risk/media-route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return serveRiskMedia(request, id, "thumbnail");
}
