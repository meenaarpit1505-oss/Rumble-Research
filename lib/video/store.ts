import { randomUUID } from "crypto";
import { existsSync } from "fs";
import { mkdir, readFile, writeFile } from "fs/promises";
import path from "path";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { mediaHref } from "@/lib/media-urls";
import { videoAssetsDir } from "@/lib/storage";
import {
  DEMO_AVATAR,
  DEMO_BACKGROUNDS,
  DEMO_INSTRUCTION,
  DEMO_SCRIPT,
  ensureDemoAssetsOnDisk,
} from "@/lib/video/demo";
import { buildLocalStoryboard } from "@/lib/video/storyboard";
import { TimelineSchema, type Timeline } from "@/lib/video/timeline";

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  fallbackUsed?: boolean;
  note?: string;
};

export type VideoAssetType = "background" | "avatar" | "audio" | "render";
export type VideoJobStep = "storyboard" | "voice" | "avatar" | "render";
export type VideoJobStatus = "pending" | "running" | "done" | "failed";

export type VideoAssetDTO = {
  id: string;
  projectId: string;
  type: VideoAssetType;
  path: string;
  url: string;
  label: string;
  order: number;
  mimeType: string | null;
  sizeBytes: number | null;
  createdAt: string;
};

export type VideoJobDTO = {
  id: string;
  projectId: string;
  step: VideoJobStep;
  status: VideoJobStatus;
  progress: number;
  error: string | null;
  outputPath: string | null;
  outputUrl: string | null;
  fallbackUsed: boolean;
  note: string | null;
  createdAt: string;
  updatedAt: string;
};

export type VideoProjectDTO = {
  id: string;
  title: string;
  script: string;
  chatHistory: ChatMessage[];
  timeline: Timeline;
  status: string;
  createdAt: string;
  updatedAt: string;
  assets: VideoAssetDTO[];
  jobs: VideoJobDTO[];
};

type LocalStoreData = {
  projects: Array<{
    id: string;
    title: string;
    script: string;
    chatHistory: string;
    timeline: string;
    status: string;
    createdAt: string;
    updatedAt: string;
  }>;
  assets: Array<{
    id: string;
    projectId: string;
    type: string;
    path: string;
    label: string;
    order: number;
    mimeType: string | null;
    sizeBytes: number | null;
    createdAt: string;
  }>;
  jobs: Array<{
    id: string;
    projectId: string;
    step: string;
    status: string;
    progress: number;
    error: string | null;
    outputPath: string | null;
    meta: string | null;
    createdAt: string;
    updatedAt: string;
  }>;
};

function storeFilePath(): string {
  return path.join(videoAssetsDir(), "video-generator-store.json");
}

async function readLocalStore(): Promise<LocalStoreData> {
  const file = storeFilePath();
  if (!existsSync(file)) {
    return { projects: [], assets: [], jobs: [] };
  }
  try {
    const raw = await readFile(file, "utf8");
    const parsed = JSON.parse(raw) as Partial<LocalStoreData>;
    return {
      projects: Array.isArray(parsed.projects) ? parsed.projects : [],
      assets: Array.isArray(parsed.assets) ? parsed.assets : [],
      jobs: Array.isArray(parsed.jobs) ? parsed.jobs : [],
    };
  } catch {
    return { projects: [], assets: [], jobs: [] };
  }
}

async function writeLocalStore(data: LocalStoreData): Promise<void> {
  const file = storeFilePath();
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(data, null, 2), "utf8");
}

export function resolveAssetPublicUrl(storedPath: string | null | undefined): string {
  if (!storedPath) return "";
  if (storedPath.startsWith("/video-demo/") || storedPath.startsWith("/api/media/") || /^https?:\/\//i.test(storedPath)) {
    return storedPath;
  }
  return mediaHref(storedPath) || storedPath;
}

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function parseTimelineSafe(raw: string | null | undefined, scriptFallback = ""): Timeline {
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      const checked = TimelineSchema.safeParse(parsed);
      if (checked.success) return checked.data;
    } catch {
      // Fall through
    }
  }
  return buildLocalStoryboard({ script: scriptFallback }).timeline;
}

