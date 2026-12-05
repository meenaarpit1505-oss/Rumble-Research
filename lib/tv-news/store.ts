import { randomUUID } from "crypto";
import { existsSync } from "fs";
import { mkdir, readFile, writeFile } from "fs/promises";
import path from "path";
import { prisma } from "@/lib/db";
import { mediaHref } from "@/lib/media-urls";
import { videoAssetsDir } from "@/lib/storage";
import { ANCHOR_NAME, isStudioPreset, type StudioPresetId } from "@/lib/tv-news/brand";
import { directScript, type SourceNote } from "@/lib/tv-news/director";
import { parseTvNewsTimeline, safeParseTvNewsTimeline, type TvNewsTimeline } from "@/lib/tv-news/schema";
import { createVideoProject, getVideoProject, type VideoJobDTO } from "@/lib/video/store";
import { readV2, type V2Record } from "@/lib/tv-news/v2-store";

export type TvNewsAssetDTO = {
  id: string;
  showId: string;
  role: string;
  provider: string;
  license: string;
  licenseUrl: string;
  author: string;
  sourceUrl: string;
  attribution: string;
  localPath: string;
  url: string;
  contentHash: string;
  keywords: string;
  requiresCredit: boolean;
  createdAt: string;
};

export type TvNewsShowDTO = {
  id: string;
  projectId: string;
  title: string;
  preset: StudioPresetId;
  anchorName: string;
  topic: string;
  script: string;
  voiceKind: string;
  voicePath: string | null;
  avatarTier: "A" | "B";
  timeline: TvNewsTimeline;
  riskScore: number | null;
  riskDetail: string | null;
  riskBlocked: boolean;
  progressScene: string | null;
  notices: string[];
  outputs: {
    landscape: string | null;
    short: string | null;
    thumbnail: string | null;
    srt: string | null;
    landscapeUrl: string | null;
    shortUrl: string | null;
    thumbnailUrl: string | null;
    srtUrl: string | null;
  };
  assets: TvNewsAssetDTO[];
  jobs: VideoJobDTO[];
  v2: V2Record | null;
  status: string;
  createdAt: string;
  updatedAt: string;
};

type ShowRow = {
  id: string;
  projectId: string;
  preset: string;
  anchorName: string;
  topic: string;
  timelineJson: string;
  voiceKind: string;
  voicePath: string | null;
  avatarTier: string;
  riskScore: number | null;
  riskDetail: string | null;
  riskBlocked: boolean;
  progressScene: string | null;
  outputLandscape: string | null;
  outputShort: string | null;
  outputThumbnail: string | null;
  outputSrt: string | null;
  notices: string;
  createdAt: string;
  updatedAt: string;
  assets: AssetRow[];
};

type AssetRow = {
  id: string;
  showId: string;
  role: string;
  provider: string;
  license: string;
  licenseUrl: string | null;
  author: string | null;
  sourceUrl: string | null;
  attribution: string | null;
  localPath: string;
  contentHash: string | null;
  keywords: string;
  requiresCredit: boolean;
  createdAt: string;
};

type LocalFile = { shows: ShowRow[] };

function localPath(): string {
  return path.join(videoAssetsDir(), "tv-news-store.json");
}

async function readLocal(): Promise<LocalFile> {
  const file = localPath();
  if (!existsSync(file)) return { shows: [] };
  try {
    const parsed = JSON.parse(await readFile(file, "utf8")) as Partial<LocalFile>;
    return { shows: Array.isArray(parsed.shows) ? parsed.shows : [] };
  } catch {
    return { shows: [] };
  }
}

async function writeLocal(data: LocalFile): Promise<void> {
  const file = localPath();
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(data, null, 2), "utf8");
}

function href(stored: string | null): string | null {
  if (!stored) return null;
  return mediaHref(stored);
}

function asIso(value: Date | string): string {
  return typeof value === "string" ? value : value.toISOString();
}

