import { getConfig } from "@/lib/env";
import { postDiscord, type AlertNiche } from "@/lib/alerts/discord";
import { postTelegram } from "@/lib/alerts/telegram";

export type AlertLogger = (level: "info" | "warn" | "error", message: string) => Promise<void> | void;

export async function notifyNiche(niche: AlertNiche, log: AlertLogger): Promise<boolean> {
  const config = getConfig();
  let sent = false;
  if (config.discordWebhook) {
    try {
      await postDiscord(config.discordWebhook, niche);
      sent = true;
      await log("info", `Discord alert sent for "${niche.keyword}".`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "request failed";
      await log("warn", `Discord alert failed for "${niche.keyword}": ${message}`);
    }
  }
  if (config.telegramToken && config.telegramChatId) {
    try {
      await postTelegram(config.telegramToken, config.telegramChatId, niche);
      sent = true;
      await log("info", `Telegram alert sent for "${niche.keyword}".`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "request failed";
      await log("warn", `Telegram alert failed for "${niche.keyword}": ${message}`);
    }
  }
  return sent;
}

export function alertsConfigured(): boolean {
  const config = getConfig();
  return Boolean(config.discordWebhook || (config.telegramToken && config.telegramChatId));
}
