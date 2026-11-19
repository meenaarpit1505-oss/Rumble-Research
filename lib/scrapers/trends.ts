import Parser from "rss-parser";
import { getConfig } from "@/lib/env";
import { decodeBasicEntities } from "@/lib/utils";
import { NEWS_FEEDS, googleTrendsUrl, woeidForGeo } from "@/lib/scrapers/feeds";
import { buildTrends, normalizeKeyword, primaryKeyword, type RawHit, type TrendDraft } from "@/lib/scrapers/keywords";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

type TrendItem = {
  title?: string;
  pubDate?: string;
  isoDate?: string;
  approxTraffic?: string;
  content?: string;
  contentSnippet?: string;
};

const parser = new Parser<Record<string, never>, TrendItem>({
  timeout: 20_000,
  headers: {
    "User-Agent": USER_AGENT,
    Accept: "application/rss+xml, application/xml, text/xml, */*",
  },
  customFields: {
    item: [["ht:approx_traffic", "approxTraffic"]],
  },
});

export type TrendLogger = (level: "info" | "warn" | "error", message: string) => void;

function parseTraffic(raw: string | undefined): number {
  if (!raw) return 0;
  const match = raw.replace(/,/g, "").match(/(\d+(?:\.\d+)?)(\s*[KMB])?/i);
  if (!match) return 0;
  const value = Number(match[1]);
  const unit = match[2]?.trim().toUpperCase();
  const multiplier = unit === "B" ? 1_000_000_000 : unit === "M" ? 1_000_000 : unit === "K" ? 1_000 : 1;
  return Math.round(value * multiplier);
}

function trafficByTitle(xml: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const chunk of xml.split(/<item\b/i).slice(1)) {
    const title = decodeBasicEntities(chunk.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "").trim();
    const traffic = chunk.match(/<ht:approx_traffic>([\s\S]*?)<\/ht:approx_traffic>/i)?.[1]?.trim();
    if (title && traffic) map.set(title.toLowerCase(), traffic);
  }
  return map;
}

