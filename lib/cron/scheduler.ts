import cron from "node-cron";
import { getConfig } from "@/lib/env";
import { enqueuePipeline } from "@/lib/pipeline/control";
import { processNextJob } from "@/lib/media/assembler";
import { scanHomepage } from "@/lib/scrapers/homepage";
import { scanAllCompetitorsOnWorker, syncMyChannelOnWorker } from "@/lib/scrapers/channel-scanner";
import { checkTrackedVideos } from "@/lib/optimization/ab-rotator";
import { runDueUploads } from "@/lib/tv-news/upload-queue";

let started = false;

export function startScheduler() {
  if (started) return cron.getTasks().values().next().value;
  const config = getConfig();
  if (!cron.validate(config.cronSchedule)) {
    throw new Error(`CRON_SCHEDULE is not a valid cron pattern: ${config.cronSchedule}`);
  }
  const task = cron.schedule(
    config.cronSchedule,
    async () => {
      try {
        const result = await enqueuePipeline("cron");
        if (result.started) {
          console.log(`[info] Cron queued pipeline ${result.runId}.`);
        } else {
          console.log(`[info] Cron skipped: ${result.reason ?? "already running"}.`);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : "cron failed";
        console.error(`[error] Cron failed to queue a run: ${message}`);
      }
    },
    { noOverlap: true, name: "rumble-radar" },
  );
  if (cron.validate(config.homepageCron)) {
    cron.schedule(config.homepageCron, async () => {
      try {
        const result = await scanHomepage((level, message) => console.log(`[${level}] ${message}`));
        console.log(`[info] Homepage scan stored ${result.stored}. ${result.blocked ?? "No block."}`);
      } catch (error) {
        console.error(`[error] Homepage scan failed: ${error instanceof Error ? error.message : "unknown"}`);
      }
    }, { noOverlap: true, name: "rumble-homepage" });
  }
  if (cron.validate(config.abCron)) {
    cron.schedule(config.abCron, async () => {
      try {
        const result = await checkTrackedVideos();
        console.log(`[info] A/B check looked at ${result.checked} videos. Alerts ${result.alerts}. ${result.blocked ?? ""}`);
      } catch (error) {
        console.error(`[error] A/B check failed: ${error instanceof Error ? error.message : "unknown"}`);
      }
    }, { noOverlap: true, name: "rumble-ab" });
  }
  if (cron.validate(config.renderCron)) {
    cron.schedule(config.renderCron, async () => {
      try {
        const jobId = await processNextJob();
        if (jobId) console.log(`[info] Rendered job ${jobId}.`);
      } catch (error) {
        console.error(`[error] Render queue failed: ${error instanceof Error ? error.message : "unknown"}`);
      }
    }, { noOverlap: true, name: "rumble-render" });
  }
  if (cron.validate(config.competitorCron)) {
    cron.schedule(config.competitorCron, async () => {
      try {
        const result = await scanAllCompetitorsOnWorker();
        console.log(`[info] Competitor cron scanned ${result.scanned} channels (${result.alertsCreated} alerts). ${result.blocked ?? ""}`);
      } catch (error) {
        console.error(`[error] Competitor cron failed: ${error instanceof Error ? error.message : "unknown"}`);
      }
    }, { noOverlap: true, name: "rumble-competitors" });
  }
  if (cron.validate(config.myChannelCron)) {
    cron.schedule(config.myChannelCron, async () => {
      try {
        const result = await syncMyChannelOnWorker();
        console.log(`[info] My Channel cron synced ${result.videoCount} videos. ${result.blocked ?? ""}`);
      } catch {
        // Skip silently when My Channel URL has not been configured yet
      }
    }, { noOverlap: true, name: "rumble-my-channel" });
  }
  cron.schedule(
    "* * * * *",
    async () => {
      try {
        const count = await runDueUploads();
        if (count > 0) console.log(`[info] Heartland upload queue finished ${count} job${count === 1 ? "" : "s"}.`);
      } catch (error) {
        console.error(`[error] Heartland upload queue failed: ${error instanceof Error ? error.message : "unknown"}`);
      }
    },
    { noOverlap: true, name: "heartland-upload" },
  );
  started = true;
  const next = task.getNextRun();
  console.log(`[info] Scheduler armed (${config.cronSchedule}). Next run ${next ? next.toISOString() : "unscheduled"}.`);
  return task;
}
