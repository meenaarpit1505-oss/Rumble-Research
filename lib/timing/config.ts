import { parseDisplayZones } from "@/lib/timing/zones";

/** TIMING_DISPLAY_ZONES, e.g. "Asia/Kolkata,America/New_York". The first zone is the default view. */
export function timingDisplayZones(): string[] {
  return parseDisplayZones(process.env.TIMING_DISPLAY_ZONES);
}