function formatAsset(row: {
  id: string;
  projectId: string;
  type: string;
  path: string;
  label: string;
  order: number;
  mimeType: string | null;
  sizeBytes: number | null;
  createdAt: Date | string;
}): VideoAssetDTO {
  return {
    id: row.id,
    projectId: row.projectId,
    type: (row.type as VideoAssetType) || "background",
    path: row.path,
    url: resolveAssetPublicUrl(row.path),
    label: row.label,
    order: row.order,
    mimeType: row.mimeType ?? null,
    sizeBytes: row.sizeBytes ?? null,
    createdAt: typeof row.createdAt === "string" ? row.createdAt : row.createdAt.toISOString(),
  };
}

function formatJob(row: {
  id: string;
  projectId: string;
  step: string;
  status: string;
  progress: number;
  error: string | null;
  outputPath: string | null;
  meta: string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
}): VideoJobDTO {
  const meta = parseJsonSafe<{ fallbackUsed?: boolean; note?: string }>(row.meta, {});
  return {
    id: row.id,
    projectId: row.projectId,
    step: (row.step as VideoJobStep) || "storyboard",
    status: (row.status as VideoJobStatus) || "pending",
    progress: row.progress,
    error: row.error ?? null,
    outputPath: row.outputPath ?? null,
    outputUrl: row.outputPath ? resolveAssetPublicUrl(row.outputPath) : null,
    fallbackUsed: Boolean(meta.fallbackUsed),
    note: meta.note ?? null,
    createdAt: typeof row.createdAt === "string" ? row.createdAt : row.createdAt.toISOString(),
    updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : row.updatedAt.toISOString(),
  };
}

function formatProject(
  row: {
    id: string;
    title: string;
    script: string;
    chatHistory: string;
    timeline: string;
    status: string;
    createdAt: Date | string;
    updatedAt: Date | string;
  },
  assets: Array<Parameters<typeof formatAsset>[0]>,
  jobs: Array<Parameters<typeof formatJob>[0]>,
): VideoProjectDTO {
  const formattedAssets = [...assets]
    .sort((a, b) => a.order - b.order)
    .map(formatAsset);

  // Deduplicate jobs by step so latest per step is returned in chronological step order
  const stepOrder: VideoJobStep[] = ["storyboard", "voice", "avatar", "render"];
  const latestByStep = new Map<VideoJobStep, VideoJobDTO>();
  const sortedJobs = [...jobs]
    .map(formatJob)
    .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  for (const job of sortedJobs) {
    latestByStep.set(job.step, job);
  }
  const orderedJobs = stepOrder
    .map((s) => latestByStep.get(s))
    .filter((j): j is VideoJobDTO => Boolean(j));

  return {
    id: row.id,
    title: row.title,
    script: row.script,
    chatHistory: parseJsonSafe<ChatMessage[]>(row.chatHistory, []),
    timeline: parseTimelineSafe(row.timeline, row.script),
    status: row.status,
    createdAt: typeof row.createdAt === "string" ? row.createdAt : row.createdAt.toISOString(),
    updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : row.updatedAt.toISOString(),
    assets: formattedAssets,
    jobs: orderedJobs,
  };
}

export async function listVideoProjects(): Promise<VideoProjectDTO[]> {
  try {
    const rows = await prisma.videoProject.findMany({
      orderBy: { updatedAt: "desc" },
      take: 25,
      include: {
        assets: { orderBy: { order: "asc" } },
        jobs: { orderBy: { updatedAt: "asc" } },
      },
    });
    return rows.map((row) => formatProject(row, row.assets, row.jobs));
  } catch {
    const store = await readLocalStore();
    return [...store.projects]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((proj) =>
        formatProject(
          proj,
          store.assets.filter((a) => a.projectId === proj.id),
          store.jobs.filter((j) => j.projectId === proj.id),
        ),
      );
  }
}

export async function getVideoProject(id: string): Promise<VideoProjectDTO | null> {
  try {
    const row = await prisma.videoProject.findUnique({
      where: { id },
      include: {
        assets: { orderBy: { order: "asc" } },
        jobs: { orderBy: { updatedAt: "asc" } },
      },
    });
    if (row) return formatProject(row, row.assets, row.jobs);
  } catch {
    // Fall back to local store
  }
  const store = await readLocalStore();
  const proj = store.projects.find((p) => p.id === id);
  if (!proj) return null;
  return formatProject(
    proj,
    store.assets.filter((a) => a.projectId === proj.id),
    store.jobs.filter((j) => j.projectId === proj.id),
  );
}

