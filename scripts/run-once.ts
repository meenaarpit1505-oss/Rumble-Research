import "dotenv/config";
import { prisma } from "../lib/db";
import { createQueuedRun } from "../lib/pipeline/control";
import { executeRun } from "../lib/pipeline/runner";

async function main() {
  const flag = process.argv.indexOf("--run-id");
  const existingId = flag >= 0 ? process.argv[flag + 1] : undefined;
  if (existingId) {
    await executeRun(existingId);
    return;
  }
  const slot = await createQueuedRun("manual");
  if (slot.busy) {
    console.log(`[info] A pipeline run is already in progress (${slot.runId}).`);
    return;
  }
  await executeRun(slot.runId);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
