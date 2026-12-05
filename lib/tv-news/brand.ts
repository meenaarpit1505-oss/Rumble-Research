export const CHANNEL_NAME = "HEARTLAND REPORT";
export const ANCHOR_NAME = "Arpit Meena";
export const ANCHOR_STRAP = "Arpit Meena | Heartland Report";
export const FOLLOW_LINE = "FOLLOW ON RUMBLE";

export const STUDIO_PRESETS = ["heartland-prime", "heartland-night", "heartland-desk"] as const;
export type StudioPresetId = (typeof STUDIO_PRESETS)[number];

export type StudioBrand = {
  id: StudioPresetId;
  label: string;
  description: string;
  wall: string;
  wallHex: string;
  wall2: string;
  gold: string;
  accent: string;
  desk: string;
  deskHex: string;
  ink: string;
  muted: string;
  danger: string;
  ticker: string;
};

export const BRANDS: Record<StudioPresetId, StudioBrand> = {
  "heartland-prime": {
    id: "heartland-prime",
    label: "Heartland Prime",
    description: "Navy and gold. Skyline video wall, evening key light.",
    wall: "#071426",
    wallHex: "0x071426",
    wall2: "#16365f",
    gold: "#d4a24c",
    accent: "#d4a24c",
    desk: "#24180f",
    deskHex: "0x24180f",
    ink: "#f7f1e4",
    muted: "#c9b89a",
    danger: "#c81d25",
    ticker: "#06101c",
  },
  "heartland-night": {
    id: "heartland-night",
    label: "Heartland Night",
    description: "Dark red and black. Breaking-news set.",
    wall: "#140206",
    wallHex: "0x140206",
    wall2: "#4a0c14",
    gold: "#e8c872",
    accent: "#e10600",
    desk: "#0c0c0c",
    deskHex: "0x0c0c0c",
    ink: "#fff6f4",
    muted: "#e7c3c0",
    danger: "#ff2a2a",
    ticker: "#1a0508",
  },
  "heartland-desk": {
    id: "heartland-desk",
    label: "Heartland Desk",
    description: "Warm podcast studio. Wood desk, posters, red Coming Up tag.",
    wall: "#3a2a22",
    wallHex: "0x3a2a22",
    wall2: "#6a4636",
    gold: "#e0b15a",
    accent: "#d3121a",
    desk: "#6b4228",
    deskHex: "0x6b4228",
    ink: "#fff8ef",
    muted: "#f0d7bd",
    danger: "#d3121a",
    ticker: "#2a1a12",
  },
};

export function isStudioPreset(value: string): value is StudioPresetId {
  return (STUDIO_PRESETS as readonly string[]).includes(value);
}

export function brandFor(preset: string | null | undefined): StudioBrand {
  if (preset && isStudioPreset(preset)) return BRANDS[preset];
  return BRANDS["heartland-prime"];
}
