import "dotenv/config";
import { prisma } from "../lib/db";
import { scanRumbleKeywords } from "../lib/scrapers/rumble";

const keyword = process.argv[2] || "bitcoin";

async function main() {
  const scan = await scanRumbleKeywords([keyword], (level, message) => console.log(`[${level}] ${message}`));
  const videos = scan.videos.get(keyword) ?? [];
  console.log(
    JSON.stringify(
      {
        keyword,
        blocked: scan.blocked,
        count: videos.length,
        sample: videos.slice(0, 5).map((video) => ({
          title: video.title,
          url: video.url,
          views: video.views,
          viewsText: video.viewsText,
          uploadText: video.uploadText,
          uploadedAt: video.uploadedAt,
          channelName: video.channelName,
          channelUrl: video.channelUrl,
          subscribers: video.subscribers,
          outlierRatio: video.outlierRatio,
          isLast24h: video.isLast24h,
        })),
      },
      null,
      2,
    ),
  );
  if (scan.blocked) process.exitCode = 2;
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