export async function createVideoProject(input: {
  title?: string;
  script?: string;
  chatHistory?: ChatMessage[];
  timeline?: Timeline;
  status?: string;
}): Promise<VideoProjectDTO> {
  const title = input.title?.trim() || "Untitled Explainer Video";
  const script = input.script ?? "";
  const timeline = input.timeline ?? buildLocalStoryboard({ script }).timeline;
  const chatHistory = input.chatHistory ?? [];
  const status = input.status ?? "draft";

  try {
    const row = await prisma.videoProject.create({
      data: {
        title,
        script,
        chatHistory: JSON.stringify(chatHistory),
        timeline: JSON.stringify(timeline),
        status,
      },
      include: { assets: true, jobs: true },
    });
    return formatProject(row, row.assets, row.jobs);
  } catch {
    const store = await readLocalStore();
    const now = new Date().toISOString();
    const proj = {
      id: `proj_${randomUUID().slice(0, 12)}`,
      title,
      script,
      chatHistory: JSON.stringify(chatHistory),
      timeline: JSON.stringify(timeline),
      status,
      createdAt: now,
      updatedAt: now,
    };
    store.projects.unshift(proj);
    await writeLocalStore(store);
    return formatProject(proj, [], []);
  }
}

export async function updateVideoProject(
  id: string,
  data: Partial<{
    title: string;
    script: string;
    chatHistory: ChatMessage[];
    timeline: Timeline;
    status: string;
  }>,
): Promise<VideoProjectDTO | null> {
  try {
    const row = await prisma.videoProject.update({
      where: { id },
      data: {
        ...(data.title !== undefined ? { title: data.title } : {}),
        ...(data.script !== undefined ? { script: data.script } : {}),
        ...(data.chatHistory !== undefined ? { chatHistory: JSON.stringify(data.chatHistory) } : {}),
        ...(data.timeline !== undefined ? { timeline: JSON.stringify(data.timeline) } : {}),
        ...(data.status !== undefined ? { status: data.status } : {}),
      },
      include: {
        assets: { orderBy: { order: "asc" } },
        jobs: { orderBy: { updatedAt: "asc" } },
      },
    });
    return formatProject(row, row.assets, row.jobs);
  } catch {
    const store = await readLocalStore();
    const idx = store.projects.findIndex((p) => p.id === id);
    if (idx < 0) return null;
    const prev = store.projects[idx];
    const updated = {
      ...prev,
      ...(data.title !== undefined ? { title: data.title } : {}),
      ...(data.script !== undefined ? { script: data.script } : {}),
      ...(data.chatHistory !== undefined ? { chatHistory: JSON.stringify(data.chatHistory) } : {}),
      ...(data.timeline !== undefined ? { timeline: JSON.stringify(data.timeline) } : {}),
      ...(data.status !== undefined ? { status: data.status } : {}),
      updatedAt: new Date().toISOString(),
    };
    store.projects[idx] = updated;
    await writeLocalStore(store);
    return formatProject(
      updated,
      store.assets.filter((a) => a.projectId === id),
      store.jobs.filter((j) => j.projectId === id),
    );
  }
}

export async function deleteVideoProject(id: string): Promise<boolean> {
  const safeId = z.string().min(1).max(128).parse(String(id));
  try {
    await prisma.videoProject.delete({ where: { id: safeId } });
  } catch {
    // Also clean local store
  }
  const store = await readLocalStore();
  store.projects = store.projects.filter((p) => p.id !== safeId);
  store.assets = store.assets.filter((a) => a.projectId !== safeId);
  store.jobs = store.jobs.filter((j) => j.projectId !== safeId);
  await writeLocalStore(store);
  return true;
}

