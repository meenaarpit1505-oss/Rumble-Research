import "dotenv/config";
import { runRenderStep } from "../lib/video/worker-jobs";

async function main() {
  const projectId = process.argv[2]?.trim();
  if (!projectId) {
    throw new Error("Usage: tsx scripts/render-video-job.ts <projectId>");
  }
  await runRenderStep({ projectId });
}

main().catch((error) => {
  console.error("[error] Video render job failed:", error);
  process.exitCode = 1;
});
