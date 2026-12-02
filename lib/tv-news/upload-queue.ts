import { existsSync } from "fs";
import { mkdir, readFile, writeFile } from "fs/promises";
import path from "path";
import { rememberUploadedVideo, uploadToRumble, type UploadRequest } from "@/lib/tv-news/rumble-upload";
import { writeV2 } from "@/lib/tv-news/v2-store";

export type QueuedUpload = UploadRequest & {
  id: string;
  showId: string;
  status: "queued" | "done" | "failed";
  notice?: string;
  rumbleUrl?: string | null;
};

function queueFile(): string {
  return path.join(process.cwd(), "storage", "upload-queue.json");
}

async function readQueue(): Promise<QueuedUpload[]> {
  if (!existsSync(queueFile())) return [];
  try {
    const parsed = JSON.parse(await readFile(queueFile(), "utf8")) as QueuedUpload[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeQueue(items: QueuedUpload[]): Promise<void> {
  await mkdir(path.dirname(queueFile()), { recursive: true });
  await writeFile(queueFile(), JSON.stringify(items, null, 2), "utf8");
}

export async function enqueueUpload(item: QueuedUpload): Promise<void> {
  const items = await readQueue();
  items.push(item);
  await writeQueue(items);
}

export async function runDueUploads(now = new Date()): Promise<number> {
  const items = await readQueue();
  let ran = 0;
  for (const item of items) {
    if (item.status !== "queued") continue;
    const when = item.when ? new Date(item.when) : now;
    if (when.getTime() > now.getTime() + 5_000) continue;
    const result = await uploadToRumble({ ...item, when: null });
    item.status = result.ok ? "done" : "failed";
    item.notice = result.notice;
    item.rumbleUrl = result.rumbleUrl;
    if (result.rumbleUrl) {
      const tracked = await rememberUploadedVideo(result.rumbleUrl, item.title);
      await writeV2(item.showId, { schedule: { status: item.status, rumbleUrl: result.rumbleUrl, when: when.toISOString() } });
      item.notice = `${result.notice} ${tracked}`;
    }
    ran += 1;
  }
  await writeQueue(items);
  return ran;
}
