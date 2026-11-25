// Prisma persistence for risk scans, flags, and channel asset hashes.
import { prisma } from "@/lib/db";
import type { AggregateResult, Verdict } from "@/lib/risk/aggregate";
import { normalizeTitle, type AssetFingerprint } from "@/lib/risk/rules/licensing";
import type { CheckResult, RiskFlagFinal, ScanMetadata, Severity, Transcript } from "@/lib/risk/types";

export type RiskScanSource = "upload" | "url" | "path";

export type RiskFlagView = {
  id: string;
  severity: Severity;
  category: string;
  checkId: string;
  title: string;
  startSec: number | null;
  endSec: number | null;
  confidence: number;
  evidence: string;
  remediation: string;
};

export type RiskScanSummary = {
  id: string;
  status: string;
  stage: string;
  progress: number;
  sourceType: string;
  sourceUrl: string | null;
  fileName: string | null;
  title: string;
  safetyScore: number | null;
  verdict: Verdict | null;
  counts: Record<Severity, number>;
  durationSec: number | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
};

export type RiskReport = RiskScanSummary & {
  description: string;
  tags: string[];
  rumbleLicense: ScanMetadata["rumbleLicense"];
  coverage: number | null;
  fileSha256: string | null;
  hasMedia: boolean;
  hasThumbnail: boolean;
  checks: CheckResult[];
  flags: RiskFlagView[];
  transcriptPreview: Array<{ start: number; end: number; text: string }>;
};

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

type ScanRow = Awaited<ReturnType<typeof prisma.riskScan.findFirstOrThrow>>;

function summary(row: ScanRow): RiskScanSummary {
  return {
    id: row.id,
    status: row.status,
    stage: row.stage,
    progress: row.progress,
    sourceType: row.sourceType,
    sourceUrl: row.sourceUrl,
    fileName: row.fileName,
    title: row.title,
    safetyScore: row.safetyScore,
    verdict: (row.verdict as Verdict | null) ?? null,
    counts: { CRITICAL: row.criticalCount, WARNING: row.warningCount, INFO: row.infoCount },
    durationSec: row.durationSec,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
  };
}

export async function createRiskScan(input: {
  sourceType: RiskScanSource;
  sourceUrl?: string | null;
  filePath?: string | null;
  fileName?: string | null;
  thumbnailPath?: string | null;
  metadata: ScanMetadata;
}) {
  return prisma.riskScan.create({
    data: {
      sourceType: input.sourceType,
      sourceUrl: input.sourceUrl ?? null,
      filePath: input.filePath ?? null,
      fileName: input.fileName ?? null,
      thumbnailPath: input.thumbnailPath ?? null,
      title: input.metadata.title,
      description: input.metadata.description,
      tags: JSON.stringify(input.metadata.tags),
      rumbleLicense: input.metadata.rumbleLicense,
    },
  });
}

