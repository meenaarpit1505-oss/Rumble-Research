import { createHash } from "crypto";
import { createWriteStream, existsSync } from "fs";
import { mkdir, writeFile } from "fs/promises";
import path from "path";
import { pipeline } from "stream/promises";
import { Readable } from "stream";
import { getConfig } from "@/lib/env";
import { videoAssetsDir } from "@/lib/storage";
import {
  acceptCommonsLicense,
  commonsRequiresCredit,
  isAllowedDownloadUrl,
  isBlockedAssetUrl,
  type AssetProvider,
} from "@/lib/tv-news/license";

export type BrollHit = {
  provider: AssetProvider;
  downloadUrl: string;
  previewUrl: string;
  license: string;
  licenseUrl: string;
  author: string;
  sourceUrl: string;
  attribution: string;
  requiresCredit: boolean;
  keywords: string;
};

export type BrollSearchResult = {
  hits: BrollHit[];
  notices: string[];
};

function cacheDir(): string {
  return path.join(videoAssetsDir(), "tv-cache");
}

function hashKey(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 16);
}

export async function searchBroll(query: string): Promise<BrollSearchResult> {
  const keywords = query.trim() || "news studio";
  const notices: string[] = [];
  if (process.env.TV_NEWS_CI === "1" || process.env.TV_NEWS_OFFLINE === "1") {
    return { hits: [], notices: ["Network stills are skipped in offline or CI mode. A generated plate is used."] };
  }
  const config = getConfig();
  const hits: BrollHit[] = [];
  if (!config.pexelsKey) notices.push("PEXELS_API_KEY is empty, so Pexels stills are off.");
  else hits.push(...(await pexels(keywords, config.pexelsKey)));
  if (!config.pixabayKey) notices.push("PIXABAY_API_KEY is empty, so Pixabay stills are off.");
  else hits.push(...(await pixabay(keywords, config.pixabayKey)));
  const commons = await wikimedia(keywords);
  if (commons.length === 0) notices.push("Wikimedia Commons returned no public-domain or CC still for this line.");
  hits.push(...commons);
  return {
    hits: hits.filter((hit) => !isBlockedAssetUrl(hit.downloadUrl) && !isBlockedAssetUrl(hit.sourceUrl)),
    notices,
  };
}

