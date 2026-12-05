import { existsSync } from "fs";
import { mkdir, readFile, writeFile } from "fs/promises";
import path from "path";
import { videoAssetsDir } from "@/lib/storage";
import type { GroundedClaim } from "@/lib/tv-news/grounding";

export type V2Record = {
  thumbnails: string[];
  shorts: Array<{ path: string; title: string; description: string; tags: string[]; hook: string }>;
  titles: Array<{ text: string; score: number; reasons: string[] }>;
  thumbnailScores: Array<{ id: string; headline: string; score: number; reasons: string[] }>;
  claims: GroundedClaim[];
  graphics: string;
  baked: string[];
  schedule: {
    when?: string;
    ist?: string;
    et?: string;
    reason?: string;
    status?: string;
    rumbleUrl?: string;
    approved?: boolean;
  } | null;
};

function fileFor(showId: string): string {
  return path.join(videoAssetsDir(), "tv-v2", `${showId.replace(/[^a-zA-Z0-9_-]/g, "")}.json`);
}

export async function readV2(showId: string): Promise<V2Record | null> {
  const file = fileFor(showId);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(await readFile(file, "utf8")) as V2Record;
  } catch {
    return null;
  }
}

export async function writeV2(showId: string, patch: Partial<V2Record>): Promise<V2Record> {
  const current = (await readV2(showId)) ?? {
    thumbnails: [],
    shorts: [],
    titles: [],
    thumbnailScores: [],
    claims: [],
    graphics: "ffmpeg",
    baked: [],
    schedule: null,
  };
  const next = { ...current, ...patch };
  await mkdir(path.dirname(fileFor(showId)), { recursive: true });
  await writeFile(fileFor(showId), JSON.stringify(next, null, 2), "utf8");
  return next;
}