async function toDto(row: ShowRow): Promise<TvNewsShowDTO> {
  const project = await getVideoProject(row.projectId);
  let rawTimeline: unknown = {};
  try {
    rawTimeline = JSON.parse(row.timelineJson || "{}");
  } catch {
    rawTimeline = {};
  }
  const parsed = safeParseTvNewsTimeline(rawTimeline);
  const timeline = parsed.success
    ? parsed.data
    : directScript(project?.script || row.topic || "", {
        preset: isStudioPreset(row.preset) ? row.preset : "heartland-prime",
        anchorName: row.anchorName,
      });
  let notices: string[] = [];
  try {
    const raw = JSON.parse(row.notices || "[]") as unknown;
    if (Array.isArray(raw)) notices = raw.map((item) => String(item));
  } catch {
    notices = [];
  }
  return {
    id: row.id,
    projectId: row.projectId,
    title: project?.title || row.topic || "Heartland Report",
    preset: isStudioPreset(row.preset) ? row.preset : "heartland-prime",
    anchorName: row.anchorName || ANCHOR_NAME,
    topic: row.topic,
    script: project?.script || "",
    voiceKind: row.voiceKind,
    voicePath: row.voicePath,
    avatarTier: row.avatarTier === "B" ? "B" : "A",
    timeline,
    riskScore: row.riskScore,
    riskDetail: row.riskDetail,
    riskBlocked: row.riskBlocked,
    progressScene: row.progressScene,
    notices,
    outputs: {
      landscape: row.outputLandscape,
      short: row.outputShort,
      thumbnail: row.outputThumbnail,
      srt: row.outputSrt,
      landscapeUrl: href(row.outputLandscape),
      shortUrl: href(row.outputShort),
      thumbnailUrl: href(row.outputThumbnail),
      srtUrl: href(row.outputSrt),
    },
    assets: row.assets.map((asset) => ({
      id: asset.id,
      showId: asset.showId,
      role: asset.role,
      provider: asset.provider,
      license: asset.license,
      licenseUrl: asset.licenseUrl ?? "",
      author: asset.author ?? "",
      sourceUrl: asset.sourceUrl ?? "",
      attribution: asset.attribution ?? "",
      localPath: asset.localPath,
      url: href(asset.localPath) || asset.localPath,
      contentHash: asset.contentHash ?? "",
      keywords: asset.keywords,
      requiresCredit: asset.requiresCredit,
      createdAt: asIso(asset.createdAt),
    })),
    jobs: project?.jobs ?? [],
    v2: await readV2(row.id),
    status: project?.status || "tv-news",
    createdAt: asIso(row.createdAt),
    updatedAt: asIso(row.updatedAt),
  };
}

function fromPrisma(row: {
  id: string;
  projectId: string;
  preset: string;
  anchorName: string;
  topic: string;
  timelineJson: string;
  voiceKind: string;
  voicePath: string | null;
  avatarTier: string;
  riskScore: number | null;
  riskDetail: string | null;
  riskBlocked: boolean;
  progressScene: string | null;
  outputLandscape: string | null;
  outputShort: string | null;
  outputThumbnail: string | null;
  outputSrt: string | null;
  notices: string;
  createdAt: Date;
  updatedAt: Date;
  assets: Array<{
    id: string;
    showId: string;
    role: string;
    provider: string;
    license: string;
    licenseUrl: string | null;
    author: string | null;
    sourceUrl: string | null;
    attribution: string | null;
    localPath: string;
    contentHash: string | null;
    keywords: string;
    requiresCredit: boolean;
    createdAt: Date;
  }>;
}): ShowRow {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    assets: row.assets.map((asset) => ({ ...asset, createdAt: asset.createdAt.toISOString() })),
  };
}

export async function listTvNewsShows(): Promise<TvNewsShowDTO[]> {
  try {
    const rows = await prisma.tvNewsShow.findMany({
      orderBy: { updatedAt: "desc" },
      take: 25,
      include: { assets: { orderBy: { createdAt: "asc" } } },
    });
    return Promise.all(rows.map((row) => toDto(fromPrisma(row))));
  } catch {
    const local = await readLocal();
    const shows = await Promise.all([...local.shows].reverse().map((show) => toDto(show)));
    return shows;
  }
}

export async function getTvNewsShow(id: string): Promise<TvNewsShowDTO | null> {
  try {
    const row = await prisma.tvNewsShow.findUnique({
      where: { id },
      include: { assets: { orderBy: { createdAt: "asc" } } },
    });
    if (row) return toDto(fromPrisma(row));
  } catch {
    // Local store below.
  }
  const local = await readLocal();
  const found = local.shows.find((show) => show.id === id);
  return found ? toDto(found) : null;
}

