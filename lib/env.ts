function intEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw || raw.trim() === "") return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

function flag(name: string, fallback = false): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  return raw.trim().toLowerCase() === "true";
}

export type AppConfig = {
  openaiKey: string;
  openaiBaseUrl: string;
  openaiModel: string;
  discordWebhook: string;
  telegramToken: string;
  telegramChatId: string;
  xBearer: string;
  trendGeo: string;
  cronSchedule: string;
  enableInProcessCron: boolean;
  runOnWorkerStart: boolean;
  alertScoreThreshold: number;
  titleScoreThreshold: number;
  rumbleMinDelayMs: number;
  rumbleMaxDelayMs: number;
  rumbleConcurrency: number;
  rumbleMaxKeywords: number;
  rumbleResults: number;
  rumbleMaxRetries: number;
  scraperProxy: string;
  rumbleHeadless: boolean;
  rumbleBrowserChannel: string;
  minVelocity: number;
  visionModel: string;
  elevenLabsKey: string;
  elevenLabsVoiceId: string;
  pexelsKey: string;
  pixabayKey: string;
  renderScoreThreshold: number;
  variantScoreThreshold: number;
  homepageCron: string;
  abCron: string;
  renderCron: string;
  abViewThreshold: number;
  abWindowHours: number;
  smallChannelSubs: number;
  enableStudioSwap: boolean;
  rumbleStorageState: string;
  maxChannels: number;
  competitorCron: string;
  myChannelCron: string;
  competitorSpikeMultiplier: number;
  myChannelUrl: string;
  videoLlmBaseUrl: string;
  videoLlmModel: string;
  videoLlmApiKey: string;
  kokoroUrl: string;
  kokoroCli: string;
  kokoroVoice: string;
  whisperUrl: string;
  whisperCli: string;
  musetalkUrl: string;
  videoAssetsDir: string;
  llmBaseUrl: string;
  llmApiKey: string;
  llmModel: string;
  edgeTtsVoice: string;
  lipsyncUrl: string;
  replicateToken: string;
  syncApiKey: string;
  lipsyncModel: string;
  voiceCloneUrl: string;
  falKey: string;
  avatarReplicateModel: string;
  avatarFalModel: string;
  avatarAnimatorUrl: string;
};

