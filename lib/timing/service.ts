// Server-side glue: load stored data, run the pure analysis, add zone labels.
import { analyzeUploadTiming, type SlotCell, type TimingScope } from "@/lib/timing/analyze";
import { timingDisplayZones } from "@/lib/timing/config";
import { loadTimingDataset, type TimingFilterOptions } from "@/lib/timing/load";
import { formatSlotLabel, slotInZone, zoneAbbrev } from "@/lib/timing/zones";

export const TIMING_DISCLAIMER =
  "Rumble does not publish audience activity, so these times are estimated from how public videos performed after they were published. Treat them as a starting point and test your own slots.";

export const TIMING_METHOD_NOTE =
  "Each stored video is grouped by the day and hour it was published (stored in UTC). Its performance is compared with its own channel's typical video: views per hour in the first 48 hours when the worker captured early snapshots, otherwise total views adjusted for age. A slot's score is the median of those ratios (1.0 = typical), pulled toward 1.0 when the sample is small. Slots need a minimum number of videos before they are recommended, and confidence rises with sample size and the number of different channels.";

export type TimingSlotView = SlotCell & { label: string; labels: Record<string, string> };

export type TimingResponse = {
  enough: boolean;
  /** Short headline for the empty state; null when there are recommendations. */
  emptyMessage: string | null;
  generatedAt: string;
  zones: Array<{ zone: string; abbrev: string }>;
  cells: SlotCell[];
  topSlots: TimingSlotView[];
  totals: ReturnType<typeof analyzeUploadTiming>["totals"];
  guidance: string[];
  myWeightApplied: boolean;
  minSample: number;
  filters: { scope: TimingScope; niche: string | null; channels: string[]; days: number };
  options: TimingFilterOptions;
  counts: Awaited<ReturnType<typeof loadTimingDataset>>["counts"];
  disclaimer: string;
  method: string;
};

export async function getUploadTiming(input: {
  scope: TimingScope;
  niche?: string | null;
  channels?: string[];
  minSample?: number;
  days?: number;
  topN?: number;
}): Promise<TimingResponse> {
  const now = new Date();
  const days = input.days ?? 180;
  const zones = timingDisplayZones();
  const dataset = await loadTimingDataset({ maxAgeDays: days });
  const analysis = analyzeUploadTiming(dataset.videos, {
    now,
    scope: input.scope,
    niche: input.niche,
    channelKeys: input.channels,
    minSample: input.minSample,
    maxAgeDays: days,
    topN: input.topN,
  });
  return {
    enough: analysis.enough,
    emptyMessage: analysis.enough
      ? null
      : analysis.totals.videos === 0
        ? input.scope === "mine"
          ? "No uploads from your channel yet. Save and sync your channel on /my-channel first."
          : "No timing data yet. Track competitors or run a keyword scan first."
        : `Not enough data yet: ${analysis.totals.analyzed} usable videos, and no upload hour has ${analysis.minSample}+ of them.`,
    generatedAt: now.toISOString(),
    zones: zones.map((zone) => ({ zone, abbrev: zoneAbbrev(zone, now) })),
    cells: analysis.cells,
    topSlots: analysis.topSlots.map((cell) => ({
      ...cell,
      label: formatSlotLabel(cell.slot, zones, now),
      labels: Object.fromEntries(zones.map((z) => {
        const local = slotInZone(cell.slot, z, now);
        return [z, `${local.label} ${local.abbrev}`];
      })),
    })),
    totals: analysis.totals,
    guidance: analysis.guidance,
    myWeightApplied: analysis.myWeightApplied,
    minSample: analysis.minSample,
    filters: { scope: input.scope, niche: input.niche ?? null, channels: input.channels ?? [], days },
    options: dataset.options,
    counts: dataset.counts,
    disclaimer: TIMING_DISCLAIMER,
    method: TIMING_METHOD_NOTE,
  };
}
