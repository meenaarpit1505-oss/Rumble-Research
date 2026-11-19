import { prisma } from "@/lib/db";
import { getConfig } from "@/lib/env";
import { averageViewVelocity, portfolioRecommendation, type VelocitySample } from "@/lib/optimization/portfolio";

export const STARTER_CHANNELS = [
  { name: "Civic Ledger", slug: "civic-ledger", keywords: ["election", "senate", "congress", "white house"], rpm: 8, rumbleUrl: "https://rumble.com/c/CivicLedger" },
  { name: "Rate Desk", slug: "rate-desk", keywords: ["federal reserve", "inflation", "earnings", "mortgage"], rpm: 12, rumbleUrl: "https://rumble.com/c/RateDesk" },
  { name: "Silicon Noise", slug: "silicon-noise", keywords: ["nvidia", "openai", "ai", "chip"], rpm: 9, rumbleUrl: "https://rumble.com/c/SiliconNoise" },
];

export async function listChannels() {
  return prisma.portfolioChannel.findMany({ orderBy: { createdAt: "asc" } });
}

export async function createChannel(input: { name: string; slug: string; keywords: string[]; rumbleUrl?: string; estimatedRpm?: number }) {
  const config = getConfig();
  const count = await prisma.portfolioChannel.count();
  if (count >= config.maxChannels) {
    throw new Error(`This desk holds ${config.maxChannels} channels. Remove one before adding another.`);
  }
  return prisma.portfolioChannel.create({
    data: {
      name: input.name,
      slug: input.slug,
      nicheKeywords: JSON.stringify(input.keywords.map((word) => word.toLowerCase())),
      rumbleUrl: input.rumbleUrl,
      estimatedRpm: input.estimatedRpm ?? 0,
    },
  });
}

export async function ensureStarterChannels() {
  const existing = await prisma.portfolioChannel.count();
  if (existing > 0) return listChannels();
  for (const channel of STARTER_CHANNELS) {
    await prisma.portfolioChannel.create({
      data: {
        name: channel.name,
        slug: channel.slug,
        nicheKeywords: JSON.stringify(channel.keywords),
        rumbleUrl: channel.rumbleUrl,
        estimatedRpm: channel.rpm,
      },
    });
  }
  return listChannels();
}

export async function channelForKeyword(keyword: string) {
  const channels = await listChannels();
  const normalized = keyword.toLowerCase();
  return (
    channels.find((channel) => {
      const words = JSON.parse(channel.nicheKeywords) as string[];
      return words.some((word) => normalized.includes(word) || word.includes(normalized));
    }) ?? channels[0] ?? null
  );
}

export async function portfolioView(channelId?: string) {
  const channels = await listChannels();
  const selected = channels.find((channel) => channel.id === channelId) ?? channels[0] ?? null;
  const summaries = await Promise.all(channels.map((channel) => summarizeChannel(channel.id, channel.estimatedRpm)));
  const detail = selected ? summaries.find((item) => item.id === selected.id) ?? null : null;
  return { channels: summaries, selected: detail };
}

async function summarizeChannel(channelId: string, rpm: number) {
  const channel = await prisma.portfolioChannel.findUniqueOrThrow({ where: { id: channelId } });
  const tracked = await prisma.trackedVideo.findMany({ where: { channelId } });
  const samples: VelocitySample[] = tracked.map((video) => ({ views: video.views, publishedAt: video.publishedAt }));
  const call = portfolioRecommendation({ samples, rpm });
  return {
    id: channel.id,
    name: channel.name,
    slug: channel.slug,
    rumbleUrl: channel.rumbleUrl,
    keywords: JSON.parse(channel.nicheKeywords) as string[],
    estimatedRpm: channel.estimatedRpm,
    trackedCount: tracked.length,
    velocity: Math.round(averageViewVelocity(samples)),
    recommendation: call.action,
    reason: call.reason,
  };
}
