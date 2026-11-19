import "dotenv/config";
import { prisma } from "../lib/db";
import { enqueueRender, processNextJob } from "../lib/media/assembler";
import { ensureStarterChannels } from "../lib/portfolio/channels";

async function main() {
  const channels = await ensureStarterChannels();
  const channel = channels.find((item) => item.slug === "rate-desk") ?? channels[0];
  const jobId = await enqueueRender({ channelId: channel.id, keyword: "federal reserve rate cut" });
  console.log(`Rendering ${jobId}`);
  await processNextJob();
  const job = await prisma.renderJob.findUnique({ where: { id: jobId } });
  console.log(JSON.stringify({ status: job?.status, videoPath: job?.videoPath, shortPath: job?.shortPath, error: job?.error }, null, 2));
  if (job?.status !== "completed") process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
