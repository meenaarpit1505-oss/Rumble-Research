import type { Browser, BrowserContext, Page, Route } from "playwright";
import { chromium } from "playwright-extra";
import StealthPlugin from "puppeteer-extra-plugin-stealth";
const MEM = new Map<string, { channelUrl: string; channelName: string | null; subscribers: number | null; fetchedAt: Date }>();
const prisma = { channelCache: {
  findUnique: async ({ where }: any) => MEM.get(where.channelUrl) ?? null,
  upsert: async ({ create }: any) => { MEM.set(create.channelUrl, create); },
} };
import { getConfig } from "@/lib/env";
import { sleep } from "@/lib/utils";
import { existsSync } from "fs";
import { ScraperBlockError, detectBlock } from "@/lib/scrapers/block";
import { profileDir, proxyList, storageStatePath } from "@/lib/scrapers/session-fetch";
import {
  applySubscribers,
  parseChannelAudience,
  parseRumbleSearchHtml,
  type ScrapedVideo,
} from "@/lib/scrapers/rumble-parse";

const USER_AGENTS = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
];

const CHANNEL_TTL_MS = 24 * 60 * 60 * 1000;

let stealthHooked = false;

function browserType() {
  if (!stealthHooked) {
    chromium.use(StealthPlugin());
    stealthHooked = true;
  }
  return chromium;
}

export type RumbleLogger = (level: "info" | "warn" | "error", message: string) => Promise<void> | void;

export type RumbleScan = {
  videos: Map<string, ScrapedVideo[]>;
  blocked: string | null;
};

function parseProxy(raw: string): { server: string; username?: string; password?: string } | undefined {
  if (!raw) return undefined;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("SCRAPER_PROXY is not a valid URL.");
  }
  if (!url.protocol || !url.host) throw new Error("SCRAPER_PROXY must include a protocol and host.");
  return {
    server: `${url.protocol}//${url.host}`,
    username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
  };
}

function delayMs(): number {
  const config = getConfig();
  const min = Math.min(config.rumbleMinDelayMs, config.rumbleMaxDelayMs);
  const max = Math.max(config.rumbleMinDelayMs, config.rumbleMaxDelayMs);
  return Math.round(min + Math.random() * (max - min));
}

async function politeWait(state: { requests: number }) {
  if (state.requests > 0) await sleep(delayMs());
  state.requests += 1;
}

