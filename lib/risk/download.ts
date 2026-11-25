// Post-upload scans: download a Rumble (or any yt-dlp supported) URL with yt-dlp.
import { mkdir, readdir } from "fs/promises";
import path from "path";
import { BinaryMissing, lastLines, run } from "@/lib/risk/proc";

export type DownloadResult = {
  file: string;
  title: string;
  description: string;
  tags: string[];
  thumbnailPath: string | null;
  durationSec: number | null;
};

export function isAllowedVideoUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

export async function downloadVideo(ytDlp: string, url: string, dir: string): Promise<DownloadResult> {
  if (!isAllowedVideoUrl(url)) throw new Error("Only http(s) video URLs are supported.");
  await mkdir(dir, { recursive: true });
  const args = [
    "--no-playlist",
    "--no-progress",
    "--restrict-filenames",
    "-f", "bv*[height<=720]+ba/b[height<=720]/best",
    "--merge-output-format", "mp4",
    "--write-info-json",
    "--write-thumbnail",
    "--convert-thumbnails", "jpg",
    "-o", path.join(dir, "source.%(ext)s"),
    url,
  ];
  let r;
  try {
    r = await run(ytDlp, args, { timeoutMs: 45 * 60_000 });
  } catch (e) {
    if (e instanceof BinaryMissing) throw new Error("yt-dlp is not installed. Install it (pip install yt-dlp, or winget install yt-dlp) or set RISK_YTDLP_BIN.");
    throw e;
  }
  if (r.code !== 0) throw new Error(`yt-dlp could not download the video: ${lastLines(r.stderr)}`);
  const names = await readdir(dir);
  const video = names.find((n) => /^source\.(mp4|mkv|webm|mov)$/i.test(n));
  if (!video) throw new Error("yt-dlp finished but no video file was written.");
  const thumb = names.find((n) => /^source\.(jpg|jpeg|png|webp)$/i.test(n));
  let info: { title?: string; description?: string; tags?: string[]; duration?: number } = {};
  const infoName = names.find((n) => n.endsWith(".info.json"));
  if (infoName) {
    const { readFile } = await import("fs/promises");
    try {
      info = JSON.parse(await readFile(path.join(dir, infoName), "utf8"));
    } catch {
      info = {};
    }
  }
  return {
    file: path.join(dir, video),
    title: info.title ?? "",
    description: info.description ?? "",
    tags: Array.isArray(info.tags) ? info.tags.slice(0, 50) : [],
    thumbnailPath: thumb ? path.join(dir, thumb) : null,
    durationSec: typeof info.duration === "number" ? info.duration : null,
  };
}