export async function addVideoAsset(input: {
  projectId: string;
  type: VideoAssetType;
  path: string;
  label?: string;
  order?: number;
  mimeType?: string | null;
  sizeBytes?: number | null;
}): Promise<VideoAssetDTO> {
  const safeProjectId = z.string().min(1).max(128).parse(String(input.projectId));
  const safeType = z.enum(["background", "avatar", "audio", "render"]).parse(input.type);
  const label = input.label?.trim() || path.basename(input.path);
  try {
    if (safeType === "avatar" || safeType === "audio" || safeType === "render") {
      const existingAssets = await prisma.videoAsset.findMany({
        where: { projectId: safeProjectId, type: safeType },
        select: { id: true },
      });
      for (const item of existingAssets) {
        await prisma.videoAsset.delete({ where: { id: item.id } });
      }
    }
    const count =
      input.order !== undefined
        ? input.order
        : await prisma.videoAsset.count({
            where: { projectId: safeProjectId, type: safeType },
          });
    const created = await prisma.videoAsset.create({
      data: {
        projectId: safeProjectId,
        type: safeType,
        path: input.path,
        label,
        order: count,
        mimeType: input.mimeType ?? null,
        sizeBytes: input.sizeBytes ?? null,
      },
    });
    return formatAsset(created);
  } catch {
    const store = await readLocalStore();
    if (safeType === "avatar" || safeType === "audio" || safeType === "render") {
      store.assets = store.assets.filter(
        (a) => !(a.projectId === safeProjectId && a.type === safeType),
      );
    }
    const existingCount = store.assets.filter(
      (a) => a.projectId === safeProjectId && a.type === safeType,
    ).length;
    const item = {
      id: `asset_${randomUUID().slice(0, 12)}`,
      projectId: safeProjectId,
      type: safeType,
      path: input.path,
      label,
      order: input.order ?? existingCount,
      mimeType: input.mimeType ?? null,
      sizeBytes: input.sizeBytes ?? null,
      createdAt: new Date().toISOString(),
    };
    store.assets.push(item);
    await writeLocalStore(store);
    return formatAsset(item);
  }
}

export async function updateVideoAssetsOrder(
  projectId: string,
  orderedIds: string[],
  labels?: Record<string, string>,
): Promise<VideoAssetDTO[]> {
  const safeProjectId = z.string().min(1).max(128).parse(String(projectId));
  const safeIds = z.array(z.string().min(1).max(128)).parse(orderedIds);
  try {
    for (let i = 0; i < safeIds.length; i += 1) {
      const assetId = safeIds[i];
      await prisma.videoAsset.update({
        where: { id: assetId },
        data: {
          order: i,
          ...(labels && labels[assetId] !== undefined ? { label: String(labels[assetId]) } : {}),
        },
      });
    }
    const rows = await prisma.videoAsset.findMany({
      where: { projectId: safeProjectId },
      orderBy: { order: "asc" },
    });
    return rows.map(formatAsset);
  } catch {
    const store = await readLocalStore();
    for (let i = 0; i < safeIds.length; i += 1) {
      const assetId = safeIds[i];
      const found = store.assets.find((a) => a.id === assetId && a.projectId === safeProjectId);
      if (found) {
        found.order = i;
        if (labels && labels[assetId] !== undefined) {
          found.label = String(labels[assetId]);
        }
      }
    }
    await writeLocalStore(store);
    return store.assets
      .filter((a) => a.projectId === safeProjectId)
      .sort((a, b) => a.order - b.order)
      .map(formatAsset);
  }
}

export async function deleteVideoAsset(projectId: string, assetId: string): Promise<void> {
  const safeProjectId = z.string().min(1).max(128).parse(String(projectId));
  const safeAssetId = z.string().min(1).max(128).parse(String(assetId));
  try {
    await prisma.videoAsset.delete({ where: { id: safeAssetId } });
  } catch {
    // Fall through
  }
  const store = await readLocalStore();
  store.assets = store.assets.filter((a) => !(a.id === safeAssetId && a.projectId === safeProjectId));
  await writeLocalStore(store);
}

