import * as cheerio from "cheerio";
import Parser from "rss-parser";
import type { SourceArticle } from "@/lib/media/script";
import { decodeBasicEntities } from "@/lib/utils";

const parser = new Parser({ timeout: 15_000 });

export async function fetchSourceArticles(keyword: string): Promise<SourceArticle[]> {
  const search = `https://news.google.com/rss/search?q=${encodeURIComponent(keyword)}&hl=en-US&gl=US&ceid=US:en`;
  try {
    const response = await fetch(search, {
      headers: { "User-Agent": "Mozilla/5.0", Accept: "application/rss+xml, application/xml, text/xml" },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) return fallbackArticles(keyword);
    const feed = await parser.parseString(await response.text());
    const items = (feed.items ?? []).slice(0, 3);
    const articles: SourceArticle[] = [];
    for (const item of items) {
      const title = decodeBasicEntities(item.title ?? keyword);
      const url = item.link ?? search;
      const snippet = decodeBasicEntities(item.contentSnippet ?? item.content ?? title);
      let text = snippet;
      if (item.link) {
        const pageText = await readArticle(item.link);
        if (pageText) text = pageText;
      }
      articles.push({ title, url, text: text.slice(0, 1200) });
    }
    return articles.length > 0 ? articles : fallbackArticles(keyword);
  } catch {
    return fallbackArticles(keyword);
  }
}

async function readArticle(url: string): Promise<string | null> {
  try {
    const response = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(12_000),
      redirect: "follow",
    });
    if (!response.ok) return null;
    const html = await response.text();
    const $ = cheerio.load(html);
    $("script, style, nav, footer").remove();
    const text = $("article p, main p, p")
      .toArray()
      .map((node) => $(node).text().replace(/\s+/g, " ").trim())
      .filter((line) => line.length > 40)
      .slice(0, 6)
      .join(" ");
    return text || null;
  } catch {
    return null;
  }
}

function fallbackArticles(keyword: string): SourceArticle[] {
  return [
    {
      title: `${keyword} desk note`,
      url: `https://rumble.com/search/video?q=${encodeURIComponent(keyword)}`,
      text: `Reporting on ${keyword} is still thin. The useful commentary is what changed, who benefits, and what is still unconfirmed.`,
    },
  ];
}
