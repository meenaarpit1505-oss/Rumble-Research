import { spawn } from "child_process";
import path from "path";
import { prisma } from "@/lib/db";

const LOCK_KEY = "pipeline.lock";

type LockValue = { runId: string; at: number; pid: number };

export type PipelineSlot =
  | { busy: true; runId: string }
  | { busy: false; runId: string };

function pidAlive(pid: number): boolean {
  if (!pid || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readLock(raw: string | undefined): LockValue | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<LockValue>;
    if (!parsed.runId || typeof parsed.at !== "number") return null;
    return { runId: parsed.runId, at: parsed.at, pid: typeof parsed.pid === "number" ? parsed.pid : 0 };
  } catch {
    return null;
  }
}

async function markAbandoned(runId: string, reason: string) {
  await prisma.pipelineRun.updateMany({
    where: { id: runId, status: { in: ["queued", "running"] } },
    data: { status: "failed", finishedAt: new Date(), error: reason },
  });
  await prisma.runLog.create({
    data: { runId, level: "error", message: reason },
  }).catch(() => undefined);
}

export async function createQueuedRun(trigger: "manual" | "cron"): Promise<PipelineSlot> {
  const existingLock = await prisma.setting.findUnique({ where: { key: LOCK_KEY } });
  const lock = readLock(existingLock?.value);
  if (lock) {
    const existing = await prisma.pipelineRun.findUnique({ where: { id: lock.runId } });
    const active = existing && (existing.status === "queued" || existing.status === "running");
    const queuedTooLong =
      existing?.status === "queued" && Date.now() - existing.createdAt.getTime() > 120_000;
    const dead = !pidAlive(lock.pid);
    if (active && !queuedTooLong && !dead) {
      return { busy: true, runId: existing.id };
    }
    if (active && (queuedTooLong || dead)) {
      await markAbandoned(existing.id, "The previous run stopped before it finished. The lock was released.");
    }
  }

  const run = await prisma.pipelineRun.create({
    data: { status: "queued", trigger },
  });
  const value = JSON.stringify({ runId: run.id, at: Date.now(), pid: 0 } satisfies LockValue);
  await prisma.setting.upsert({
    where: { key: LOCK_KEY },
    create: { key: LOCK_KEY, value },
    update: { value },
  });
  return { busy: false, runId: run.id };
}

export async function releaseLock(runId: string) {
  const existing = await prisma.setting.findUnique({ where: { key: LOCK_KEY } });
  const lock = readLock(existing?.value);
  if (lock?.runId === runId) {
    await prisma.setting.delete({ where: { key: LOCK_KEY } }).catch(() => undefined);
  }
}

export async function rememberPid(runId: string, pid: number) {
  const value = JSON.stringify({ runId, at: Date.now(), pid } satisfies LockValue);
  await prisma.setting.upsert({
    where: { key: LOCK_KEY },
    create: { key: LOCK_KEY, value },
    update: { value },
  });
}

export function spawnPipeline(runId: string) {
  const script = path.join(process.cwd(), "scripts", "run-once.ts");
  const child = spawn(process.execPath, ["--import", "tsx", script, "--run-id", runId], {
    cwd: process.cwd(),
    env: process.env,
    detached: true,
    stdio: "inherit",
  });
  child.on("error", (error) => {
    const message = error.message || "Failed to start the pipeline process.";
    void prisma.pipelineRun
      .update({
        where: { id: runId },
        data: { status: "failed", finishedAt: new Date(), error: message },
      })
      .catch(() => undefined);
    void releaseLock(runId);
  });
  if (child.pid) void rememberPid(runId, child.pid);
  child.unref();
}

export async function enqueuePipeline(trigger: "manual" | "cron"): Promise<{
  started: boolean;
  runId: string;
  reason?: string;
}> {
  const slot = await createQueuedRun(trigger);
  if (slot.busy) {
    return { started: false, runId: slot.runId, reason: "A pipeline run is already in progress." };
  }
  spawnPipeline(slot.runId);
  return { started: true, runId: slot.runId };
}
