import * as cheerio from "cheerio";
import { parseCount, parseTimestamp } from "@/lib/parse";
import {
  applySubscribers,
  parseChannelAudience,
  parseRumbleSearchHtml,
  type ScrapedVideo,
} from "@/lib/scrapers/rumble-parse";
import { safeHttpUrl } from "@/lib/utils";

export type ParsedChannelPage = {
  channelUrl: string;
  handle: string;
  name: string;
  avatarUrl: string | null;
  description: string | null;
  followers: number;
  totalViews: number;
  videoCount: number;
  videos: ScrapedVideo[];
};

export type ParsedVideoPage = {
  url: string;
  title: string;
  description: string;
  channelName: string | null;
  channelUrl: string | null;
  subscribers: number | null;
  views: number;
  uploadedAt: Date | null;
  tags: string[];
};

function clean(value: string | undefined | null): string {
  if (!value) return "";
  return value.replace(/\s+/g, " ").replace(/\bVerified\b/gi, "").trim();
}

export function normalizeRumbleChannelUrl(input: string): { channelUrl: string; handle: string } | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  let candidate = trimmed;
  if (/^\/?(c|user)\/[A-Za-z0-9_.-]+/i.test(candidate)) {
    const cleanPath = candidate.startsWith("/") ? candidate : `/${candidate}`;
    candidate = `https://rumble.com${cleanPath}`;
  } else if (/^rumble\.com\/(c|user)\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  const safe = safeHttpUrl(candidate);
  if (!safe) return null;

  try {
    const parsed = new URL(safe);
    if (!parsed.hostname.toLowerCase().endsWith("rumble.com")) return null;
    const match = parsed.pathname.match(/^\/(c|user)\/([A-Za-z0-9_.-]+)/i);
    if (!match) return null;
    const prefix = match[1].toLowerCase();
    const slug = match[2];
    return {
      channelUrl: `https://rumble.com/${prefix}/${slug}`,
      handle: `/${prefix}/${slug}`,
    };
  } catch {
    return null;
  }
}


export function rumbleChannelListingUrls(input: string): { all: string; videos: string; livestreams: string } | null {
  const normalized = normalizeRumbleChannelUrl(input);
  if (!normalized) return null;
  return {
    all: normalized.channelUrl,
    videos: `${normalized.channelUrl}/videos`,
    livestreams: `${normalized.channelUrl}/livestreams`,
  };
}

export function pagedRumbleChannelUrl(listingUrl: string, page: number): string {
  const safe = safeHttpUrl(listingUrl);
  if (!safe) return listingUrl;
  try {
    const parsed = new URL(safe);
    if (page <= 1) {
      parsed.searchParams.delete("page");
    } else {
      parsed.searchParams.set("page", String(page));
    }
    return parsed.toString();
  } catch {
    return listingUrl;
  }
}

export function isRumbleVideoUrl(input: string): boolean {
  const trimmed = input.trim();
  const candidate = trimmed.startsWith("rumble.com/") ? `https://${trimmed}` : trimmed;
  const safe = safeHttpUrl(candidate);
  if (!safe) return false;
  try {
    const parsed = new URL(safe);
    if (!parsed.hostname.toLowerCase().endsWith("rumble.com")) return false;
    return /^\/v[a-z0-9]+/i.test(parsed.pathname);
  } catch {
    return false;
  }
}

export function parseRumbleSearchMeta(html: string, cardCount: number): { estimatedResultCount: number } {
  const $ = cheerio.load(html);
  const text = $.root().text();
  const patterns = [
    /of\s+([\d,]+(?:\.\d+)?\s*[KMB]?)\s+results/i,
    /([\d,]+(?:\.\d+)?\s*[KMB]?)\s+(?:video\s+)?results/i,
    /"totalResults"\s*:\s*(\d+)/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern) ?? html.match(pattern);
    if (match?.[1]) {
      const parsed = parseCount(match[1]);
      if (parsed > 0) return { estimatedResultCount: Math.max(parsed, cardCount) };
    }
  }
  const allCards = $("li.video-listing-entry, article.video-item, .videostream").length;
  return { estimatedResultCount: Math.max(allCards, cardCount) };
}

