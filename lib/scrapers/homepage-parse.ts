import * as cheerio from "cheerio";
import type { AnyNode } from "domhandler";
import { safeHttpUrl } from "@/lib/utils";

export type HomepageCard = {
  title: string;
  url: string;
  thumbnailUrl: string | null;
  durationText: string | null;
  channelName: string | null;
  channelUrl: string | null;
  subscribers: number | null;
};

function clean(value: string): string {
  return value.replace(/\s+/g, " ").replace(/\bVerified\b/g, "").trim();
}

function absolute(href: string | undefined): string | null {
  if (!href) return null;
  let value = href.trim();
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

function readSubscribers(text: string): number | null {
  const match = text.match(/([\d][\d.,]*\s*[KMB]?)\s+(followers|subscribers)/i);
  if (!match) return null;
  const raw = match[1].replace(/,/g, "").trim();
  const number = Number(raw.replace(/[KMB]/i, ""));
  if (!Number.isFinite(number)) return null;
  const unit = raw.slice(-1).toUpperCase();
  const multiplier = unit === "B" ? 1_000_000_000 : unit === "M" ? 1_000_000 : unit === "K" ? 1_000 : 1;
  return Math.round(number * (unit === "B" || unit === "M" || unit === "K" ? multiplier : 1));
}

export function isSmallChannel(subscribers: number | null, ceiling: number): boolean {
  if (subscribers === null) return false;
  return subscribers < ceiling;
}

export function parseHomepageHtml(html: string, limit = 24): HomepageCard[] {
  const $ = cheerio.load(html);
  let nodes = $("li.video-listing-entry").toArray();
  if (nodes.length === 0) nodes = $("article.video-item").toArray();
  const cards: HomepageCard[] = [];
  const seen = new Set<string>();
  for (const node of nodes) {
    if (cards.length >= limit) break;
    const card = readCard($, $(node));
    if (!card || seen.has(card.url)) continue;
    seen.add(card.url);
    cards.push(card);
  }
  return cards;
}

function readCard($: cheerio.CheerioAPI, root: cheerio.Cheerio<AnyNode>): HomepageCard | null {
  try {
    const title = clean(root.find("h3.video-item--title, .video-item--title, h3").first().text());
    const href = root.find("a.video-item--a, a[href*='/v']").first().attr("href");
    const url = absolute(href);
    if (!title || !url) return null;
    const thumb = absolute(root.find("img.video-item--img, img").first().attr("src") || root.find("img").first().attr("data-src"));
    const durationEl = root.find(".video-item--duration").first();
    const durationText = clean(durationEl.attr("data-value") || durationEl.text() || "") || null;
    const channelLink = root.find("a.video-item--by-a, a[href*='/c/'], a[href*='/user/']").first();
    const channelName = clean(root.find(".ellipsis-1").first().text() || channelLink.text()) || null;
    const channelUrl = absolute(channelLink.attr("href"));
    const subscribers = readSubscribers(root.text());
    return { title, url, thumbnailUrl: thumb, durationText, channelName, channelUrl, subscribers };
  } catch {
    return null;
  }
}
