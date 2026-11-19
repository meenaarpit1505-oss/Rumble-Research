export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.ENABLE_IN_PROCESS_CRON === "true") {
    console.warn("[warn] ENABLE_IN_PROCESS_CRON is ignored. Run npm run worker so Playwright and ffmpeg stay off the dashboard.");
  }
}
