import { createWriteStream } from "fs";
import { pipeline } from "stream/promises";
import { Readable } from "stream";
import { getConfig } from "@/lib/env";
import { writeColorClip } from "@/lib/media/ffmpeg";
import type { ScriptBeat } from "@/lib/media/script";

const COLORS = ["0x142016", "0x1a140c", "0x101820", "0x1b2430", "0x241818"];
const STOP = new Set("the and for that this with from your they have what when just into about".split(" "));

export function queriesForBeat(keyword: string, beat: ScriptBeat): string[] {
  const words = beat.text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((word) => word.length > 3 && !STOP.has(word))
    .slice(0, 4);
  return [...new Set([keyword, words.slice(0, 3).join(" "), `${keyword} city`, "news desk"])].filter((query) => query.trim().length > 2);
}

export async function collectBroll(
  keyword: string,
  beats: ScriptBeat[],
  directory: string,
): Promise<{ files: string[]; source: "pexels" | "pixabay" | "placeholder" }> {
  const config = getConfig();
  const seen = new Set<string>();
  if (config.pexelsKey || config.pixabayKey) {
    const files: string[] = [];
    for (let index = 0; index < beats.length; index += 1) {
      const file = await firstFreshClip(queriesForBeat(keyword, beats[index]), directory, index, seen, config.pexelsKey, config.pixabayKey);
      if (file) files.push(file);
    }
    if (files.length === beats.length) return { files, source: config.pexelsKey ? "pexels" : "pixabay" };
  }
  const files: string[] = [];
  for (let index = 0; index < beats.length; index += 1) {
    const file = `${directory}/plate-${index}.mp4`;
    const seconds = Math.max(8, Math.ceil(beats[index].seconds));
    await writeColorClip(file, seconds, COLORS[index % COLORS.length], keyword);
    files.push(file);
  }
  return { files, source: "placeholder" };
}

async function firstFreshClip(queries: string[], directory: string, index: number, seen: Set<string>, pexelsKey: string, pixabayKey: string): Promise<string | null> {
  for (const query of queries) {
    const link = (pexelsKey ? await pexelsLink(query, pexelsKey, seen) : null) ?? (pixabayKey ? await pixabayLink(query, pixabayKey, seen) : null);
    if (!link || seen.has(link)) continue;
    const file = await downloadFile(link, `${directory}/broll-${index}.mp4`);
    if (file) {
      seen.add(link);
      return file;
    }
  }
  return null;
}

async function pexelsLink(query: string, key: string, seen: Set<string>): Promise<string | null> {
  try {
    const response = await fetch(`https://api.pexels.com/videos/search?query=${encodeURIComponent(query)}&per_page=8`, {
      headers: { Authorization: key },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as { videos?: Array<{ video_files?: Array<{ link?: string; width?: number }> }> };
    for (const video of payload.videos ?? []) {
      const file = video.video_files?.find((item) => (item.width ?? 0) >= 1280 && item.link && !seen.has(item.link)) ?? video.video_files?.find((item) => item.link && !seen.has(item.link));
      if (file?.link) return file.link;
    }
    return null;
  } catch {
    return null;
  }
}

async function pixabayLink(query: string, key: string, seen: Set<string>): Promise<string | null> {
  try {
    const response = await fetch(`https://pixabay.com/api/videos/?key=${encodeURIComponent(key)}&q=${encodeURIComponent(query)}&per_page=8`, {
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as { hits?: Array<{ videos?: { large?: { url?: string }; medium?: { url?: string } } }> };
    for (const hit of payload.hits ?? []) {
      const link = hit.videos?.large?.url ?? hit.videos?.medium?.url;
      if (link && !seen.has(link)) return link;
    }
    return null;
  } catch {
    return null;
  }
}

async function downloadFile(url: string, output: string): Promise<string | null> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (!response.ok || !response.body) return null;
    await pipeline(Readable.fromWeb(response.body as import("stream/web").ReadableStream), createWriteStream(output));
    return output;
  } catch {
    return null;
  }
}
