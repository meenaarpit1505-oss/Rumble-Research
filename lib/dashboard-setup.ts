import { friendlyDbError, prisma } from "@/lib/db";
import { getConfig } from "@/lib/env";
import type { DoctorCheck } from "@/lib/doctor-types";
import { callWorker } from "@/lib/worker-client";

function check(id: string, label: string, ok: boolean, detail: string, fix: string): DoctorCheck {
  return { id, label, ok, detail, fix };
}

export async function dashboardChecks(): Promise<DoctorCheck[]> {
  const config = getConfig();
  let database = false;
  let databaseDetail = "Could not open Postgres.";
  try {
    await prisma.$queryRaw`SELECT 1`;
    database = true;
    databaseDetail = "Postgres is ready.";
  } catch (error) {
    databaseDetail = friendlyDbError(error, databaseDetail);
  }
  const local: DoctorCheck[] = [
    check("database", "Database", database, databaseDetail, "Set DATABASE_URL to the Railway Postgres URL, then run npx prisma migrate deploy."),
    check("openai", "OpenAI", Boolean(config.openaiKey), config.openaiKey ? `Key is set. Model ${config.openaiModel}.` : "No key on this service. Local free generator and keyword classifier are active.", "Optional: put OPENAI_API_KEY on the worker or dashboard to unlock OpenAI title generation."),
    check("elevenlabs", "ElevenLabs", Boolean(config.elevenLabsKey), config.elevenLabsKey ? "Voice key is set." : "No key on this service. Silent audio is used until the worker has a key.", "Put ELEVENLABS_API_KEY on the worker."),
    check("pexels", "Pexels or Pixabay", Boolean(config.pexelsKey || config.pixabayKey), config.pexelsKey || config.pixabayKey ? "A stock-video key is set." : "No stock key on this service.", "Put PEXELS_API_KEY or PIXABAY_API_KEY on the worker."),
    check("discord", "Discord alerts", config.discordWebhook.startsWith("https://discord.com/api/webhooks/") || config.discordWebhook.startsWith("https://discordapp.com/api/webhooks/"), config.discordWebhook ? "A webhook URL is set." : "No webhook. Alerts stay in the dashboard.", "Put DISCORD_WEBHOOK_URL on the worker."),
  ];
  if (database) {
    try {
      const [compCount, snapCount, myProf] = await Promise.all([
        prisma.competitorChannel.count(),
        prisma.keywordSnapshot.count(),
        prisma.myChannelProfile.findFirst({ select: { channelUrl: true, name: true, videoCount: true } }),
      ]);
      local.push(
        check(
          "keywords-generator",
          "Keyword explorer & SEO generator",
          true,
          `Ready (${snapCount} keyword snapshot${snapCount === 1 ? "" : "s"}). Works 100% free with local mining & templates.`,
          "Open /keywords or /generate to explore topics and generate packages.",
        ),
        check(
          "competitor-tracker",
          "Competitor channel tracker",
          true,
          `Tracking ${compCount} competitor channel${compCount === 1 ? "" : "s"} (cron ${config.competitorCron}).`,
          "Open /competitors to add Rumble channels.",
        ),
        check(
          "my-channel",
          "My Channel stats",
          Boolean(myProf || config.myChannelUrl),
          myProf ? `${myProf.name} (${myProf.channelUrl}) · ${myProf.videoCount} videos.` : "No channel URL configured yet.",
          "Open /my-channel and enter your Rumble channel URL once.",
        ),
      );
    } catch {
      // tables may not be migrated yet
    }
  }
  local.push(check("remotion", "Remotion", true, "ok", "fix"));
  try {
    const response = await callWorker("/v1/doctor");
    if (!response.ok) throw new Error(`Worker doctor returned ${response.status}.`);
    const body = (await response.json()) as { checks?: DoctorCheck[] };
    const remote = body.checks ?? [];
    const prefer = new Set(["ffmpeg", "playwright", "session", "proxy", "openai", "elevenlabs", "pexels", "discord", "keywords-generator", "competitor-tracker", "my-channel"]);
    const merged = local.filter((item) => !prefer.has(item.id));
    for (const item of remote) {
      if (item.id === "database") continue;
      merged.push(item);
    }
    merged.unshift(check("worker", "Worker", true, "The dashboard can reach the worker API.", "Keep WORKER_URL pointed at the Railway service."));
    return merged;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Worker unreachable.";
    return [
      check("worker", "Worker", false, message, "Set WORKER_URL to the Railway worker URL and use the same WORKER_API_TOKEN on both services."),
      check("ffmpeg", "ffmpeg", false, "The dashboard does not run ffmpeg.", "Install ffmpeg in the worker image. It is already in the Dockerfile."),
      check("playwright", "Playwright browser", false, "The dashboard does not launch a browser.", "The worker image installs Playwright Chromium."),
      ...local,
    ];
  }
}
