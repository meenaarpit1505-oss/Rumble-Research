import "dotenv/config";
import { spawn } from "child_process";
import { mkdir } from "fs/promises";
import { prisma } from "../lib/db";
import { rendersDir } from "../lib/storage";
import { getConfig } from "../lib/env";
import { startScheduler } from "../lib/cron/scheduler";
import { startRiskQueue } from "../lib/risk/worker-jobs";
import { createQueuedRun } from "../lib/pipeline/control";
import { executeRun } from "../lib/pipeline/runner";
import { startWorkerHttp } from "../worker/http";

function migrate(): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { stdio: "inherit", env: process.env });
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`prisma migrate deploy exited ${code}`))));
  });
}

async function main() {
  if (!process.env.WORKER_API_TOKEN?.trim()) {
    throw new Error("Set WORKER_API_TOKEN before starting the worker.");
  }
  try {
    await migrate();
  } catch (error) {
    const msg = error instanceof Error ? error.message : "migration failed";
    console.warn(`[warn] Database migration skipped (${msg}). Continuing in local-disk fallback mode.`);
  }
  await mkdir(rendersDir(), { recursive: true });
  startWorkerHttp();
  startScheduler();
  startRiskQueue();
  if (!getConfig().runOnWorkerStart) return;
  const slot = await createQueuedRun("manual");
  if (slot.busy) {
    console.log(`[info] Startup run skipped. ${slot.runId} is already active.`);
    return;
  }
  await executeRun(slot.runId);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

process.on("SIGINT", () => {
  void prisma.$disconnect().finally(() => process.exit(0));
});
process.on("SIGTERM", () => {
  void prisma.$disconnect().finally(() => process.exit(0));
});
