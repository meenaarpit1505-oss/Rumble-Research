import "dotenv/config";
import { prisma } from "../lib/db";

async function main() {
  const channels = await prisma.portfolioChannel.findMany();
  const bySlug = Object.fromEntries(channels.map((channel) => [channel.slug, channel]));
  await prisma.portfolioChannel.update({ where: { slug: "civic-ledger" }, data: { estimatedRpm: 3 } });
  const rows = [
    { slug: "civic-ledger", views: 400, title: "Old senate recap" },
    { slug: "rate-desk", views: 48000, title: "Rate cut desk" },
    { slug: "silicon-noise", views: 9000, title: "Chip week" },
  ];
  for (const row of rows) {
    const channel = bySlug[row.slug];
    if (!channel) continue;
    await prisma.trackedVideo.create({
      data: {
        channelId: channel.id,
        url: `https://rumble.com/search/video?q=${encodeURIComponent(row.title)}`,
        title: row.title,
        views: row.views,
        publishedAt: new Date("2026-09-01T00:00:00Z"),
        status: "watching",
        variantBTitle: `${row.title} (Variant B)`,
      },
    });
  }
  console.log("tracked", await prisma.trackedVideo.count());
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
