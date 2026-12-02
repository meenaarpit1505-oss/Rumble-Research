import { existsSync } from "fs";
import { mkdir } from "fs/promises";
import path from "path";
import { getConfig } from "@/lib/env";
import { prisma } from "@/lib/db";

export type UploadRequest = {
  filePath: string;
  title: string;
  description: string;
  tags: string[];
  category: string;
  thumbnailPath?: string | null;
  visibility: "public" | "unlisted";
  when?: Date | null;
};

export type UploadResult = {
  ok: boolean;
  needsLogin: boolean;
  queued: boolean;
  rumbleUrl: string | null;
  notice: string;
  shots: string[];
};

export function sessionFile(): string {
  return path.resolve(process.cwd(), getConfig().rumbleStorageState || "./secrets/rumble-storage.json");
}

export function sessionStatus(): { ok: boolean; notice: string; path: string } {
  const file = sessionFile();
  if (!existsSync(file)) {
    return {
      ok: false,
      path: file,
      notice: "Log in to Rumble. The saved session is missing. This desk never asks for your password.",
    };
  }
  return { ok: true, path: file, notice: "A saved Rumble session is on disk." };
}

async function shot(
  page: { screenshot: (options: { path: string }) => Promise<unknown> },
  dir: string,
  name: string,
  shots: string[],
) {
  const file = path.join(dir, `${name}.png`);
  await page.screenshot({ path: file }).catch(() => undefined);
  shots.push(file);
}

async function waitThroughMoment(page: {
  title: () => Promise<string>;
  content: () => Promise<string>;
  waitForTimeout: (ms: number) => Promise<void>;
  reload: (options: { waitUntil: "domcontentloaded" }) => Promise<unknown>;
}): Promise<"clear" | "challenge"> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const title = await page.title();
    const html = await page.content();
    const moment = /just a moment/i.test(title) || /just a moment/i.test(html);
    const captcha = /cf-turnstile|hcaptcha|recaptcha|verify you are human/i.test(html);
    if (captcha && !moment) return "challenge";
    if (!moment) return "clear";
    await page.waitForTimeout(5_000 * (attempt + 1));
    await page.reload({ waitUntil: "domcontentloaded" }).catch(() => undefined);
  }
  return "challenge";
}

export async function uploadToRumble(input: UploadRequest): Promise<UploadResult> {
  const session = sessionStatus();
  if (!session.ok) return { ok: false, needsLogin: true, queued: false, rumbleUrl: null, notice: session.notice, shots: [] };
  if (!existsSync(input.filePath)) {
    return { ok: false, needsLogin: false, queued: false, rumbleUrl: null, notice: "The video file is missing.", shots: [] };
  }
  const dir = path.join(process.cwd(), "storage", "upload-debug", String(Date.now()));
  await mkdir(dir, { recursive: true });
  const shots: string[] = [];
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ storageState: session.path });
    const page = await context.newPage();
    await page.goto("https://rumble.com/upload.php", { waitUntil: "domcontentloaded", timeout: 45_000 });
    await shot(page, dir, "01-open", shots);
    const gate = await waitThroughMoment(page);
    await shot(page, dir, "02-after-check", shots);
    if (gate === "challenge") {
      return {
        ok: false,
        needsLogin: true,
        queued: true,
        rumbleUrl: null,
        notice: "Rumble is showing a check page. This desk waited and retried. It does not bypass captchas. Log in again in a headed window.",
        shots,
      };
    }
    const fileInput = page.locator("input[type=file]").first();
    await fileInput.setInputFiles(input.filePath);
    await shot(page, dir, "03-file", shots);
    const titleBox = page.locator("input[name=title], input[placeholder*=Title], input[aria-label*=Title]").first();
    if (await titleBox.count()) await titleBox.fill(input.title.slice(0, 100));
    const description = page.locator("textarea").first();
    if (await description.count()) await description.fill(input.description.slice(0, 5000));
    const tags = page.locator("input[name=tags], input[placeholder*=tag]").first();
    if (await tags.count()) await tags.fill(input.tags.slice(0, 8).join(", "));
    await shot(page, dir, "04-meta", shots);
    if (input.thumbnailPath && existsSync(input.thumbnailPath)) {
      const thumb = page.locator("input[type=file]").nth(1);
      if (await thumb.count()) await thumb.setInputFiles(input.thumbnailPath);
    }
    let scheduledOnForm = false;
    if (input.when) {
      const schedule = page.locator("input[type=datetime-local], input[name*=schedule], input[placeholder*=Schedule]").first();
      if (await schedule.count()) {
        const local = input.when.toISOString().slice(0, 16);
        await schedule.fill(local).catch(() => undefined);
        scheduledOnForm = true;
      }
    }
    await shot(page, dir, "05-schedule", shots);
    const submit = page.getByRole("button", { name: /upload|publish|save/i }).first();
    if (await submit.count()) await submit.click().catch(() => undefined);
    await page.waitForTimeout(2500);
    await shot(page, dir, "06-submit", shots);
    const href = await page.locator("a[href*='rumble.com/v']").first().getAttribute("href").catch(() => null);
    if (!scheduledOnForm && input.when && input.when.getTime() > Date.now() + 60_000) {
      return {
        ok: true,
        needsLogin: false,
        queued: true,
        rumbleUrl: href,
        notice: "Rumble's form had no schedule field. The worker will upload at the chosen time.",
        shots,
      };
    }
    return {
      ok: true,
      needsLogin: false,
      queued: false,
      rumbleUrl: href,
      notice: href ? "Upload finished." : "Upload was submitted. A public video URL was not visible yet.",
      shots,
    };
  } catch (error) {
    return {
      ok: false,
      needsLogin: false,
      queued: false,
      rumbleUrl: null,
      notice: error instanceof Error ? error.message : "Upload failed.",
      shots,
    };
  } finally {
    await browser.close().catch(() => undefined);
  }
}

export async function rememberUploadedVideo(url: string, title: string): Promise<string> {
  try {
    await prisma.videoViewSnapshot.create({
      data: {
        videoUrl: url,
        source: "heartland-upload",
        channelName: "Heartland Report",
        views: 0,
        publishedAt: new Date(),
        publishTimePrecise: true,
      },
    });
    return `Tracking started for ${title}. A view snapshot was saved.`;
  } catch (error) {
    return `The video URL was kept locally. Snapshot write failed (${error instanceof Error ? error.message.slice(0, 120) : "database"}).`;
  }
}
