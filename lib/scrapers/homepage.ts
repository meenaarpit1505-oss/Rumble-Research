import { prisma } from "@/lib/db";
import { getConfig } from "@/lib/env";
import { analyzeThumbnail } from "@/lib/ai/vision";
import { ScraperBlockError } from "@/lib/scrapers/block";
import { isSmallChannel, parseHomepageHtml, type HomepageCard } from "@/lib/scrapers/homepage-parse";
import { launchScraperBrowser, lookupAudience, openScraperPage, readScraperHtml, type RumbleLogger } from "@/lib/scrapers/rumble";

export const HOMEPAGE_TARGETS = [
  { source: "homepage", url: "https://rumble.com/" },
  { source: "trending", url: "https://rumble.com/videos?sort=views" },
  { source: "editors-picks", url: "https://rumble.com/videos?featured=1" },
];

export async function scanHomepage(log: RumbleLogger = () => undefined): Promise<{ stored: number; blocked: string | null }> {
  const config = getConfig();
  const browser = await launchScraperBrowser();
  const state = { requests: 0 };
  let blocked: string | null = null;
  let stored = 0;
  try {
    const { context, page } = await openScraperPage(browser, 0);
    try {
      for (const target of HOMEPAGE_TARGETS) {
        if (blocked) break;
        try {
          const { html } = await readScraperHtml(page, target.url, state);
          const cards = parseHomepageHtml(html).slice(0, 12);
          await log("info", `${target.source}: ${cards.length} cards.`);
          for (const card of cards) {
            const enriched = await enrichAudience(page, card, state, log);
            if (!isSmallChannel(enriched.subscribers, config.smallChannelSubs)) continue;
            const pattern = await analyzeThumbnail({ title: enriched.title, thumbnailUrl: enriched.thumbnailUrl });
            await prisma.visualPatternRecord.create({
              data: {
                source: target.source,
                title: enriched.title,
                durationText: enriched.durationText,
                thumbnailUrl: enriched.thumbnailUrl,
                channelName: enriched.channelName,
                channelUrl: enriched.channelUrl,
                subscribers: enriched.subscribers,
                smallChannel: true,
                palette: pattern.palette,
                framing: pattern.framing,
                textStyle: pattern.textStyle,
                emotion: pattern.emotion,
                notes: pattern.notes,
              },
            });
            stored += 1;
          }
        } catch (error) {
          if (error instanceof ScraperBlockError) {
            blocked = error.message;
            await log("error", blocked);
            break;
          }
          const message = error instanceof Error ? error.message : "homepage request failed";
          await log("warn", `${target.source} failed: ${message}`);
        }
      }
    } finally {
      await context.close().catch(() => undefined);
    }
  } finally {
    await browser.close().catch(() => undefined);
  }
  await log("info", blocked ? `Homepage scan stopped. Stored ${stored} small-channel patterns.` : `Homepage scan stored ${stored} patterns.`);
  return { stored, blocked };
}

async function enrichAudience(
  page: Parameters<typeof lookupAudience>[0],
  card: HomepageCard,
  state: { requests: number },
  log: RumbleLogger,
): Promise<HomepageCard> {
  if (card.subscribers !== null || !card.channelUrl) return card;
  try {
    const audience = await lookupAudience(page, card.channelUrl, state, log);
    return { ...card, subscribers: audience.subscribers, channelName: card.channelName || audience.name };
  } catch (error) {
    if (error instanceof ScraperBlockError) throw error;
    return card;
  }
}

export async function latestPatternNotes(limit = 5): Promise<string> {
  const rows = await prisma.visualPatternRecord.findMany({
    where: { smallChannel: true },
    orderBy: { fetchedAt: "desc" },
    take: limit,
  });
  if (rows.length === 0) return "";
  const top = rows[0];
  return `Recent small-channel homepage pattern: ${top.framing} Palette ${top.palette}. Type ${top.textStyle}. Emotion ${top.emotion}.`;
}
