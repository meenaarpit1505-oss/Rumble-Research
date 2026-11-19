import { formatCompact, formatRatio } from "@/lib/utils";

export type AlertNiche = {
  keyword: string;
  category: string;
  cpmTier: string;
  cpmMultiplier: number;
  opportunityScore: number;
  velocity: number;
  saturation24h: number;
  maxOutlierRatio: number;
  reasoning: string;
  titles: string[];
  thumbnailBrief: string | null;
};

export function rumbleSearchUrl(keyword: string): string {
  return `https://rumble.com/search/video?q=${encodeURIComponent(keyword)}`;
}

function clip(value: string, max: number): string {
  const clean = value.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1)}…`;
}

export function buildDiscordPayload(niche: AlertNiche): { embeds: Array<Record<string, unknown>> } {
  const titles = niche.titles.length
    ? niche.titles.map((title, index) => `${index + 1}. ${title}`).join("\n")
    : "No titles generated for this run.";
  const fields: Array<{ name: string; value: string; inline?: boolean }> = [
    { name: "Opportunity", value: String(Math.round(niche.opportunityScore)), inline: true },
    { name: "CPM", value: `${niche.cpmTier} (${niche.cpmMultiplier.toFixed(1)}x)`, inline: true },
    { name: "Category", value: niche.category, inline: true },
    { name: "Velocity", value: String(Math.round(niche.velocity)), inline: true },
    { name: "24h saturation", value: String(niche.saturation24h), inline: true },
    { name: "Peak outlier", value: formatRatio(niche.maxOutlierRatio), inline: true },
    { name: "Titles", value: clip(titles, 1024) },
  ];
  if (niche.thumbnailBrief) {
    fields.push({ name: "Thumbnail", value: clip(niche.thumbnailBrief, 1024) });
  }
  return {
    embeds: [
      {
        title: clip(`Rumble niche: ${niche.keyword}`, 256),
        url: rumbleSearchUrl(niche.keyword),
        description: clip(niche.reasoning, 4000),
        color: niche.opportunityScore >= 90 ? 0x85c742 : 0xf5c451,
        fields,
        footer: { text: "Rumble Radar" },
        timestamp: new Date().toISOString(),
      },
    ],
  };
}

export async function postDiscordPayload(webhookUrl: string, payload: unknown): Promise<void> {
  let url: URL;
  try {
    url = new URL(webhookUrl);
  } catch {
    throw new Error("Discord webhook URL is invalid.");
  }
  if (url.protocol !== "https:") throw new Error("Discord webhook URL must be https.");
  const response = await fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Discord responded with HTTP ${response.status}.`);
}

export async function postDiscord(webhookUrl: string, niche: AlertNiche): Promise<void> {
  await postDiscordPayload(webhookUrl, buildDiscordPayload(niche));
}

export function formatCompactViews(value: number): string {
  return formatCompact(value);
}
