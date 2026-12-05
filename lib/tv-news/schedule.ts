import { scoreAssets, type TrackedAsset } from "@/lib/tv-news/license";

export type UploadGateInput = {
  riskScore: number | null;
  approved: boolean;
  assets: TrackedAsset[];
};

export function uploadGate(input: UploadGateInput): { ok: boolean; reasons: string[]; licensed: boolean } {
  const reasons: string[] = [];
  const license = scoreAssets(input.assets);
  if (input.riskScore === null || input.riskScore < 60) {
    reasons.push(`Risk score ${input.riskScore ?? "missing"} is below 60.`);
  }
  if (!input.approved) reasons.push("Approve and schedule has not been clicked.");
  if (license.blocked) reasons.push(...license.notes);
  return { ok: reasons.length === 0, reasons, licensed: !license.blocked };
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export type ZonedClock = { weekday: string; weekdayIndex: number; year: number; month: number; day: number; hour: number; minute: number };

export function zonedClock(date: Date, timeZone: string): ZonedClock {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(fmt.formatToParts(date).map((part) => [part.type, part.value]));
  const weekday = parts.weekday || "Sun";
  return {
    weekday,
    weekdayIndex: Math.max(0, WEEKDAYS.indexOf(weekday)),
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
  };
}

/** 20:30 in Asia/Kolkata as a UTC instant on that IST calendar day. */
export function istLocalToUtc(year: number, month: number, day: number, hour: number, minute: number): Date {
  return new Date(Date.UTC(year, month - 1, day, hour, minute) - (5 * 60 + 30) * 60 * 1000);
}

export function formatDual(date: Date): { ist: string; et: string; utc: string } {
  const ist = zonedClock(date, "Asia/Kolkata");
  const et = zonedClock(date, "America/New_York");
  const stamp = (clock: ZonedClock) =>
    `${clock.weekday} ${clock.hour.toString().padStart(2, "0")}:${clock.minute.toString().padStart(2, "0")}`;
  return { ist: `${stamp(ist)} IST`, et: `${stamp(et)} ET`, utc: date.toISOString() };
}

export function nextWeekdaySlot(now: Date, weekdays: number[], hour: number, minute: number): Date {
  const today = zonedClock(now, "Asia/Kolkata");
  for (let offset = 0; offset < 14; offset += 1) {
    const probe = istLocalToUtc(today.year, today.month, today.day + offset, hour, minute);
    const clock = zonedClock(probe, "Asia/Kolkata");
    if (!weekdays.includes(clock.weekdayIndex)) continue;
    if (probe.getTime() + 30_000 < now.getTime()) continue;
    return probe;
  }
  return istLocalToUtc(today.year, today.month, today.day + 2, hour, minute);
}

export function defaultBestTime(now = new Date()): { when: Date; ist: string; et: string; reason: string } {
  const when = nextWeekdaySlot(now, [2, 3, 4], 20, 30);
  const labels = formatDual(when);
  return {
    when,
    ist: labels.ist,
    et: labels.et,
    reason: "Default Heartland slot: Tuesday, Wednesday, or Thursday at 8:30 PM IST.",
  };
}

export type UploadSample = { uploadedAt: Date; views: number };

export function bestTimeFromSamples(samples: UploadSample[], now = new Date()): { when: Date; ist: string; et: string; reason: string } {
  const buckets = new Map<string, number[]>();
  for (const sample of samples) {
    if (!sample.uploadedAt || !Number.isFinite(sample.views)) continue;
    const clock = zonedClock(sample.uploadedAt, "Asia/Kolkata");
    if (![2, 3, 4].includes(clock.weekdayIndex)) continue;
    const key = `${clock.weekdayIndex}-${clock.hour}`;
    const list = buckets.get(key) ?? [];
    list.push(sample.views);
    buckets.set(key, list);
  }
  let bestKey = "";
  let bestMedian = -1;
  let bestCount = 0;
  for (const [key, views] of buckets) {
    if (views.length < 3) continue;
    const sorted = [...views].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    if (median > bestMedian) {
      bestMedian = median;
      bestKey = key;
      bestCount = views.length;
    }
  }
  if (!bestKey) return defaultBestTime(now);
  const [weekdayRaw, hourRaw] = bestKey.split("-");
  const weekday = Number(weekdayRaw);
  const hour = Number(hourRaw);
  const when = nextWeekdaySlot(now, [weekday], hour, 30);
  const labels = formatDual(when);
  return {
    when,
    ist: labels.ist,
    et: labels.et,
    reason: `Competitor uploads on this weekday and hour had the higher median views (${bestCount} videos).`,
  };
}

export async function suggestUploadTime(now = new Date()): Promise<{ when: Date; ist: string; et: string; reason: string }> {
  try {
    const { prisma } = await import("@/lib/db");
    const videos = await prisma.competitorVideo.findMany({
      where: { uploadedAt: { not: null } },
      select: { url: true, uploadedAt: true, views: true },
      take: 400,
      orderBy: { views: "desc" },
    });
    const snapshots = await prisma.videoViewSnapshot.findMany({
      select: { videoUrl: true, views: true, capturedAt: true },
      orderBy: { capturedAt: "desc" },
      take: 800,
    });
    const latest = new Map<string, number>();
    for (const row of snapshots) {
      if (!latest.has(row.videoUrl)) latest.set(row.videoUrl, row.views);
    }
    const samples: UploadSample[] = videos
      .filter((video) => video.uploadedAt)
      .map((video) => ({
        uploadedAt: video.uploadedAt as Date,
        views: latest.get(video.url) ?? video.views,
      }));
    if (samples.length === 0) {
      const fallback = defaultBestTime(now);
      return { ...fallback, reason: `${fallback.reason} No competitor upload times are stored yet.` };
    }
    return bestTimeFromSamples(samples, now);
  } catch {
    const fallback = defaultBestTime(now);
    return { ...fallback, reason: `${fallback.reason} The timing tables could not be read.` };
  }
}
