import { formatRatio } from "@/lib/utils";
import { rumbleSearchUrl, type AlertNiche } from "@/lib/alerts/discord";

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function buildTelegramMessage(niche: AlertNiche): string {
  const titles = niche.titles.length
    ? niche.titles.map((title, index) => `${index + 1}. ${escapeHtml(title)}`).join("\n")
    : "No titles generated.";
  const lines = [
    `<b>Rumble niche: ${escapeHtml(niche.keyword)}</b>`,
    `Score ${Math.round(niche.opportunityScore)} · ${escapeHtml(niche.cpmTier)} CPM ${niche.cpmMultiplier.toFixed(1)}x · ${escapeHtml(niche.category)}`,
    `Velocity ${Math.round(niche.velocity)} · 24h saturation ${niche.saturation24h} · peak outlier ${formatRatio(niche.maxOutlierRatio)}`,
    escapeHtml(niche.reasoning),
    "",
    titles,
    "",
    rumbleSearchUrl(niche.keyword),
  ];
  const text = lines.join("\n");
  return text.length > 3900 ? `${text.slice(0, 3899)}…` : text;
}

export async function postTelegram(token: string, chatId: string, niche: AlertNiche): Promise<void> {
  if (!/^\d+:[A-Za-z0-9_-]+$/.test(token)) {
    throw new Error("Telegram bot token is not in the expected format.");
  }
  const endpoint = `https://api.telegram.org/bot${token}/sendMessage`;
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: buildTelegramMessage(niche),
      parse_mode: "HTML",
      disable_web_page_preview: true,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    throw new Error(`Telegram responded with HTTP ${response.status}.`);
  }
}