async function pexels(query: string, key: string): Promise<BrollHit[]> {
  try {
    const response = await fetch(`https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=5`, {
      headers: { Authorization: key },
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) return [];
    const payload = (await response.json()) as {
      photos?: Array<{
        url?: string;
        photographer?: string;
        src?: { large?: string };
      }>;
    };
    return (payload.photos ?? [])
      .filter((photo) => photo.src?.large && isAllowedDownloadUrl(photo.src.large))
      .map((photo) => ({
        provider: "pexels" as const,
        downloadUrl: photo.src?.large || "",
        previewUrl: photo.src?.large || "",
        license: "Pexels License",
        licenseUrl: "https://www.pexels.com/license/",
        author: photo.photographer || "Pexels",
        sourceUrl: photo.url || "https://www.pexels.com",
        attribution: photo.photographer ? `${photo.photographer} / Pexels` : "Pexels",
        requiresCredit: false,
        keywords: query,
      }));
  } catch {
    return [];
  }
}

async function pixabay(query: string, key: string): Promise<BrollHit[]> {
  try {
    const response = await fetch(
      `https://pixabay.com/api/?key=${encodeURIComponent(key)}&q=${encodeURIComponent(query)}&image_type=photo&per_page=5`,
      { signal: AbortSignal.timeout(12_000) },
    );
    if (!response.ok) return [];
    const payload = (await response.json()) as {
      hits?: Array<{ largeImageURL?: string; pageURL?: string; user?: string }>;
    };
    return (payload.hits ?? [])
      .filter((hit) => hit.largeImageURL && isAllowedDownloadUrl(hit.largeImageURL))
      .map((hit) => ({
        provider: "pixabay" as const,
        downloadUrl: hit.largeImageURL || "",
        previewUrl: hit.largeImageURL || "",
        license: "Pixabay Content License",
        licenseUrl: "https://pixabay.com/service/license-summary/",
        author: hit.user || "Pixabay",
        sourceUrl: hit.pageURL || "https://pixabay.com",
        attribution: hit.user ? `${hit.user} / Pixabay` : "Pixabay",
        requiresCredit: false,
        keywords: query,
      }));
  } catch {
    return [];
  }
}

async function wikimedia(query: string): Promise<BrollHit[]> {
  try {
    const endpoint = new URL("https://commons.wikimedia.org/w/api.php");
    endpoint.searchParams.set("action", "query");
    endpoint.searchParams.set("format", "json");
    endpoint.searchParams.set("generator", "search");
    endpoint.searchParams.set("gsrsearch", query);
    endpoint.searchParams.set("gsrnamespace", "6");
    endpoint.searchParams.set("gsrlimit", "6");
    endpoint.searchParams.set("prop", "imageinfo");
    endpoint.searchParams.set("iiprop", "url|extmetadata");
    const response = await fetch(endpoint, {
      headers: { "User-Agent": "HeartlandReport/1.0 (Rumble Radar local video tool)" },
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) return [];
    const payload = (await response.json()) as {
      query?: {
        pages?: Record<
          string,
          {
            title?: string;
            imageinfo?: Array<{
              url?: string;
              descriptionurl?: string;
              extmetadata?: Record<string, { value?: string }>;
            }>;
          }
        >;
      };
    };
    const pages = Object.values(payload.query?.pages ?? {});
    const hits: BrollHit[] = [];
    for (const page of pages) {
      const info = page.imageinfo?.[0];
      const license = info?.extmetadata?.LicenseShortName?.value || "";
      const url = info?.url || "";
      if (!acceptCommonsLicense(license) || !isAllowedDownloadUrl(url)) continue;
      const author = stripTags(info?.extmetadata?.Artist?.value || "Wikimedia Commons");
      const credit = commonsRequiresCredit(license);
      hits.push({
        provider: "wikimedia",
        downloadUrl: url,
        previewUrl: url,
        license,
        licenseUrl: info?.descriptionurl || "https://commons.wikimedia.org",
        author,
        sourceUrl: info?.descriptionurl || "https://commons.wikimedia.org",
        attribution: credit ? `${author} / ${license}` : author,
        requiresCredit: credit,
        keywords: query,
      });
    }
    return hits;
  } catch {
    return [];
  }
}

function stripTags(value: string): string {
  return value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
}

export async function downloadBroll(hit: BrollHit): Promise<string | null> {
  if (!isAllowedDownloadUrl(hit.downloadUrl) || isBlockedAssetUrl(hit.sourceUrl)) return null;
  const ext = path.extname(new URL(hit.downloadUrl).pathname).toLowerCase() || ".jpg";
  const safeExt = [".jpg", ".jpeg", ".png", ".webp"].includes(ext) ? ext : ".jpg";
  const dest = path.join(cacheDir(), `broll-${hit.provider}-${hashKey(hit.downloadUrl)}${safeExt}`);
  if (existsSync(dest)) return dest;
  await mkdir(cacheDir(), { recursive: true });
  const response = await fetch(hit.downloadUrl, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok || !response.body) return null;
  const finalUrl = response.url || hit.downloadUrl;
  if (!isAllowedDownloadUrl(finalUrl)) return null;
  const temp = `${dest}.part`;
  await pipeline(Readable.fromWeb(response.body as import("stream/web").ReadableStream), createWriteStream(temp));
  const { rename } = await import("fs/promises");
  await rename(temp, dest);
  return dest;
}

export async function writeGeneratedPlate(label: string, keywords: string): Promise<{ path: string; hit: BrollHit }> {
  const dest = path.join(cacheDir(), `plate-${hashKey(keywords + label)}.svg`);
  await mkdir(cacheDir(), { recursive: true });
  const text = label.replace(/[<>&]/g, " ").slice(0, 80);
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720">
  <rect width="1280" height="720" fill="#16365f"/>
  <text x="64" y="360" fill="#f7f1e4" font-size="54" font-family="sans-serif">${text}</text>
</svg>`;
  await writeFile(dest, svg, "utf8");
  return {
    path: dest,
    hit: {
      provider: "generated",
      downloadUrl: "",
      previewUrl: "",
      license: "generated-original",
      licenseUrl: "",
      author: "Heartland Report",
      sourceUrl: "",
      attribution: "",
      requiresCredit: false,
      keywords,
    },
  };
}