export function parseRumbleChannelPage(
  html: string,
  options?: { channelUrl?: string; now?: Date; limit?: number },
): ParsedChannelPage {
  const now = options?.now ?? new Date();
  const limit = options?.limit ?? 50;
  const normalized = options?.channelUrl ? normalizeRumbleChannelUrl(options.channelUrl) : null;
  const channelUrl = normalized?.channelUrl ?? "https://rumble.com/c/Unknown";
  const handle = normalized?.handle ?? "/c/Unknown";

  const $ = cheerio.load(html);
  const audience = parseChannelAudience(html);
  const ogTitle = clean($("meta[property='og:title']").attr("content"));
  const fallbackSlug = handle.split("/").pop() ?? "Channel";
  const name = clean(audience.name) || ogTitle || fallbackSlug;

  const avatarRaw =
    $("img.channel-header--img, img.channel-header--thumb, .channel-header img").first().attr("src") ||
    $("meta[property='og:image']").attr("content") ||
    null;
  const avatarUrl = avatarRaw ? safeHttpUrl(avatarRaw.startsWith("//") ? `https:${avatarRaw}` : avatarRaw) : null;

  const description =
    clean($(".channel-header--description, .channel-about--description").first().text()) ||
    clean($("meta[property='og:description'], meta[name='description']").first().attr("content")) ||
    null;

  const followers = Math.max(0, audience.subscribers ?? 0);
  const rawVideos = parseRumbleSearchHtml(html, { now, limit });
  const videos = rawVideos.map((video) => {
    const withChannel = {
      ...video,
      channelName: video.channelName || name,
      channelUrl: video.channelUrl || channelUrl,
    };
    return applySubscribers(withChannel, followers > 0 ? followers : null, name);
  });

  const sumViews = videos.reduce((sum, item) => sum + item.views, 0);
  const headerViewsMatch = html.match(/([\d][\d.,]*\s*[KMB]?)\s+total\s+views/i);
  const headerViews = headerViewsMatch ? parseCount(headerViewsMatch[1]) : 0;
  const totalViews = Math.max(sumViews, headerViews);

  return {
    channelUrl,
    handle,
    name,
    avatarUrl,
    description,
    followers,
    totalViews,
    videoCount: videos.length,
    videos,
  };
}

export function parseRumbleVideoPage(
  html: string,
  options?: { url?: string; now?: Date },
): ParsedVideoPage {
  const now = options?.now ?? new Date();
  const $ = cheerio.load(html);
  const title =
    clean($("h1.heading-1, h1").first().text()) ||
    clean($("meta[property='og:title']").attr("content")) ||
    clean($("title").first().text());

  const description =
    clean($(".media-description p, .media-description").first().text()) ||
    clean($("meta[name='description'], meta[property='og:description']").first().attr("content"));

  const channelLink = $("a.media-by--a, a[href*='/c/'], a[href*='/user/']").first();
  const channelName =
    clean($(".media-heading-name").first().text()) ||
    clean(channelLink.text()) ||
    null;
  const rawHref = channelLink.attr("href");
  const normalizedChannel = rawHref ? normalizeRumbleChannelUrl(rawHref) : null;

  const audience = parseChannelAudience(html);
  const viewsEl = $(".media-views, .video-item--views, [class*='views']").first();
  const viewsMatch = clean(viewsEl.text()).match(/([\d.,]+\s*[KMB]?)/i) ?? html.match(/([\d.,]+\s*[KMB]?)\s+views/i);
  const views = parseCount(viewsMatch?.[1] ?? "0");

  const timeEl = $("time[datetime], time").first();
  const uploadedAt = parseTimestamp(timeEl.attr("datetime"), clean(timeEl.text()), now);

  const tagSet = new Set<string>();
  $(".media-description--tags a, a.tag, a[href*='/tag/']").each((_, node) => {
    const tag = clean($(node).text()).replace(/^#/, "").toLowerCase();
    if (tag.length >= 2) tagSet.add(tag);
  });
  const metaKeywords = $("meta[name='keywords']").attr("content") ?? "";
  for (const part of metaKeywords.split(",")) {
    const tag = clean(part).replace(/^#/, "").toLowerCase();
    if (tag.length >= 2) tagSet.add(tag);
  }
  const hashtags = (description.match(/#[A-Za-z0-9_]{2,30}/g) ?? []).map((item) => item.slice(1).toLowerCase());
  for (const tag of hashtags) tagSet.add(tag);

  return {
    url: options?.url ?? "https://rumble.com",
    title,
    description,
    channelName,
    channelUrl: normalizedChannel?.channelUrl ?? null,
    subscribers: audience.subscribers,
    views,
    uploadedAt,
    tags: [...tagSet],
  };
}

export function parseRumbleStudioMetrics(html: string): {
  revenue: number | null;
  ctr: number | null;
  watchHours: number | null;
  rpm: number | null;
} {
  const revenueMatch = html.match(/(?:estimated\s+earnings|revenue|earnings)[^$\d]{0,30}\$\s*([\d,]+(?:\.\d{1,2})?)/i);
  const ctrMatch = html.match(/(?:click[- ]through\s+rate|\bctr\b)[^\d]{0,25}(\d+(?:\.\d+)?)\s*%/i);
  const watchMatch = html.match(/(?:watch\s+time|watch\s+hours)[^\d]{0,25}([\d,]+(?:\.\d+)?)\s*(?:hours|hrs|h\b)/i);
  const rpmMatch = html.match(/\b(?:rpm|ecpm)\b[^$\d]{0,20}\$\s*(\d+(?:\.\d{1,2})?)/i);

  const num = (raw: string | undefined): number | null => {
    if (!raw) return null;
    const val = Number(raw.replace(/,/g, ""));
    return Number.isFinite(val) ? val : null;
  };

  return {
    revenue: num(revenueMatch?.[1]),
    ctr: num(ctrMatch?.[1]),
    watchHours: num(watchMatch?.[1]),
    rpm: num(rpmMatch?.[1]),
  };
}