async function openPage(
  browser: Browser,
  userAgent: string,
  proxy?: ReturnType<typeof parseProxy>,
): Promise<{ context: BrowserContext; page: Page }> {
  const session = storageStatePath();
  const context = await browser.newContext({
    userAgent,
    locale: "en-US",
    timezoneId: "America/New_York",
    viewport: { width: 1366, height: 900 },
    proxy,
    storageState: session && existsSync(session) ? session : undefined,
  });
  await context.route("**/*", (route: Route) => {
    const type = route.request().resourceType();
    if (type === "image" || type === "media" || type === "font") {
      return route.abort();
    }
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultNavigationTimeout(45_000);
  return { context, page };
}

export type ReadPageOptions = {
  waitSelector?: string;
  waitTimeoutMs?: number;
};

async function readPage(page: Page, url: string, options?: ReadPageOptions): Promise<{ html: string; status: number }> {
  const config = getConfig();
  let last = "navigation failed";
  for (let attempt = 1; attempt <= config.rumbleMaxRetries; attempt += 1) {
    try {
      const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
      await page.waitForTimeout(800);
      if (options?.waitSelector) {
        try {
          await page.waitForSelector(options.waitSelector, { timeout: options.waitTimeoutMs ?? 8_000 });
          await page.waitForTimeout(300);
        } catch {
          // Continue and let block detection or the parser handle an empty page.
        }
      }
      const status = response?.status() ?? 0;
      const html = await page.content();
      const block = detectBlock(html, status);
      if (block) {
        if (attempt === 1) {
          await sleep(8_000 + Math.round(Math.random() * 5_000));
          continue;
        }
        throw new ScraperBlockError(`${block} Stopped after one retry so the scan does not keep requesting.`);
      }
      return { html, status };
    } catch (error) {
      if (error instanceof ScraperBlockError) throw error;
      last = error instanceof Error ? error.message : "navigation failed";
      if (attempt < config.rumbleMaxRetries) {
        const backoff = Math.min(20_000, 1_000 * 2 ** (attempt - 1)) + Math.round(Math.random() * 400);
        await sleep(backoff);
      }
    }
  }
  throw new Error(last);
}

async function subscribersFor(
  page: Page,
  channelUrl: string,
  state: { requests: number },
  log: RumbleLogger,
): Promise<{ subscribers: number | null; name: string | null }> {
  const cached = await prisma.channelCache.findUnique({ where: { channelUrl } });
  if (cached && Date.now() - cached.fetchedAt.getTime() < CHANNEL_TTL_MS) {
    return { subscribers: cached.subscribers, name: cached.channelName };
  }
  await politeWait(state);
  await log("info", `Fetching channel audience for ${channelUrl}`);
  const { html } = await readPage(page, channelUrl);
  const parsed = parseChannelAudience(html);
  if (parsed.subscribers === null && !parsed.name) {
    await log("warn", `No audience count found for ${channelUrl}.`);
    return { subscribers: null, name: parsed.name };
  }
  await prisma.channelCache.upsert({
    where: { channelUrl },
    create: {
      channelUrl,
      channelName: parsed.name,
      subscribers: parsed.subscribers,
      fetchedAt: new Date(),
    },
    update: {
      channelName: parsed.name,
      subscribers: parsed.subscribers,
      fetchedAt: new Date(),
    },
  });
  return { subscribers: parsed.subscribers, name: parsed.name };
}

async function searchKeyword(
  browser: Browser,
  keyword: string,
  index: number,
  state: { requests: number },
  log: RumbleLogger,
  proxy?: ReturnType<typeof parseProxy>,
): Promise<ScrapedVideo[]> {
  const config = getConfig();
  const userAgent = USER_AGENTS[index % USER_AGENTS.length];
  const { context, page } = await openPage(browser, userAgent, proxy);
  try {
    const url = `https://rumble.com/search/video?q=${encodeURIComponent(keyword)}`;
    await politeWait(state);
    await log("info", `Searching Rumble for "${keyword}".`);
    const { html } = await readPage(page, url);
    let videos = parseRumbleSearchHtml(html, { limit: config.rumbleResults });
    if (videos.length === 0 && !/search results/i.test(html) && !/video-item/i.test(html)) {
      throw new Error(`Search page for "${keyword}" did not contain a recognizable results list.`);
    }
    const channels = new Map<string, { subscribers: number | null; name: string | null }>();
    for (const video of videos) {
      if (!video.channelUrl || channels.has(video.channelUrl)) continue;
      try {
        channels.set(video.channelUrl, await subscribersFor(page, video.channelUrl, state, log));
      } catch (error) {
        if (error instanceof ScraperBlockError) throw error;
        const message = error instanceof Error ? error.message : "channel request failed";
        await log("warn", `Channel lookup failed for ${video.channelUrl} (${message}).`);
        channels.set(video.channelUrl, { subscribers: null, name: null });
      }
    }
    videos = videos.map((video) => {
      if (!video.channelUrl) return video;
      const audience = channels.get(video.channelUrl);
      if (!audience) return video;
      return applySubscribers(video, audience.subscribers, audience.name);
    });
    await log("info", `"${keyword}": ${videos.length} videos, ${videos.filter((video) => video.isLast24h).length} uploaded in 24h.`);
    return videos;
  } finally {
    await context.close().catch(() => undefined);
  }
}

export async function scanRumbleKeywords(keywords: string[], log: RumbleLogger = () => undefined): Promise<RumbleScan> {
  if (keywords.length === 0) return { videos: new Map(), blocked: null };
  const config = getConfig();
  const proxies = proxyList();
  const browser = await browserType().launch({
    headless: config.rumbleHeadless,
    channel: config.rumbleBrowserChannel || undefined,
    args: ["--disable-dev-shm-usage", "--no-sandbox", "--disable-gpu"],
  });
  const videos = new Map<string, ScrapedVideo[]>();
  const state = { requests: 0 };
  let blocked: string | null = null;
  let cursor = 0;
  if (profileDir()) await log("info", `Reusing the browser profile at ${profileDir()}.`);
  if (storageStatePath()) await log("info", "Reusing the saved Rumble session.");

  const worker = async () => {
    while (!blocked) {
      const current = cursor;
      cursor += 1;
      if (current >= keywords.length) return;
      const keyword = keywords[current];
      const tries = Math.max(1, proxies.length);
      let found: ScrapedVideo[] | null = null;
      for (let attempt = 0; attempt < tries; attempt += 1) {
        const proxy = proxies[attempt] ? parseProxy(proxies[attempt]) : undefined;
        try {
          found = await searchKeyword(browser, keyword, current + attempt, state, log, proxy);
          break;
        } catch (error) {
          if (error instanceof ScraperBlockError && attempt < tries - 1) {
            await log("warn", `Blocked on proxy ${attempt + 1}. Waiting, then trying the next proxy.`);
            await sleep(6_000 * (attempt + 1));
            continue;
          }
          if (error instanceof ScraperBlockError) {
            blocked = error.message;
            await log("error", blocked);
            return;
          }
          const message = error instanceof Error ? error.message : "search failed";
          await log("warn", `Rumble search failed for "${keyword}" after retries: ${message}`);
          found = [];
          break;
        }
      }
      if (found) videos.set(keyword, found);
    }
  };

  try {
    const workers = Array.from({ length: Math.min(config.rumbleConcurrency, keywords.length) }, () => worker());
    await Promise.all(workers);
  } finally {
    await browser.close().catch(() => undefined);
  }
  return { videos, blocked };
}

export async function launchScraperBrowser(): Promise<Browser> {
  const config = getConfig();
  const folder = profileDir();
  if (folder) {
    const { mkdir } = await import("fs/promises");
    await mkdir(folder, { recursive: true });
    const context = await browserType().launchPersistentContext(folder, {
      headless: config.rumbleHeadless,
      channel: config.rumbleBrowserChannel || undefined,
      viewport: { width: 1366, height: 900 },
      args: ["--disable-dev-shm-usage", "--no-sandbox", "--disable-gpu"],
    });
    return context.browser() ?? (await browserType().launch({ headless: config.rumbleHeadless, args: ["--no-sandbox"] }));
  }
  return browserType().launch({
    headless: config.rumbleHeadless,
    channel: config.rumbleBrowserChannel || undefined,
    args: ["--disable-dev-shm-usage", "--no-sandbox", "--disable-gpu"],
  });
}

export async function openScraperPage(browser: Browser, index = 0) {
  return openPage(browser, USER_AGENTS[index % USER_AGENTS.length]);
}

export async function readScraperHtml(
  page: Page,
  url: string,
  state: { requests: number },
  options?: ReadPageOptions,
) {
  await politeWait(state);
  return readPage(page, url, options);
}

export async function lookupAudience(
  page: Page,
  channelUrl: string,
  state: { requests: number },
  log: RumbleLogger = () => undefined,
) {
  return subscribersFor(page, channelUrl, state, log);
}
