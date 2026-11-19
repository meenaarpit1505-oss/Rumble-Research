import { existsSync, readFileSync } from "fs";
import { getConfig } from "@/lib/env";
import { detectBlock } from "@/lib/scrapers/block";
import { parseRumbleSearchHtml, type ScrapedVideo } from "@/lib/scrapers/rumble-parse";

type StoredCookie = { name?: string; value?: string; domain?: string };

export function proxyList(): string[] {
  const many = (process.env.SCRAPER_PROXIES ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  const single = getConfig().scraperProxy;
  if (single) many.unshift(single);
  return [...new Set(many)];
}

export function storageStatePath(): string | null {
  const file = getConfig().rumbleStorageState;
  return file && existsSync(file) ? file : null;
}

export function profileDir(): string {
  return process.env.RUMBLE_PROFILE_DIR?.trim() || "";
}

function cookieHeader(): string {
  const file = storageStatePath();
  if (!file) return "";
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as { cookies?: StoredCookie[] };
    return (parsed.cookies ?? [])
      .filter((cookie) => cookie.name && cookie.value && (cookie.domain ?? "").includes("rumble"))
      .map((cookie) => `${cookie.name}=${cookie.value}`)
      .join("; ");
  } catch {
    return "";
  }
}

export async function fetchSearchHtml(keyword: string): Promise<string | null> {
  const cookie = cookieHeader();
  if (!cookie) return null;
  try {
    const response = await fetch(`https://rumble.com/search/video?q=${encodeURIComponent(keyword)}`, {
      headers: {
        Cookie: cookie,
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Accept: "text/html",
      },
      signal: AbortSignal.timeout(20_000),
      redirect: "follow",
    });
    const html = await response.text();
    if (detectBlock(html, response.status)) return null;
    return html;
  } catch {
    return null;
  }
}

export async function fallbackSupply(keyword: string): Promise<{ videos: ScrapedVideo[]; mode: "session-fetch" | "trend-only" }> {
  const html = await fetchSearchHtml(keyword);
  if (!html) return { videos: [], mode: "trend-only" };
  const videos = parseRumbleSearchHtml(html);
  if (videos.length === 0) return { videos: [], mode: "trend-only" };
  return { videos, mode: "session-fetch" };
}
