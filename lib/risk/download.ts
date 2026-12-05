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

/**
 * Download with yt-dlp; if that fails on a rumble.com page (Cloudflare 403 is
 * common from datacenter IPs), fall back to the app's Playwright scraper
 * session, which reuses the saved Rumble login / browser profile.
 */
export async function downloadVideo(ytDlp: string, url: string, dir: string): Promise<DownloadResult> {
  if (!isAllowedVideoUrl(url)) throw new Error("Only http(s) video URLs are supported.");
  await mkdir(dir, { recursive: true });
  try {
    return await downloadWithYtDlp(ytDlp, url, dir);
  } catch (error) {
    if (!/(^|\.)rumble\.com$/i.test(new URL(url).hostname)) throw error;
    const first = error instanceof Error ? error.message : String(error);
    try {
      return await downloadRumbleWithBrowser(url, dir);
    } catch (fallback) {
      const second = fallback instanceof Error ? fallback.message : String(fallback);
      throw new Error(`${first} | Browser fallback: ${second}`);
    }
  }
}

async function downloadWithYtDlp(ytDlp: string, url: string, dir: string): Promise<DownloadResult> {
  const cookies = (process.env.RISK_YTDLP_COOKIES ?? "").trim();
  const args = [
    ...(cookies ? ["--cookies", cookies] : []),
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

type EmbedJson = {
  title?: string;
  duration?: number;
  i?: string;
  u?: { mp4?: { url?: string } };
  ua?: { mp4?: Record<string, { url?: string; meta?: { h?: number } }> };
};

/** Pick the best MP4 at or below 720p from Rumble's embed JSON. */
export function pickRumbleMp4(j: EmbedJson): string | null {
  const variants = Object.entries(j.ua?.mp4 ?? {})
    .map(([key, v]) => ({ h: v.meta?.h ?? Number(key), url: v.url }))
    .filter((v): v is { h: number; url: string } => Boolean(v.url) && Number.isFinite(v.h))
    .sort((a, b) => b.h - a.h);
  const pick = variants.find((v) => v.h <= 720) ?? variants[variants.length - 1];
  return pick?.url ?? j.u?.mp4?.url ?? null;
}

async function downloadRumbleWithBrowser(url: string, dir: string): Promise<DownloadResult> {
  const { launchScraperBrowser, openScraperPage } = await import("@/lib/scrapers/rumble");
  const browser = await launchScraperBrowser();
  try {
    const { page, context } = await openScraperPage(browser);
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 });
    // Give a Cloudflare check page a moment to clear.
    for (let i = 0; i < 10 && /just a moment/i.test(await page.title()); i++) await page.waitForTimeout(2000);
    const html = await page.content();
    const id = /rumble\.com\/embed\/(v[a-z0-9]+)/i.exec(html)?.[1];
    if (!id) {
      const { detectBlock } = await import("@/lib/scrapers/block");
      const blocked = detectBlock(html) || (/just a moment|cf-chl|challenge-platform/i.test(html) ? "Cloudflare check page" : null);
      throw new Error(blocked ? `Rumble showed a bot check (${blocked}). Run npm run rumble:login, or set RUMBLE_HEADLESS=false, then retry.` : `No embed id found on "${await page.title()}".`);
    }
    const json = (await page.evaluate(async (vid: string) => {
      const r = await fetch(`/embedJS/u3/?request=video&ver=2&v=${vid}`, { credentials: "include" });
      return r.ok ? r.json() : null;
    }, id)) as EmbedJson | null;
    if (!json) throw new Error("Rumble embed API did not answer.");
    const mp4 = pickRumbleMp4(json);
    if (!mp4) throw new Error("No MP4 rendition in the embed data.");
    const file = path.join(dir, "source.mp4");
    const res = await fetch(mp4, { signal: AbortSignal.timeout(45 * 60_000) }).catch(() => null);
    const { createWriteStream } = await import("fs");
    const { Readable } = await import("stream");
    const { pipeline } = await import("stream/promises");
    if (res?.ok && res.body) {
      await pipeline(Readable.fromWeb(res.body as unknown as import("stream/web").ReadableStream<Uint8Array>), createWriteStream(file));
    } else {
      const r2 = await context.request.get(mp4, { timeout: 45 * 60_000 });
      if (!r2.ok()) throw new Error(`MP4 download HTTP ${r2.status()}`);
      const { writeFile } = await import("fs/promises");
      await writeFile(file, await r2.body());
    }
    let thumbnailPath: string | null = null;
    if (json.i) {
      const t = await fetch(json.i).catch(() => null);
      if (t?.ok) {
        const { writeFile } = await import("fs/promises");
        thumbnailPath = path.join(dir, "source.jpg");
        await writeFile(thumbnailPath, Buffer.from(await t.arrayBuffer()));
      }
    }
    const desc = /<meta\s+name="description"\s+content="([^"]*)"/i.exec(html)?.[1] ?? "";
    return { file, title: json.title ?? (await page.title()), description: desc, tags: [], thumbnailPath, durationSec: json.duration ?? null };
  } finally {
    await browser.close().catch(() => undefined);
  }
}