/** Queue claim backed by Postgres row locks, safe with more than one worker. Also re-claims scans stuck "running" for 2h. */
export async function claimNextRiskScan(): Promise<string | null> {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    UPDATE "RiskScan" SET "status" = 'running', "stage" = 'starting', "lockedAt" = NOW(), "startedAt" = NOW(),
      "attempts" = "attempts" + 1, "updatedAt" = NOW()
    WHERE "id" = (
      SELECT "id" FROM "RiskScan"
      WHERE ("status" = 'queued') OR ("status" = 'running' AND "lockedAt" < NOW() - INTERVAL '2 hours' AND "attempts" < 3)
      ORDER BY "createdAt" ASC
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    RETURNING "id"`;
  return rows[0]?.id ?? null;
}

export async function getRiskScanRow(id: string) {
  return prisma.riskScan.findUnique({ where: { id } });
}

export async function updateRiskProgress(id: string, stage: string, progress: number) {
  await prisma.riskScan.update({ where: { id }, data: { stage, progress: Math.max(0, Math.min(100, Math.round(progress))), lockedAt: new Date() } });
}

export async function saveRiskResult(
  id: string,
  result: {
    filePath: string;
    metadata: ScanMetadata;
    durationSec: number | null;
    fileSha256: string | null;
    thumbnailPath: string | null;
    transcript: Transcript | null;
    checks: CheckResult[];
    report: AggregateResult;
  },
) {
  const r = result.report;
  await prisma.$transaction([
    prisma.riskFlag.deleteMany({ where: { scanId: id } }),
    prisma.riskFlag.createMany({
      data: r.flags.map((f: RiskFlagFinal) => ({
        scanId: id,
        severity: f.severity,
        category: f.category,
        checkId: f.checkId,
        title: f.title.slice(0, 300),
        startSec: f.startSec,
        endSec: f.endSec,
        confidence: f.confidence,
        evidence: f.evidence.slice(0, 2000),
        remediation: f.remediation.slice(0, 1000),
        meta: f.meta ? JSON.stringify(f.meta).slice(0, 4000) : null,
      })),
    }),
    prisma.riskScan.update({
      where: { id },
      data: {
        status: "completed",
        stage: "done",
        progress: 100,
        filePath: result.filePath || undefined,
        title: result.metadata.title,
        description: result.metadata.description,
        tags: JSON.stringify(result.metadata.tags),
        durationSec: result.durationSec,
        fileSha256: result.fileSha256,
        thumbnailPath: result.thumbnailPath,
        transcript: result.transcript ? JSON.stringify(result.transcript) : null,
        checks: JSON.stringify(result.checks),
        safetyScore: r.score,
        verdict: r.verdict,
        coverage: r.coverage,
        criticalCount: r.counts.CRITICAL,
        warningCount: r.counts.WARNING,
        infoCount: r.counts.INFO,
        error: null,
        finishedAt: new Date(),
      },
    }),
  ]);
}

export async function failRiskScan(id: string, error: string) {
  await prisma.riskScan.update({
    where: { id },
    data: { status: "failed", stage: "failed", error: error.slice(0, 2000), finishedAt: new Date(), safetyScore: null, verdict: null, criticalCount: 0, warningCount: 0, infoCount: 0 },
  });
}

export async function requeueRiskScan(id: string) {
  await prisma.$transaction([
    prisma.riskFlag.deleteMany({ where: { scanId: id } }),
    prisma.riskScan.update({
      where: { id },
      data: { status: "queued", stage: "queued", progress: 0, error: null, attempts: 0, finishedAt: null, safetyScore: null, verdict: null, coverage: null, criticalCount: 0, warningCount: 0, infoCount: 0, checks: "[]" },
    }),
  ]);
}

export async function listRiskScans(limit = 20): Promise<RiskScanSummary[]> {
  const rows = await prisma.riskScan.findMany({ orderBy: { createdAt: "desc" }, take: limit });
  return rows.map(summary);
}

export async function getRiskReport(id: string): Promise<RiskReport | null> {
  const row = await prisma.riskScan.findUnique({ where: { id }, include: { flags: true } });
  if (!row) return null;
  const transcript = parseJson<Transcript | null>(row.transcript, null);
  const sevRank: Record<string, number> = { CRITICAL: 0, WARNING: 1, INFO: 2 };
  return {
    ...summary(row),
    description: row.description,
    tags: parseJson<string[]>(row.tags, []),
    rumbleLicense: (row.rumbleLicense as ScanMetadata["rumbleLicense"]) ?? "unknown",
    coverage: row.coverage,
    fileSha256: row.fileSha256,
    hasMedia: Boolean(row.filePath),
    hasThumbnail: Boolean(row.thumbnailPath),
    checks: parseJson<CheckResult[]>(row.checks, []),
    flags: row.flags
      .map((f) => ({
        id: f.id,
        severity: f.severity as Severity,
        category: f.category,
        checkId: f.checkId,
        title: f.title,
        startSec: f.startSec,
        endSec: f.endSec,
        confidence: f.confidence,
        evidence: f.evidence,
        remediation: f.remediation,
      }))
      .sort((a, b) => (a.startSec ?? -1) - (b.startSec ?? -1) || sevRank[a.severity] - sevRank[b.severity]),
    transcriptPreview: (transcript?.segments ?? []).slice(0, 400).map((s) => ({ start: s.start, end: s.end, text: s.text })),
  };
}

// ---------- Channel asset hashes ----------

export type ChannelAssetInput = {
  kind?: "own" | "reference";
  platform: string;
  channelName?: string;
  externalId: string;
  url?: string | null;
  title?: string;
  filePath?: string | null;
  fileSha256?: string | null;
  frameHashes?: string[];
  durationSec?: number | null;
};

export async function upsertChannelAsset(input: ChannelAssetInput) {
  const hashes = (input.frameHashes ?? []).filter((h) => /^[0-9a-f]{8,64}$/i.test(h)).map((h) => h.toLowerCase());
  // Queue frame hashing when we have a file or URL but no hashes yet.
  const wantsHash = !hashes.length && Boolean(input.filePath || (input.url && /^https?:\/\//i.test(input.url)));
  const data = {
    kind: input.kind ?? "own",
    channelName: input.channelName ?? "",
    url: input.url ?? null,
    title: input.title ?? "",
    titleNorm: normalizeTitle(input.title ?? ""),
    filePath: input.filePath ?? null,
    fileSha256: input.fileSha256?.toLowerCase() ?? null,
    frameHashes: JSON.stringify(hashes),
    durationSec: input.durationSec ?? null,
    hashStatus: hashes.length ? "done" : wantsHash ? "pending" : "none",
    hashError: null,
  };
  return prisma.channelAssetHash.upsert({
    where: { platform_externalId: { platform: input.platform.toLowerCase(), externalId: input.externalId } },
    create: { platform: input.platform.toLowerCase(), externalId: input.externalId, ...data },
    update: data,
  });
}

export async function listChannelAssets(limit = 200) {
  const rows = await prisma.channelAssetHash.findMany({ orderBy: { createdAt: "desc" }, take: limit });
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    platform: r.platform,
    channelName: r.channelName,
    externalId: r.externalId,
    url: r.url,
    title: r.title,
    hasFileHash: Boolean(r.fileSha256),
    frameHashCount: parseJson<string[]>(r.frameHashes, []).length,
    hashStatus: r.hashStatus,
    hashError: r.hashError,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function deleteChannelAsset(id: string) {
  await prisma.channelAssetHash.delete({ where: { id } });
}

export async function loadAssetFingerprints(): Promise<AssetFingerprint[]> {
  const rows = await prisma.channelAssetHash.findMany({ take: 5000 });
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind === "reference" ? "reference" : "own",
    platform: r.platform,
    channelName: r.channelName,
    externalId: r.externalId,
    url: r.url,
    title: r.title,
    fileSha256: r.fileSha256,
    frameHashes: parseJson<string[]>(r.frameHashes, []),
  }));
}

export async function nextPendingAsset() {
  return prisma.channelAssetHash.findFirst({ where: { hashStatus: "pending" }, orderBy: { createdAt: "asc" } });
}

export async function saveAssetHashes(id: string, data: { fileSha256: string | null; frameHashes: string[]; durationSec: number | null } | { error: string }) {
  if ("error" in data) {
    await prisma.channelAssetHash.update({ where: { id }, data: { hashStatus: "failed", hashError: data.error.slice(0, 1000) } });
    return;
  }
  await prisma.channelAssetHash.update({
    where: { id },
    data: { fileSha256: data.fileSha256, frameHashes: JSON.stringify(data.frameHashes), durationSec: data.durationSec, hashStatus: "done", hashError: null },
  });
}
