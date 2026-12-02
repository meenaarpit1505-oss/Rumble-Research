import * as cheerio from "cheerio";
import type { AnyNode } from "domhandler";
import { isWithinHours, parseCount, parseTimestamp } from "@/lib/parse";
import { safeHttpUrl } from "@/lib/utils";

export type ScrapedVideo = {
  title: string;
  url: string;
  thumbnail: string | null;
  durationText?: string | null;
  views: number;
  viewsText: string | null;
  uploadText: string | null;
  uploadedAt: Date | null;
  channelName: string | null;
  channelUrl: string | null;
  subscribers: number | null;
  outlierRatio: number | null;
  isLast24h: boolean;
  position: number;
};

export type ParsedChannel = {
  name: string | null;
  subscribers: number | null;
};

const TITLE_SELECTORS = ["h3.video-item--title", ".video-item--title", "h3", "[class*='video-title']"];
const URL_SELECTORS = ["a.video-item--a", "a.videostream__link", "a[href*='/v']", "a[href*='rumble.com/v']"];
const THUMB_SELECTORS = ["img.video-item--img", "img[class*='thumbnail']", "video", "img"];
const VIEW_SELECTORS = [
  ".video-counters--item.video-item--views",
  ".video-item--views",
  "span.video-item--meta.video-item--views",
  "[class*='views--count']",
];
const TIME_SELECTORS = [
  "time.video-item--time",
  "time.video-item--meta",
  "time[datetime]",
  ".video-item--time",
  "[class*='videostream__time']",
];
const CHANNEL_LINK_SELECTORS = [
  "a.video-item--by-a",
  "address a[rel='author']",
  "a[href*='/c/']",
  "a[href*='/user/']",
  "[class*='channel'] a",
];
const CHANNEL_NAME_SELECTORS = [".ellipsis-1", "a.video-item--by-a", "address", "[class*='by-a']", "[class*='channel-name']"];

function attempt<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

function cleanText(value: string): string {
  return value.replace(/\s+/g, " ").replace(/\bVerified\b/g, "").trim();
}

function absolutizeRumble(href: string | undefined): string | null {
  if (!href) return null;
  let value = href.trim();
  const archived = value.match(/(?:https?:\/\/web\.archive\.org)?\/web\/\d+(?:im_|cs_|js_)?\/(https?:\/\/\S+)/i);
  if (archived) value = archived[1];
  if (value.startsWith("//")) value = `https:${value}`;
  if (value.startsWith("/")) value = `https://rumble.com${value}`;
  const safe = safeHttpUrl(value);
  if (!safe) return null;
  try {
    const url = new URL(safe);
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return safe;
  }
}

function firstElement(
  $: cheerio.CheerioAPI,
  root: cheerio.Cheerio<AnyNode>,
  selectors: string[],
): cheerio.Cheerio<AnyNode> | null {
  for (const selector of selectors) {
    const found = attempt(() => root.find(selector).first(), null);
    if (found && found.length > 0) return found;
  }
  return null;
}

function readCount(el: cheerio.Cheerio<AnyNode>): { value: number; text: string } {
  const text = cleanText(el.text());
  const data = (el.attr("data-value") ?? "").trim();
  if (/^\d[\d,]*$/.test(data)) {
    return { value: parseCount(data), text: text || data };
  }
  if (/^\d+(?:\.\d+)?\s*[KMB]$/i.test(data)) {
    return { value: parseCount(data), text: text || data };
  }
  return { value: parseCount(text), text };
}

