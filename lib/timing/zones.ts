// Pure time-zone helpers for the Best Upload Time feature.
// Everything is stored and bucketed in UTC ("UTC hour-of-week" slots 0..167,
// slot = utcDay * 24 + utcHour, utcDay 0 = Sunday). These helpers only change
// how a slot is labelled for a viewer in another zone. Safe to import on the client.

export const DEFAULT_DISPLAY_ZONES = ["Asia/Kolkata", "America/New_York"] as const;

export const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const ZONE_ABBREV: Record<string, string> = {
  "Asia/Kolkata": "IST",
  "Asia/Calcutta": "IST",
  "America/New_York": "ET",
  "America/Chicago": "CT",
  "America/Denver": "MT",
  "America/Los_Angeles": "PT",
  "Europe/London": "UK",
  UTC: "UTC",
  "Etc/UTC": "UTC",
};

export function isValidTimeZone(zone: string): boolean {
  if (!zone) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** Parse a comma-separated list such as "Asia/Kolkata,America/New_York". Invalid zones are dropped. */
export function parseDisplayZones(raw: string | null | undefined): string[] {
  const zones = (raw ?? "")
    .split(",")
    .map((z) => z.trim())
    .filter((z) => z && isValidTimeZone(z));
  const unique = [...new Set(zones)];
  return unique.length > 0 ? unique : [...DEFAULT_DISPLAY_ZONES];
}

export function zoneAbbrev(zone: string, at = new Date()): string {
  if (ZONE_ABBREV[zone]) return ZONE_ABBREV[zone];
  try {
    const part = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "short" })
      .formatToParts(at)
      .find((p) => p.type === "timeZoneName");
    return part?.value ?? zone;
  } catch {
    return zone;
  }
}

export function slotOf(date: Date): number {
  return date.getUTCDay() * 24 + date.getUTCHours();
}

/** Next instant (on or after `now`, minute 0) that falls in the given UTC slot. */
export function nextOccurrence(slot: number, now = new Date()): Date {
  const day = Math.floor(slot / 24) % 7;
  const hour = slot % 24;
  const base = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour, 0, 0, 0));
  let diff = (day - base.getUTCDay() + 7) % 7;
  if (diff === 0 && base.getTime() < now.getTime() - 60 * 60 * 1000) diff = 7;
  return new Date(base.getTime() + diff * 24 * 60 * 60 * 1000);
}

export type LocalSlot = {
  day: number; // 0 = Sunday, in the target zone
  hour: number; // 0..23 in the target zone
  minute: number; // 0 or 30 (or 45) for half-hour zones such as IST
  label: string; // "Tue 8:30 PM"
  zone: string;
  abbrev: string;
};

export function slotInZone(slot: number, zone: string, now = new Date()): LocalSlot {
  const at = nextOccurrence(slot, now);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const weekday = get("weekday");
  const hour = Number(get("hour")) % 24;
  const minute = Number(get("minute"));
  const day = Math.max(0, DAY_SHORT.indexOf(weekday as (typeof DAY_SHORT)[number]));
  return { day, hour, minute, label: `${weekday} ${formatClock(hour, minute)}`, zone, abbrev: zoneAbbrev(zone, at) };
}

export function formatClock(hour: number, minute: number): string {
  const suffix = hour >= 12 ? "PM" : "AM";
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}:${String(minute).padStart(2, "0")} ${suffix}`;
}

/** "Tue 8:30 PM IST (10:00 AM ET)". The second zone drops the weekday when it is the same day. */
export function formatSlotLabel(slot: number, zones: string[], now = new Date()): string {
  const list = zones.length > 0 ? zones : [...DEFAULT_DISPLAY_ZONES];
  const [first, ...rest] = list.map((z) => slotInZone(slot, z, now));
  const extra = rest.map((s) => (s.day === first.day ? `${formatClock(s.hour, s.minute)} ${s.abbrev}` : `${s.label} ${s.abbrev}`));
  return extra.length ? `${first.label} ${first.abbrev} (${extra.join(", ")})` : `${first.label} ${first.abbrev}`;
}

export type ZoneGridCell<T> = { slot: number; local: LocalSlot; value: T };

/** Re-arrange 168 UTC slots into a 7 x 24 grid (rows = local weekday, cols = local hour). */
export function projectToZone<T>(values: Array<{ slot: number; value: T }>, zone: string, now = new Date()): Array<Array<ZoneGridCell<T> | null>> {
  const grid: Array<Array<ZoneGridCell<T> | null>> = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => null));
  for (const item of values) {
    const local = slotInZone(item.slot, zone, now);
    if (!grid[local.day][local.hour]) grid[local.day][local.hour] = { slot: item.slot, local, value: item.value };
  }
  return grid;
}
