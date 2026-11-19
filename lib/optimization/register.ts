import { prisma } from "@/lib/db";
import { getConfig } from "@/lib/env";

export async function registerTrackedVideo(input: {
  channelId: string;
  url: string;
  title?: string;
  variantBTitle?: string;
  variantBThumb?: string;
  viewThreshold?: number;
  windowHours?: number;
  publishedAt?: Date;
}) {
  const config = getConfig();
  return prisma.trackedVideo.create({
    data: {
      channelId: input.channelId,
      url: input.url,
      title: input.title,
      variantBTitle: input.variantBTitle,
      variantBThumb: input.variantBThumb,
      viewThreshold: input.viewThreshold ?? config.abViewThreshold,
      windowHours: input.windowHours ?? config.abWindowHours,
      publishedAt: input.publishedAt ?? new Date(),
      status: "watching",
    },
  });
}
