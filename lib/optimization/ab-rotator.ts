import { existsSync } from "fs";
import { chromium } from "playwright";
import { prisma } from "@/lib/db";
import { getConfig } from "@/lib/env";
import { postDiscordPayload } from "@/lib/alerts/discord";
import { parseCount } from "@/lib/parse";
import { detectBlock } from "@/lib/scrapers/block";
import { registerTrackedVideo } from "@/lib/optimization/register";

export { registerTrackedVideo };

export type SwapPayload = {
  videoUrl: string;
  fromTitle: string | null;
  variantB: { title: string; thumbnail: string | null };
  views: number;
  threshold: number;
  windowHours: number;
};

export async function checkTrackedVideos(): Promise<{ checked: number; blocked: string | null; alerts: number }> {
  const watching = await prisma.trackedVideo.findMany({ where: { status: "watching" }, orderBy: { publishedAt: "asc" } });
  let checked = 0;
  let alerts = 0;
  let blocked: string | null = null;
  for (const video of watching) {
    if (blocked) break;
    const ageHours = (Date.now() - video.publishedAt.getTime()) / 3_600_000;
    if (ageHours > video.windowHours + 6) {
      await prisma.trackedVideo.update({ where: { id: video.id }, data: { status: "expired" } });
      continue;
    }
    const reading = await readViews(video.url);
    if (reading.blocked) {
      blocked = reading.blocked;
      await prisma.abCheck.create({ data: { trackedId: video.id, views: video.views, note: reading.blocked } });
      break;
    }
    checked += 1;
    await prisma.trackedVideo.update({
      where: { id: video.id },
      data: { views: reading.views, lastCheckedAt: new Date() },
    });
    await prisma.abCheck.create({ data: { trackedId: video.id, views: reading.views, note: "playwright" } });
    const missed = ageHours >= video.windowHours && reading.views < video.viewThreshold;
    if (!missed) {
      if (ageHours >= video.windowHours) {
        await prisma.trackedVideo.update({ where: { id: video.id }, data: { status: "passed" } });
      }
      continue;
    }
    const payload: SwapPayload = {
      videoUrl: video.url,
      fromTitle: video.title,
      variantB: { title: video.variantBTitle || `${video.title ?? "Video"} (Variant B)`, thumbnail: video.variantBThumb },
      views: reading.views,
      threshold: video.viewThreshold,
      windowHours: video.windowHours,
    };
    await prisma.trackedVideo.update({
      where: { id: video.id },
      data: { status: "missed", swapPayload: JSON.stringify(payload) },
    });
    const sent = await alertSwap(payload);
    if (sent) {
      alerts += 1;
      await prisma.trackedVideo.update({ where: { id: video.id }, data: { alertSent: true } });
    }
    if (getConfig().enableStudioSwap) {
      const swap = await swapInStudio(video.url, payload.variantB.title);
      await prisma.abCheck.create({ data: { trackedId: video.id, views: reading.views, note: swap.message } });
    }
  }
  return { checked, blocked, alerts };
}

async function readViews(url: string): Promise<{ views: number; blocked: string | null }> {
  const config = getConfig();
  const browser = await chromium.launch({
    headless: config.rumbleHeadless,
    args: ["--disable-dev-shm-usage", "--no-sandbox"],
  });
  try {
    const page = await browser.newPage();
    const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 40_000 });
    const html = await page.content();
    const block = detectBlock(html, response?.status());
    if (block) return { views: 0, blocked: block };
    const match = html.match(/([\d][\d.,]*\s*[KMB]?)\s+views/i);
    return { views: parseCount(match?.[1] ?? "0"), blocked: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : "view check failed";
    return { views: 0, blocked: message };
  } finally {
    await browser.close().catch(() => undefined);
  }
}

async function alertSwap(payload: SwapPayload): Promise<boolean> {
  const webhook = getConfig().discordWebhook;
  if (!webhook) return false;
  try {
    await postDiscordPayload(webhook, {
      embeds: [
        {
          title: "Variant B is ready",
          description: `${payload.videoUrl} has ${payload.views} views after ${payload.windowHours} hours. Threshold was ${payload.threshold}.`,
          color: 0xf5c451,
          fields: [
            { name: "Swap title", value: payload.variantB.title },
            { name: "Thumbnail", value: payload.variantB.thumbnail || "No thumbnail file stored." },
            { name: "One-click payload", value: `\`\`\`json\n${JSON.stringify(payload).slice(0, 900)}\n\`\`\`` },
          ],
        },
      ],
    });
    return true;
  } catch {
    return false;
  }
}

export async function swapInStudio(videoUrl: string, nextTitle: string): Promise<{ ok: boolean; message: string }> {
  const config = getConfig();
  if (!config.enableStudioSwap) return { ok: false, message: "Studio swap is off. Set ENABLE_STUDIO_SWAP=true after saving a session." };
  if (!existsSync(config.rumbleStorageState)) {
    return { ok: false, message: "No storage state file. Run npm run rumble:login once. Passwords are never stored." };
  }
  const browser = await chromium.launch({ headless: config.rumbleHeadless, args: ["--disable-dev-shm-usage", "--no-sandbox"] });
  try {
    const context = await browser.newContext({ storageState: config.rumbleStorageState });
    const page = await context.newPage();
    await page.goto(videoUrl, { waitUntil: "domcontentloaded", timeout: 40_000 });
    const edit = page.locator("a[href*='edit'], button:has-text('Edit')").first();
    if ((await edit.count()) === 0) return { ok: false, message: "The saved session did not show an edit control." };
    await edit.click();
    const title = page.locator("input[name='title'], textarea[name='title'], input[placeholder*='Title']").first();
    if ((await title.count()) === 0) return { ok: false, message: "Title field was not found. No change was saved." };
    await title.fill(nextTitle);
    const save = page.locator("button:has-text('Save'), button[type='submit']").first();
    if ((await save.count()) === 0) return { ok: false, message: "Save control was not found. The title was not submitted." };
    await save.click();
    return { ok: true, message: "Studio swap submitted with the saved session." };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Studio swap failed.";
    return { ok: false, message };
  } finally {
    await browser.close().catch(() => undefined);
  }
}