async function fetchText(url: string): Promise<string> {
  const response = await fetch(url, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/rss+xml, application/xml, text/xml, */*" },
    signal: AbortSignal.timeout(20_000),
    redirect: "follow",
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}

function published(item: TrendItem): Date | null {
  const raw = item.isoDate || item.pubDate;
  if (!raw) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

async function fetchGoogleTrends(geo: string, hours: number | undefined, source: string, log: TrendLogger): Promise<RawHit[]> {
  const url = googleTrendsUrl(geo, hours);
  try {
    const xml = await fetchText(url);
    const feed = await parser.parseString(xml);
    const traffic = trafficByTitle(xml);
    const hits: RawHit[] = [];
    for (const item of feed.items ?? []) {
      const title = decodeBasicEntities(item.title ?? "").trim();
      if (!title) continue;
      const approx = item.approxTraffic || traffic.get(title.toLowerCase());
      hits.push({
        keyword: title,
        source,
        category: "General",
        traffic: parseTraffic(approx),
        publishedAt: published(item),
        headline: title,
        fromGoogle: true,
      });
    }
    log("info", `${source}: ${hits.length} trends from ${geo}.`);
    return hits;
  } catch (error) {
    const message = error instanceof Error ? error.message : "request failed";
    log("warn", `${source} failed (${message}). Continuing without it.`);
    return [];
  }
}

async function fetchNews(log: TrendLogger): Promise<RawHit[]> {
  const hits: RawHit[] = [];
  await Promise.all(
    NEWS_FEEDS.map(async (feed) => {
      try {
        const xml = await fetchText(feed.url);
        const parsed = await parser.parseString(xml);
        let kept = 0;
        for (const item of (parsed.items ?? []).slice(0, 40)) {
          const title = decodeBasicEntities(item.title ?? "").trim();
          const keyword = primaryKeyword(title);
          if (!keyword) continue;
          hits.push({
            keyword,
            source: feed.source,
            category: feed.category,
            traffic: 0,
            publishedAt: published(item),
            headline: title,
            fromGoogle: false,
          });
          kept += 1;
        }
        log("info", `${feed.source}: ${kept} headlines.`);
      } catch (error) {
        const message = error instanceof Error ? error.message : "request failed";
        log("warn", `${feed.source} failed (${message}).`);
      }
    }),
  );
  return hits;
}

async function fetchXTrends(geo: string, log: TrendLogger): Promise<RawHit[]> {
  const token = getConfig().xBearer;
  if (!token) {
    log("info", "X trend source skipped: X_BEARER_TOKEN is not set.");
    return [];
  }
  const woeid = woeidForGeo(geo);
  const endpoints = [
    `https://api.x.com/2/trends/by/woeid/${woeid}`,
    `https://api.twitter.com/2/trends/by/woeid/${woeid}`,
    `https://api.twitter.com/1.1/trends/place.json?id=${woeid}`,
  ];
  for (const endpoint of endpoints) {
    try {
      const response = await fetch(endpoint, {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
        signal: AbortSignal.timeout(15_000),
      });
      if (response.status === 401 || response.status === 403) {
        log("warn", `X trends rejected the bearer token (${response.status}). Skipping X.`);
        return [];
      }
      if (!response.ok) continue;
      const payload = (await response.json()) as unknown;
      const hits = parseXPayload(payload);
      if (hits.length > 0) {
        log("info", `X trends: ${hits.length} keywords.`);
        return hits;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "request failed";
      log("warn", `X trends request failed (${message}).`);
    }
  }
  log("warn", "X trends returned no usable payload. Skipping X.");
  return [];
}

function parseXPayload(payload: unknown): RawHit[] {
  const hits: RawHit[] = [];
  const push = (name: unknown, volume: unknown) => {
    if (typeof name !== "string" || !name.trim()) return;
    const traffic = typeof volume === "number" ? volume : 0;
    hits.push({
      keyword: name.trim(),
      source: "x",
      category: "General",
      traffic,
      publishedAt: new Date(),
      headline: name.trim(),
      fromGoogle: false,
    });
  };
  if (Array.isArray(payload)) {
    for (const entry of payload) {
      if (!entry || typeof entry !== "object") continue;
      const trends = (entry as { trends?: unknown }).trends;
      if (Array.isArray(trends)) {
        for (const trend of trends) {
          if (!trend || typeof trend !== "object") continue;
          const record = trend as { name?: unknown; tweet_volume?: unknown };
          push(record.name, record.tweet_volume);
        }
      }
    }
  }
  if (payload && typeof payload === "object" && "data" in payload) {
    const data = (payload as { data?: unknown }).data;
    if (Array.isArray(data)) {
      for (const trend of data) {
        if (!trend || typeof trend !== "object") continue;
        const record = trend as { trend_name?: unknown; name?: unknown; tweet_count?: unknown; tweet_volume?: unknown };
        push(record.trend_name ?? record.name, record.tweet_count ?? record.tweet_volume);
      }
    }
  }
  return hits;
}

function mergeGoogleFeeds(daily: RawHit[], realtime: RawHit[]): RawHit[] {
  const dailyKeys = new Set(daily.map((hit) => normalizeKeyword(hit.keyword)));
  const realtimeOnly = realtime.filter((hit) => !dailyKeys.has(normalizeKeyword(hit.keyword)));
  if (realtimeOnly.length === 0) {
    return daily.map((hit) => ({ ...hit, source: "google-trends" }));
  }
  return [...daily, ...realtimeOnly];
}

export async function ingestTrends(options?: { geo?: string; log?: TrendLogger; now?: Date }): Promise<TrendDraft[]> {
  const geo = options?.geo ?? getConfig().trendGeo;
  const log = options?.log ?? (() => undefined);
  const [daily, realtime, hourly, news, x] = await Promise.all([
    fetchGoogleTrends(geo, undefined, "google-trends-daily", log),
    fetchGoogleTrends(geo, 4, "google-trends-realtime", log),
    fetchGoogleTrends(geo, 1, "google-trends-hourly", log),
    fetchNews(log),
    fetchXTrends(geo, log),
  ]);
  const google = mergeGoogleFeeds(mergeGoogleFeeds(daily, realtime), hourly);
  const drafts = buildTrends([...google, ...news, ...x], options?.now ?? new Date());
  log("info", `Deduped ${drafts.length} keywords. Top velocity is ${drafts[0]?.velocity ?? 0}.`);
  return drafts;
}