export async function getTvNewsShowByProject(projectId: string): Promise<TvNewsShowDTO | null> {
  try {
    const row = await prisma.tvNewsShow.findUnique({
      where: { projectId },
      include: { assets: { orderBy: { createdAt: "asc" } } },
    });
    if (row) return toDto(fromPrisma(row));
  } catch {
    // Local store below.
  }
  const local = await readLocal();
  const found = local.shows.find((show) => show.projectId === projectId);
  return found ? toDto(found) : null;
}

export async function createTvNewsShow(input: {
  title?: string;
  topic?: string;
  script?: string;
  preset?: string;
  anchorName?: string;
  sources?: SourceNote[];
}): Promise<TvNewsShowDTO> {
  const preset = input.preset && isStudioPreset(input.preset) ? input.preset : "heartland-prime";
  const anchorName = input.anchorName?.trim() || ANCHOR_NAME;
  const script = input.script?.trim() || "";
  const topic = input.topic?.trim() || "";
  const timeline = directScript(script || topic, { preset, anchorName, sources: input.sources });
  const project = await createVideoProject({
    title: input.title?.trim() || topic || "Heartland Report",
    script: script || timeline.shots.map((shot) => shot.narration).filter(Boolean).join(" "),
    status: "tv-news",
  });
  const now = new Date().toISOString();
  const row: ShowRow = {
    id: `tv_${randomUUID().slice(0, 12)}`,
    projectId: project.id,
    preset,
    anchorName,
    topic,
    timelineJson: JSON.stringify(timeline),
    voiceKind: "auto",
    voicePath: null,
    avatarTier: "A",
    riskScore: null,
    riskDetail: null,
    riskBlocked: false,
    progressScene: null,
    outputLandscape: null,
    outputShort: null,
    outputThumbnail: null,
    outputSrt: null,
    notices: "[]",
    createdAt: now,
    updatedAt: now,
    assets: [],
  };
  try {
    const created = await prisma.tvNewsShow.create({
      data: {
        projectId: project.id,
        preset,
        anchorName,
        topic,
        timelineJson: row.timelineJson,
        voiceKind: "auto",
        avatarTier: "A",
        notices: "[]",
      },
      include: { assets: true },
    });
    return toDto(fromPrisma(created));
  } catch {
    const local = await readLocal();
    local.shows.push(row);
    await writeLocal(local);
    return toDto(row);
  }
}