export function formatDurationSeconds(raw: string | number | null | undefined): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const trimmed = String(raw).trim();
  if (/^\d+:\d{2}(:\d{2})?$/.test(trimmed)) return trimmed;
  const total = Number(trimmed);
  if (!Number.isFinite(total) || total < 0) return null;
  const seconds = Math.round(total);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(secs)}` : `${minutes}:${pad(secs)}`;
}

function parseRumCardVideo(
  $: cheerio.CheerioAPI,
  root: cheerio.Cheerio<AnyNode>,
  now: Date,
  position: number,
): ScrapedVideo | null {
  const title = cleanText(
    root.attr("video-title") || root.find(".rum-card-video__title").first().text() || root.find("img").first().attr("alt") || "",
  );
  const url = absolutizeRumble(
    root.attr("url") || root.find("a[href*='/v'], a[href*='rumble.com/v']").first().attr("href"),
  );
  const thumbnail = absolutizeRumble(
    root.attr("src") || root.find("img").first().attr("src") || root.find("img").first().attr("data-src") || undefined,
  );
  const durationText =
    formatDurationSeconds(root.attr("duration")) ||
    cleanText(root.find("[class*='badge--duration'], [class*='duration']").first().text()) ||
    null;

  const viewsAttr = (root.attr("views") ?? "").trim();
  let views = 0;
  let viewsText: string | null = null;
  if (/^\d+$/.test(viewsAttr)) {
    views = Number(viewsAttr);
    viewsText = viewsAttr;
  }
  const metaText = cleanText(root.find(".rum-card-video__meta-link, .rum-card-video__meta").first().text());
  const viewsMatch = metaText.match(/([\d.,]+\s*[KMB]?)\s+views/i);
  if (viewsMatch?.[1]) {
    viewsText = `${viewsMatch[1].trim()} views`;
    if (!views) views = parseCount(viewsMatch[1]);
  } else if (!views && viewsAttr) {
    views = parseCount(viewsAttr);
  }

  const uploadFromMeta = metaText
    ? cleanText(metaText.split(/[・·•]/)[0] ?? "")
    : "";
  const timeAttr = root.attr("time") || root.attr("scheduled-time") || null;
  const uploadedAt = parseTimestamp(timeAttr, uploadFromMeta || null, now);
  const channelName = cleanText(root.attr("creator-name") || root.find(".rum-card-video__channel").first().text()) || null;
  const channelUrl = absolutizeRumble(root.attr("creator-url") || root.find(".rum-card-video__channel a, a[href*='/c/'], a[href*='/user/']").first().attr("href"));

  if (!title || !url) return null;
  return {
    title,
    url,
    thumbnail,
    durationText,
    views,
    viewsText,
    uploadText: uploadFromMeta || null,
    uploadedAt,
    channelName,
    channelUrl,
    subscribers: null,
    outlierRatio: null,
    isLast24h: isWithinHours(uploadedAt, 24, now),
    position,
  };
}

function listingCards($: cheerio.CheerioAPI): AnyNode[] {
  const rumCards = $("rum-card-video").toArray();
  if (rumCards.length > 0) return rumCards;
  const listing = $("li.video-listing-entry").toArray();
  if (listing.length > 0) return listing;
  const articles = $("article.video-item").toArray();
  if (articles.length > 0) return articles;
  return $(".videostream").toArray();
}

export function parseRumbleSearchHtml(html: string, options?: { now?: Date; limit?: number }): ScrapedVideo[] {
  const now = options?.now ?? new Date();
  const limit = options?.limit ?? 15;
  const $ = cheerio.load(html);
  const cards = listingCards($);

  const videos: ScrapedVideo[] = [];
  const seen = new Set<string>();

  for (const card of cards) {
    if (videos.length >= limit) break;
    const root = $(card);
    const isRumCard = (root.prop("tagName") ?? "").toString().toLowerCase() === "rum-card-video";
    const video = attempt(
      () => (isRumCard ? parseRumCardVideo($, root, now, videos.length + 1) : parseCard($, root, now, videos.length + 1)),
      null,
    );
    if (!video || !video.title || !video.url) continue;
    if (seen.has(video.url)) continue;
    seen.add(video.url);
    videos.push(video);
  }
  return videos;
}

function parseCard(
  $: cheerio.CheerioAPI,
  root: cheerio.Cheerio<AnyNode>,
  now: Date,
  position: number,
): ScrapedVideo | null {
  const title = attempt(() => {
    const el = firstElement($, root, TITLE_SELECTORS);
    const text = el ? cleanText(el.text()) : "";
    if (text) return text;
    const alt = root.find("img.video-item--img, img").first().attr("alt");
    return cleanText(alt ?? "");
  }, "");

  const url = attempt(() => {
    const el = firstElement($, root, URL_SELECTORS);
    const href = el?.attr("href") ?? root.find("a").first().attr("href");
    return absolutizeRumble(href);
  }, null);

  const thumbnail = attempt(() => {
    const el = firstElement($, root, THUMB_SELECTORS);
    const src = el?.attr("src") || el?.attr("data-src") || el?.attr("poster");
    return absolutizeRumble(src);
  }, null);

  const durationText = attempt(() => {
    const el = root.find(".video-item--duration, [class*='duration']").first();
    const raw = cleanText(el.attr("data-value") || el.text() || "");
    return raw || null;
  }, null);

  const views = attempt(() => {
    const el = firstElement($, root, VIEW_SELECTORS);
    if (el) return readCount(el);
    const match = root.text().match(/([\d.,]+\s*[KMB]?)\s+views/i);
    return { value: parseCount(match?.[1] ?? ""), text: match?.[1]?.trim() ?? "" };
  }, { value: 0, text: "" });

  const time = attempt(() => {
    const el = firstElement($, root, TIME_SELECTORS);
    const text = el ? cleanText(el.text()) || el.attr("title") || null : null;
    const datetime = el?.attr("datetime") ?? null;
    return { text, uploadedAt: parseTimestamp(datetime, text, now) };
  }, { text: null as string | null, uploadedAt: null as Date | null });

  const channel = attempt(() => {
    const link = firstElement($, root, CHANNEL_LINK_SELECTORS);
    const nameEl = firstElement($, root, CHANNEL_NAME_SELECTORS);
    const name = cleanText(nameEl?.text() || link?.text() || "");
    const href = absolutizeRumble(link?.attr("href"));
    return { name: name || null, url: href };
  }, { name: null as string | null, url: null as string | null });

  if (!title || !url) return null;
  return {
    title,
    url,
    thumbnail,
    durationText,
    views: views.value,
    viewsText: views.text || null,
    uploadText: time.text,
    uploadedAt: time.uploadedAt,
    channelName: channel.name,
    channelUrl: channel.url,
    subscribers: null,
    outlierRatio: null,
    isLast24h: isWithinHours(time.uploadedAt, 24, now),
    position,
  };
}

export function parseChannelAudience(html: string): ParsedChannel {
  const $ = cheerio.load(html);
  const name = attempt(() => {
    const heading = cleanText($("h1.channel-header--title, h1").first().text());
    if (heading) return heading;
    const match = html.match(/"name"\s*:\s*"([^"]{2,80})"/);
    return match ? cleanText(match[1]) : null;
  }, null);

  const subscribers = attempt(() => readAudienceCount(html, $), null);
  return { name, subscribers };
}

function readAudienceCount(html: string, $: cheerio.CheerioAPI): number | null {
  const visible = attempt(() => {
    const nodes = $("span, div, li").toArray();
    for (const node of nodes) {
      const text = cleanText($(node).text());
      if (/^[\d.,]+\s*[KMB]?\s+(followers|subscribers)$/i.test(text)) return parseCount(text);
    }
    const match = html.match(/([\d][\d.,]*\s*[KMB]?)\s+(Followers|Subscribers)/);
    return match ? parseCount(match[1]) : null;
  }, null);

  const jsonFollowers = attempt(() => {
    const match = html.match(/"followers"\s*:\s*(\d+)/);
    return match ? Number(match[1]) : null;
  }, null);
  const jsonSubscribers = attempt(() => {
    const match = html.match(/"subscribers"\s*:\s*(\d+)/);
    return match ? Number(match[1]) : null;
  }, null);

  if (jsonFollowers && jsonFollowers > 0) return jsonFollowers;
  if (visible && visible > 0) return visible;
  if (jsonSubscribers && jsonSubscribers > 0) return jsonSubscribers;
  if (visible === 0 || jsonFollowers === 0) return 0;
  return null;
}

export function applySubscribers(video: ScrapedVideo, subscribers: number | null, channelName?: string | null): ScrapedVideo {
  const next = { ...video };
  if (subscribers !== null && subscribers !== undefined) next.subscribers = subscribers;
  if (channelName && !next.channelName) next.channelName = channelName;
  if (next.subscribers === null || next.subscribers === undefined) {
    next.outlierRatio = null;
  } else {
    next.outlierRatio = next.views / Math.max(next.subscribers, 1);
  }
  return next;
}

export function summarizeVideos(videos: ScrapedVideo[]): {
  avgViews: number;
  medianViews: number;
  avgOutlierRatio: number;
  maxOutlierRatio: number;
  saturation24h: number;
  smallChannelWins: number;
} {
  const views = videos.map((video) => video.views);
  const ratios = videos
    .map((video) => video.outlierRatio)
    .filter((ratio): ratio is number => ratio !== null && Number.isFinite(ratio));
  const avg = views.length ? views.reduce((sum, value) => sum + value, 0) / views.length : 0;
  const sorted = [...views].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length === 0 ? 0 : sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
  const avgOutlier = ratios.length ? ratios.reduce((sum, value) => sum + value, 0) / ratios.length : 0;
  const maxOutlier = ratios.length ? Math.max(...ratios) : 0;
  const smallChannelWins = videos.filter((video) => {
    if (video.subscribers === null || video.subscribers === undefined) return false;
    return video.subscribers < 25_000 && video.views / Math.max(video.subscribers, 1) >= 3;
  }).length;
  return {
    avgViews: avg,
    medianViews: median,
    avgOutlierRatio: avgOutlier,
    maxOutlierRatio: maxOutlier,
    saturation24h: videos.filter((video) => video.isLast24h).length,
    smallChannelWins,
  };
}