export async function upsertVideoJob(input: {
  projectId: string;
  step: VideoJobStep;
  status: VideoJobStatus;
  progress?: number;
  error?: string | null;
  outputPath?: string | null;
  fallbackUsed?: boolean;
  note?: string | null;
}): Promise<VideoJobDTO> {
  const metaJson = JSON.stringify({
    fallbackUsed: Boolean(input.fallbackUsed),
    note: input.note ?? null,
  });
  const progress =
    input.progress !== undefined
      ? input.progress
      : input.status === "done"
        ? 100
        : input.status === "running"
          ? 25
          : 0;

  try {
    const existing = await prisma.videoJob.findFirst({
      where: { projectId: input.projectId, step: input.step },
      orderBy: { createdAt: "desc" },
    });
    if (existing) {
      const updated = await prisma.videoJob.update({
        where: { id: existing.id },
        data: {
          status: input.status,
          progress,
          error: input.error ?? null,
          outputPath: input.outputPath !== undefined ? input.outputPath : existing.outputPath,
          meta: metaJson,
        },
      });
      return formatJob(updated);
    }
    const created = await prisma.videoJob.create({
      data: {
        projectId: input.projectId,
        step: input.step,
        status: input.status,
        progress,
        error: input.error ?? null,
        outputPath: input.outputPath ?? null,
        meta: metaJson,
      },
    });
    return formatJob(created);
  } catch {
    const store = await readLocalStore();
    const now = new Date().toISOString();
    const idx = store.jobs.findIndex(
      (j) => j.projectId === input.projectId && j.step === input.step,
    );
    if (idx >= 0) {
      const prev = store.jobs[idx];
      const updated = {
        ...prev,
        status: input.status,
        progress,
        error: input.error ?? null,
        outputPath: input.outputPath !== undefined ? (input.outputPath ?? null) : prev.outputPath,
        meta: metaJson,
        updatedAt: now,
      };
      store.jobs[idx] = updated;
      await writeLocalStore(store);
      return formatJob(updated);
    }
    const created = {
      id: `job_${randomUUID().slice(0, 12)}`,
      projectId: input.projectId,
      step: input.step,
      status: input.status,
      progress,
      error: input.error ?? null,
      outputPath: input.outputPath ?? null,
      meta: metaJson,
      createdAt: now,
      updatedAt: now,
    };
    store.jobs.push(created);
    await writeLocalStore(store);
    return formatJob(created);
  }
}

export async function createDemoVideoProject(): Promise<VideoProjectDTO> {
  const { audioPath, timeline } = await ensureDemoAssetsOnDisk();
  const now = new Date().toISOString();

  const chatHistory: ChatMessage[] = [
    {
      id: "demo-msg-1",
      role: "user",
      content: `${DEMO_INSTRUCTION}\n\nScript:\n${DEMO_SCRIPT}`,
      createdAt: now,
    },
    {
      id: "demo-msg-2",
      role: "assistant",
      content:
        "Demo project loaded! I built a 5-scene 1080p storyboard (30fps) with Hero avatar layout for the intro and outro, alternating bottom-right and bottom-left PiP for the architecture and benchmark slides, mock voiceover audio, and word-level dynamic captions. You can preview it live in the player right now, edit any scene or chat to tweak layouts, or click Export 1080p MP4 (Rumble Ready).",
      createdAt: now,
      fallbackUsed: true,
      note: "Demo mode active — zero external AI models or internet required.",
    },
  ];

  const project = await createVideoProject({
    title: "Demo: Local-First AI Video Pipeline (1080p Explainer)",
    script: DEMO_SCRIPT,
    chatHistory,
    timeline,
    status: "ready",
  });

  for (const bg of DEMO_BACKGROUNDS) {
    await addVideoAsset({
      projectId: project.id,
      type: "background",
      path: bg.src,
      label: bg.label,
      order: bg.order,
      mimeType: "image/svg+xml",
    });
  }

  await addVideoAsset({
    projectId: project.id,
    type: "avatar",
    path: DEMO_AVATAR.src,
    label: DEMO_AVATAR.label,
    order: 0,
    mimeType: "image/svg+xml",
  });

  await addVideoAsset({
    projectId: project.id,
    type: "audio",
    path: audioPath,
    label: "Demo Voiceover Track (WAV)",
    order: 0,
    mimeType: "audio/wav",
  });

  await upsertVideoJob({
    projectId: project.id,
    step: "storyboard",
    status: "done",
    progress: 100,
    fallbackUsed: true,
    note: "Demo storyboard pre-built with local deterministic director (5 scenes).",
  });

  await upsertVideoJob({
    projectId: project.id,
    step: "voice",
    status: "done",
    progress: 100,
    outputPath: audioPath,
    fallbackUsed: true,
    note: `Mock voice track + ${timeline.words.length} estimated word timestamps ready.`,
  });

  await upsertVideoJob({
    projectId: project.id,
    step: "avatar",
    status: "done",
    progress: 100,
    outputPath: DEMO_AVATAR.src,
    fallbackUsed: true,
    note: "Static portrait with audio-reactive talking scale & glow animation active.",
  });

  await upsertVideoJob({
    projectId: project.id,
    step: "render",
    status: "pending",
    progress: 0,
    fallbackUsed: false,
    note: "Click 'Export 1080p MP4 (Rumble Ready)' to render your local H.264 MP4.",
  });

  return (await getVideoProject(project.id)) ?? project;
}
