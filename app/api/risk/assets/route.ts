import { NextResponse } from "next/server";
import { z } from "zod";
import { friendlyDbError } from "@/lib/db";
import { nudgeWorker, RegisterAssetSchema } from "@/lib/risk/service";
import { deleteChannelAsset, listChannelAssets, upsertChannelAsset } from "@/lib/risk/store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    return NextResponse.json({ assets: await listChannelAssets() });
  } catch (error) {
    return NextResponse.json({ error: friendlyDbError(error, "Could not load channel assets."), assets: [] }, { status: 500 });
  }
}

/**
 * Register videos from your other channels (own) or known copyrighted clips (reference).
 * Body: one asset or { assets: [...] }. Give frameHashes/fileSha256 directly, or a
 * filePath / url and the worker hashes it (status "pending" -> "done").
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as unknown;
  const list = z.object({ assets: z.array(RegisterAssetSchema).min(1).max(500) }).or(RegisterAssetSchema.transform((a) => ({ assets: [a] })));
  const parsed = list.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ") }, { status: 400 });
  }
  try {
    const saved = [];
    for (const a of parsed.data.assets) saved.push(await upsertChannelAsset(a));
    if (saved.some((s) => s.hashStatus === "pending")) await nudgeWorker();
    return NextResponse.json({ saved: saved.map((s) => ({ id: s.id, platform: s.platform, externalId: s.externalId, hashStatus: s.hashStatus })) }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: friendlyDbError(error, "Could not save the asset.") }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return NextResponse.json({ error: "Invalid id." }, { status: 400 });
  try {
    await deleteChannelAsset(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: friendlyDbError(error, "Could not delete the asset.") }, { status: 500 });
  }
}
