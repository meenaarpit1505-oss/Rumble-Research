export type VelocitySample = {
  views: number;
  publishedAt: Date;
};

export type PortfolioCall = {
  action: "Kill" | "Scale" | "Hold";
  velocity: number;
  reason: string;
};

export function averageViewVelocity(samples: VelocitySample[], now = new Date()): number {
  if (samples.length === 0) return 0;
  const rates = samples.map((sample) => {
    const days = Math.max(1, (now.getTime() - sample.publishedAt.getTime()) / 86_400_000);
    return sample.views / days;
  });
  return rates.reduce((sum, value) => sum + value, 0) / rates.length;
}

export function portfolioRecommendation(input: {
  samples: VelocitySample[];
  rpm: number;
  now?: Date;
}): PortfolioCall {
  const now = input.now ?? new Date();
  const velocity = Math.round(averageViewVelocity(input.samples, now));
  if (input.samples.length === 0) {
    return { action: "Hold", velocity: 0, reason: "No tracked videos yet. Publish and measure before you kill or scale." };
  }
  const oldest = input.samples.reduce((min, sample) => (sample.publishedAt < min ? sample.publishedAt : min), input.samples[0].publishedAt);
  const ageDays = (now.getTime() - oldest.getTime()) / 86_400_000;
  if (ageDays < 30) {
    return {
      action: "Hold",
      velocity,
      reason: `History is ${Math.round(ageDays)} days. The Kill/Scale call waits until day 30. Current pace is ${velocity} views a day at $${input.rpm.toFixed(2)} RPM.`,
    };
  }
  if (velocity < 80 && input.rpm < 5) {
    return {
      action: "Kill",
      velocity,
      reason: `After 30 days the channel is at ${velocity} views a day and $${input.rpm.toFixed(2)} RPM. Stop spending edit time here.`,
    };
  }
  if (velocity >= 400 && input.rpm >= 6) {
    return {
      action: "Scale",
      velocity,
      reason: `Pace is ${velocity} views a day at $${input.rpm.toFixed(2)} RPM. Add a second upload window and keep the same niche.`,
    };
  }
  return {
    action: "Hold",
    velocity,
    reason: `Pace is ${velocity} views a day at $${input.rpm.toFixed(2)} RPM. Keep the format, change the packaging, and review again in a week.`,
  };
}