export async function saveTvNewsShow(
  id: string,
  patch: Partial<{
    preset: string;
    anchorName: string;
    topic: string;
    timeline: TvNewsTimeline;
    voiceKind: string;
    voicePath: string | null;
    avatarTier: "A" | "B";
    riskScore: number | null;
    riskDetail: string | null;
    riskBlocked: boolean;
    progressScene: string | null;
    outputLandscape: string | null;
    outputShort: string | null;
    outputThumbnail: string | null;
    outputSrt: string | null;
    notices: string[];
  }>,
): Promise<TvNewsShowDTO | null> {
  const timelineJson = patch.timeline ? JSON.stringify(parseTvNewsTimeline(patch.timeline)) : undefined;
  const notices = patch.notices ? JSON.stringify(patch.notices) : undefined;
  try {
    const updated = await prisma.tvNewsShow.update({
      where: { id },
      data: {
        ...(patch.preset && isStudioPreset(patch.preset) ? { preset: patch.preset } : {}),
        ...(patch.anchorName !== undefined ? { anchorName: patch.anchorName } : {}),
        ...(patch.topic !== undefined ? { topic: patch.topic } : {}),
        ...(timelineJson !== undefined ? { timelineJson } : {}),
        ...(patch.voiceKind !== undefined ? { voiceKind: patch.voiceKind } : {}),
        ...(patch.voicePath !== undefined ? { voicePath: patch.voicePath } : {}),
        ...(patch.avatarTier !== undefined ? { avatarTier: patch.avatarTier } : {}),
        ...(patch.riskScore !== undefined ? { riskScore: patch.riskScore } : {}),
        ...(patch.riskDetail !== undefined ? { riskDetail: patch.riskDetail } : {}),
        ...(patch.riskBlocked !== undefined ? { riskBlocked: patch.riskBlocked } : {}),
        ...(patch.progressScene !== undefined ? { progressScene: patch.progressScene } : {}),
        ...(patch.outputLandscape !== undefined ? { outputLandscape: patch.outputLandscape } : {}),
        ...(patch.outputShort !== undefined ? { outputShort: patch.outputShort } : {}),
        ...(patch.outputThumbnail !== undefined ? { outputThumbnail: patch.outputThumbnail } : {}),
        ...(patch.outputSrt !== undefined ? { outputSrt: patch.outputSrt } : {}),
        ...(notices !== undefined ? { notices } : {}),
      },
      include: { assets: { orderBy: { createdAt: "asc" } } },
    });
    return toDto(fromPrisma(updated));
  } catch {
    const local = await readLocal();
    const index = local.shows.findIndex((show) => show.id === id);
    if (index < 0) return null;
    const prev = local.shows[index];
    const next: ShowRow = {
      ...prev,
      ...(patch.preset && isStudioPreset(patch.preset) ? { preset: patch.preset } : {}),
      ...(patch.anchorName !== undefined ? { anchorName: patch.anchorName } : {}),
      ...(patch.topic !== undefined ? { topic: patch.topic } : {}),
      ...(timelineJson !== undefined ? { timelineJson } : {}),
      ...(patch.voiceKind !== undefined ? { voiceKind: patch.voiceKind } : {}),
      ...(patch.voicePath !== undefined ? { voicePath: patch.voicePath } : {}),
      ...(patch.avatarTier !== undefined ? { avatarTier: patch.avatarTier } : {}),
      ...(patch.riskScore !== undefined ? { riskScore: patch.riskScore } : {}),
      ...(patch.riskDetail !== undefined ? { riskDetail: patch.riskDetail } : {}),
      ...(patch.riskBlocked !== undefined ? { riskBlocked: patch.riskBlocked } : {}),
      ...(patch.progressScene !== undefined ? { progressScene: patch.progressScene } : {}),
      ...(patch.outputLandscape !== undefined ? { outputLandscape: patch.outputLandscape } : {}),
      ...(patch.outputShort !== undefined ? { outputShort: patch.outputShort } : {}),
      ...(patch.outputThumbnail !== undefined ? { outputThumbnail: patch.outputThumbnail } : {}),
      ...(patch.outputSrt !== undefined ? { outputSrt: patch.outputSrt } : {}),
      ...(notices !== undefined ? { notices } : {}),
      updatedAt: new Date().toISOString(),
    };
    local.shows[index] = next;
    await writeLocal(local);
    return toDto(next);
  }
}

export async function addTvNewsAsset(
  showId: string,
  asset: {
    role: string;
    provider: string;
    license: string;
    licenseUrl?: string;
    author?: string;
    sourceUrl?: string;
    attribution?: string;
    localPath: string;
    contentHash?: string;
    keywords?: string;
    requiresCredit?: boolean;
  },
): Promise<void> {
  const data = {
    showId,
    role: asset.role,
    provider: asset.provider,
    license: asset.license,
    licenseUrl: asset.licenseUrl ?? null,
    author: asset.author ?? null,
    sourceUrl: asset.sourceUrl ?? null,
    attribution: asset.attribution ?? null,
    localPath: asset.localPath,
    contentHash: asset.contentHash ?? null,
    keywords: asset.keywords ?? "",
    requiresCredit: Boolean(asset.requiresCredit),
  };
  try {
    await prisma.tvNewsAsset.create({ data });
    return;
  } catch {
    const local = await readLocal();
    const show = local.shows.find((item) => item.id === showId);
    if (!show) return;
    show.assets.push({
      ...data,
      id: `asset_${randomUUID().slice(0, 12)}`,
      licenseUrl: data.licenseUrl,
      author: data.author,
      sourceUrl: data.sourceUrl,
      attribution: data.attribution,
      contentHash: data.contentHash,
      createdAt: new Date().toISOString(),
    });
    show.updatedAt = new Date().toISOString();
    await writeLocal(local);
  }
}