export function getConfig(): AppConfig {
  return {
    openaiKey: process.env.OPENAI_API_KEY?.trim() ?? "",
    openaiBaseUrl: process.env.OPENAI_BASE_URL?.trim() ?? "",
    openaiModel: process.env.OPENAI_MODEL?.trim() || "gpt-4o-mini",
    discordWebhook: process.env.DISCORD_WEBHOOK_URL?.trim() ?? "",
    telegramToken: process.env.TELEGRAM_BOT_TOKEN?.trim() ?? "",
    telegramChatId: process.env.TELEGRAM_CHAT_ID?.trim() ?? "",
    xBearer: process.env.X_BEARER_TOKEN?.trim() ?? "",
    trendGeo: (process.env.TREND_GEO || "US").trim().toUpperCase(),
    cronSchedule: process.env.CRON_SCHEDULE?.trim() || "0 */4 * * *",
    enableInProcessCron: flag("ENABLE_IN_PROCESS_CRON"),
    runOnWorkerStart: flag("RUN_ON_WORKER_START"),
    alertScoreThreshold: intEnv("ALERT_SCORE_THRESHOLD", 80),
    titleScoreThreshold: intEnv("TITLE_SCORE_THRESHOLD", 75),
    rumbleMinDelayMs: intEnv("RUMBLE_MIN_DELAY_MS", 1800),
    rumbleMaxDelayMs: intEnv("RUMBLE_MAX_DELAY_MS", 4200),
    rumbleConcurrency: Math.max(1, intEnv("RUMBLE_CONCURRENCY", 1)),
    rumbleMaxKeywords: Math.max(1, intEnv("RUMBLE_MAX_KEYWORDS", 8)),
    rumbleResults: Math.max(1, intEnv("RUMBLE_RESULTS_PER_KEYWORD", 15)),
    rumbleMaxRetries: Math.max(1, intEnv("RUMBLE_MAX_RETRIES", 3)),
    scraperProxy: process.env.SCRAPER_PROXY?.trim() ?? "",
    rumbleHeadless: flag("RUMBLE_HEADLESS", true),
    rumbleBrowserChannel: process.env.RUMBLE_BROWSER_CHANNEL?.trim() ?? "",
    minVelocity: intEnv("MIN_VELOCITY", 35),
    visionModel: process.env.OPENAI_VISION_MODEL?.trim() || "gpt-4o",
    elevenLabsKey: process.env.ELEVENLABS_API_KEY?.trim() ?? "",
    elevenLabsVoiceId: process.env.ELEVENLABS_VOICE_ID?.trim() || "21m00Tcm4TlvDq8ikWAM",
    pexelsKey: process.env.PEXELS_API_KEY?.trim() ?? "",
    pixabayKey: process.env.PIXABAY_API_KEY?.trim() ?? "",
    renderScoreThreshold: intEnv("RENDER_SCORE_THRESHOLD", 85),
    variantScoreThreshold: intEnv("VARIANT_SCORE_THRESHOLD", 80),
    homepageCron: process.env.HOMEPAGE_CRON?.trim() || "0 */2 * * *",
    abCron: process.env.AB_CRON?.trim() || "*/30 * * * *",
    renderCron: process.env.RENDER_CRON?.trim() || "* * * * *",
    abViewThreshold: intEnv("AB_VIEW_THRESHOLD", 100),
    abWindowHours: intEnv("AB_WINDOW_HOURS", 2),
    smallChannelSubs: intEnv("SMALL_CHANNEL_SUBS", 50000),
    enableStudioSwap: flag("ENABLE_STUDIO_SWAP"),
    rumbleStorageState: process.env.RUMBLE_STORAGE_STATE?.trim() || "./secrets/rumble-storage.json",
    maxChannels: Math.min(3, Math.max(1, intEnv("MAX_CHANNELS", 3))),
    competitorCron: process.env.COMPETITOR_CRON?.trim() || "0 */6 * * *",
    myChannelCron: process.env.MY_CHANNEL_CRON?.trim() || "15 */6 * * *",
    competitorSpikeMultiplier: Number(process.env.COMPETITOR_SPIKE_MULTIPLIER || "2.2") || 2.2,
    myChannelUrl: process.env.MY_CHANNEL_URL?.trim() ?? "",
    videoLlmBaseUrl: process.env.VIDEO_LLM_BASE_URL?.trim() || "http://localhost:11434/v1",
    videoLlmModel: process.env.VIDEO_LLM_MODEL?.trim() || "llama3.2",
    videoLlmApiKey: process.env.VIDEO_LLM_API_KEY?.trim() ?? "",
    kokoroUrl: process.env.KOKORO_URL?.trim() ?? "",
    kokoroCli: process.env.KOKORO_CLI?.trim() ?? "",
    kokoroVoice: process.env.KOKORO_VOICE?.trim() || "af_heart",
    whisperUrl: process.env.WHISPER_URL?.trim() ?? "",
    whisperCli: process.env.WHISPER_CLI?.trim() ?? "",
    musetalkUrl: process.env.MUSETALK_URL?.trim() ?? "",
    videoAssetsDir: process.env.VIDEO_ASSETS_DIR?.trim() ?? "",
    llmBaseUrl:
      process.env.LLM_BASE_URL?.trim() ||
      process.env.VIDEO_LLM_BASE_URL?.trim() ||
      process.env.OPENAI_BASE_URL?.trim() ||
      "",
    llmApiKey:
      process.env.LLM_API_KEY?.trim() ||
      process.env.VIDEO_LLM_API_KEY?.trim() ||
      process.env.OPENAI_API_KEY?.trim() ||
      "",
    llmModel:
      process.env.LLM_MODEL?.trim() ||
      process.env.VIDEO_LLM_MODEL?.trim() ||
      process.env.OPENAI_MODEL?.trim() ||
      "",
    edgeTtsVoice: process.env.EDGE_TTS_VOICE?.trim() || "en-US-ChristopherNeural",
    lipsyncUrl: process.env.LIPSYNC_URL?.trim() || process.env.MUSETALK_URL?.trim() || "",
    replicateToken: process.env.REPLICATE_API_TOKEN?.trim() ?? "",
    syncApiKey: process.env.SYNC_API_KEY?.trim() ?? "",
    lipsyncModel: process.env.LIPSYNC_REPLICATE_MODEL?.trim() || "bytedance/latentsync",
    voiceCloneUrl: process.env.VOICE_CLONE_URL?.trim() ?? "",
    falKey: process.env.FAL_KEY?.trim() ?? "",
    avatarReplicateModel: process.env.AVATAR_REPLICATE_MODEL?.trim() || "bytedance/omni-human",
    avatarFalModel: process.env.AVATAR_FAL_MODEL?.trim() || "fal-ai/bytedance/omnihuman",
    avatarAnimatorUrl: process.env.AVATAR_ANIMATOR_URL?.trim() ?? "",
  };
}
