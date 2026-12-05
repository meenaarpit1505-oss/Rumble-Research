import { prisma } from "@/lib/db";
import { getConfig } from "@/lib/env";
import { postDiscord, postDiscordPayload, type AlertNiche } from "@/lib/alerts/discord";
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
  await prisma.alertItem
    .create({
      data: {
        type: "niche_hot",
        severity: "success",
        title: `Hot niche (${Math.round(niche.opportunityScore)}): ${niche.keyword}`,
        message: `${niche.category} · ${niche.cpmTier} CPM (${niche.cpmMultiplier.toFixed(1)}x) · ${niche.saturation24h} in 24h`,
        url: `https://rumble.com/search/video?q=${encodeURIComponent(niche.keyword)}`,
        notifiedExternal: sent,
      },
    })
    .catch(() => undefined);
  return sent;
}

export async function createAndDispatchAlert(input: {
  type: "competitor_upload" | "competitor_spike" | "niche_hot" | "ab_miss" | "my_channel";
  severity?: "info" | "success" | "warning";
  title: string;
  message: string;
  url?: string | null;
  channelName?: string | null;
  metadata?: unknown;
}): Promise<{ id: string; notifiedExternal: boolean }> {
  const config = getConfig();
  let notifiedExternal = false;

  if (config.discordWebhook) {
    try {
      await postDiscordPayload(config.discordWebhook, {
        embeds: [
          {
            title: input.title.slice(0, 250),
            url: input.url || undefined,
            description: input.message.slice(0, 2000),
            color:
              input.severity === "success"
                ? 0x85c742
                : input.severity === "warning"
                  ? 0xf5c451
                  : 0x38bdf8,
            footer: { text: input.channelName ? `Rumble Radar · ${input.channelName}` : "Rumble Radar" },
            timestamp: new Date().toISOString(),
          },
        ],
      });
      notifiedExternal = true;
    } catch {
      // keep in-app alert even if external webhook fails
    }
  }

  if (config.telegramToken && config.telegramChatId && /^\d+:[A-Za-z0-9_-]+$/.test(config.telegramToken)) {
    try {
      const endpoint = `https://api.telegram.org/bot${config.telegramToken}/sendMessage`;
      const text = [
        `<b>${input.title.replace(/[<>&]/g, "")}</b>`,
        input.message.replace(/[<>&]/g, ""),
        input.url ?? "",
      ]
        .filter(Boolean)
        .join("\n");
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: config.telegramChatId,
          text,
          parse_mode: "HTML",
          disable_web_page_preview: true,
        }),
        signal: AbortSignal.timeout(12_000),
      });
      if (res.ok) notifiedExternal = true;
    } catch {
      // ignore telegram errors
    }
  }

  const record = await prisma.alertItem.create({
    data: {
      type: input.type,
      severity: input.severity ?? "info",
      title: input.title,
      message: input.message,
      url: input.url ?? null,
      channelName: input.channelName ?? null,
      notifiedExternal,
      metadata: input.metadata ? JSON.stringify(input.metadata) : null,
    },
  });

  return { id: record.id, notifiedExternal };
}

export function alertsConfigured(): boolean {
  const config = getConfig();
  return Boolean(config.discordWebhook || (config.telegramToken && config.telegramChatId));
}
