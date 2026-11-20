# Deploy the dashboard on Vercel and the worker on Railway

The Next.js app is the desk people open in a browser. It reads and writes Postgres and forwards heavy work to the worker. The worker is a long-running container: Playwright, ffmpeg, cron, the render queue, and the files. Both services use one Railway Postgres database.

You do the account clicks below. The repo already contains `Dockerfile`, `railway.json`, `railway.toml`, `vercel.json`, and `prisma/migrations`. `railway.json` and `railway.toml` describe the same worker settings. If Railway complains that both are present, keep `railway.json`.

## 1. Create the Railway project

1. Create a Railway project and add a **Postgres** database.
2. Add a second service from this Git repo. Railway reads `railway.json` and builds `Dockerfile`.
3. On the worker service, add a **volume** mounted at `/data`. Rendered files live in `/data/renders`. Without the volume, files disappear on the next deploy.
4. Generate a public domain for the worker. Copy the `https://…up.railway.app` URL.
5. Copy `DATABASE_URL` from the Postgres service into the worker service. Use the reference Railway offers (`${{Postgres.DATABASE_URL}}`) so the password stays in Railway.

Build command is the Dockerfile. Start command is `npm run worker`. The container listens on `PORT` (Railway sets this) and answers `GET /health` with no token.

## 2. Create the Vercel project

1. Import the same Git repo at [vercel.com/new](https://vercel.com/new). Framework preset: Next.js. Root directory: the repo root.
2. Vercel uses `vercel.json`, which skips the Playwright browser download during install. Do not override the install command unless you keep `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`.
3. Do not add a cron on Vercel. Schedules run in the worker.

## 3. Environment variables

Generate one long random string and use it as `WORKER_API_TOKEN` on **both** services. Generate a separate password for `DASHBOARD_PASSWORD`.

### Vercel (dashboard)

| Variable | Required | What it is |
| --- | --- | --- |
| `DATABASE_URL` | yes | Railway Postgres URL |
| `WORKER_URL` | yes | Public worker URL, no trailing path. Example: `https://worker-production.up.railway.app` |
| `WORKER_API_TOKEN` | yes | Same secret as the worker |
| `DASHBOARD_PASSWORD` | yes | Password for the sign-in page. If this is empty in production the site returns 503 |
| `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD` | yes | `1`. Already applied by `vercel.json` during install |

The dashboard does not need OpenAI, ElevenLabs, Pexels, Discord, or proxy keys. Those belong on the worker. Leave `ENABLE_IN_PROCESS_CRON` unset or `false`.

### Railway worker

| Variable | Required | What it is |
| --- | --- | --- |
| `DATABASE_URL` | yes | Same Railway Postgres URL |
| `WORKER_API_TOKEN` | yes | Same secret as Vercel |
| `RENDERS_DIR` | yes | `/data/renders` |
| `PORT` | automatic | Railway sets this. The process listens on it |
| `OPENAI_API_KEY` | no | Titles, vision, and photo thumbnails. Empty uses the local writer and a text card |
| `OPENAI_BASE_URL` | no | Default `https://api.openai.com/v1` |
| `OPENAI_MODEL` | no | Default `gpt-4o-mini` |
| `OPENAI_VISION_MODEL` | no | Default `gpt-4o` |
| `ELEVENLABS_API_KEY` | no | Spoken voice. Empty writes silence |
| `ELEVENLABS_VOICE_ID` | no | Default `21m00Tcm4TlvDq8ikWAM` |
| `PEXELS_API_KEY` | no | Stock B-roll |
| `PIXABAY_API_KEY` | no | Backup stock B-roll |
| `DISCORD_WEBHOOK_URL` | no | Score and A/B alerts |
| `TELEGRAM_BOT_TOKEN` | no | Optional alert channel. Needs the chat id too |
| `TELEGRAM_CHAT_ID` | no | Optional alert channel |
| `X_BEARER_TOKEN` | no | Read-only recent posts for draft replies. Nothing is posted |
| `TREND_GEO` | no | Default `US` |
| `CRON_SCHEDULE` | no | Pipeline. Default `0 */4 * * *` |
| `HOMEPAGE_CRON` | no | Default `0 */2 * * *` |
| `AB_CRON` | no | Default `*/30 * * * *` |
| `RENDER_CRON` | no | Default `* * * * *` |
| `COMPETITOR_CRON` | no | Competitor channel snapshots. Default `0 */6 * * *` (every 6h) |
| `MY_CHANNEL_CRON` | no | My Channel stats sync. Default `15 */6 * * *` (every 6h) |
| `COMPETITOR_SPIKE_MULTIPLIER` | no | Outlier spike alert multiplier vs channel avg views. Default `2.2` |
| `MY_CHANNEL_URL` | no | Optional default Rumble URL for `/my-channel` (can also be saved in UI) |
| `VIDEO_ASSETS_DIR` | no | Optional directory for `/video-generator` uploads & renders (defaults to `RENDERS_DIR`) |
| `VIDEO_LLM_BASE_URL` | no | Local OpenAI-compatible LLM endpoint for `/video-generator` AI Director. Default `http://localhost:11434/v1` (Ollama). Falls back to deterministic local storyboarder when unreachable |
| `VIDEO_LLM_MODEL` | no | Model ID for `/video-generator` AI Director. Default `llama3.2` |
| `VIDEO_LLM_API_KEY` | no | Optional API key if your OpenAI-compatible endpoint requires one |
| `KOKORO_URL` | no | Optional HTTP URL for local Kokoro TTS (e.g. `http://127.0.0.1:8090` via `/services/video-bridge`). Falls back to local WAV cadence generator |
| `KOKORO_CLI` | no | Optional CLI binary path for Kokoro TTS |
| `KOKORO_VOICE` | no | Default `af_heart` |
| `WHISPER_URL` | no | Optional HTTP URL for local Whisper word-timestamp extraction (`http://127.0.0.1:8090`). Falls back to speaking-rate estimator |
| `WHISPER_CLI` | no | Optional CLI binary path for `whisper.cpp` / `faster-whisper` |
| `MUSETALK_URL` | no | Optional HTTP URL for local MuseTalk portrait lip-sync (`http://127.0.0.1:8090`). Falls back to portrait talking-glow animation or `ffmpeg` chromakey |
| `RUN_ON_WORKER_START` | no | `true` runs one pipeline after boot. Default off |
| `ALERT_SCORE_THRESHOLD` | no | Default `80` |
| `TITLE_SCORE_THRESHOLD` | no | Default `75` |
| `VARIANT_SCORE_THRESHOLD` | no | Default `80` |
| `RENDER_SCORE_THRESHOLD` | no | Default `85` |
| `MIN_VELOCITY` | no | Default `35` |
| `RUMBLE_MIN_DELAY_MS` | no | Default `1800` |
| `RUMBLE_MAX_DELAY_MS` | no | Default `4200` |
| `RUMBLE_CONCURRENCY` | no | Keep at `1` |
| `RUMBLE_MAX_KEYWORDS` | no | Default `8` |
| `RUMBLE_RESULTS_PER_KEYWORD` | no | Default `15` |
| `RUMBLE_MAX_RETRIES` | no | Default `3` |
| `RUMBLE_HEADLESS` | no | `true` on Railway. A visible browser needs a desktop, which a container does not have |
| `RUMBLE_BROWSER_CHANNEL` | no | Leave empty. The image uses Playwright Chromium |
| `RUMBLE_PROFILE_DIR` | no | Optional profile folder on the volume, for example `/data/rumble-profile` |
| `RUMBLE_STORAGE_STATE` | no | Session file from `npm run rumble:login`. Upload it to the volume if you have one |
| `SCRAPER_PROXY` | no | Residential proxy URL. A Railway IP is often blocked by Rumble |
| `SCRAPER_PROXIES` | no | Comma-separated backup proxies |
| `AB_VIEW_THRESHOLD` | no | Default `100` |
| `AB_WINDOW_HOURS` | no | Default `2` |
| `SMALL_CHANNEL_SUBS` | no | Default `50000` |
| `MAX_CHANNELS` | no | Default `3` |
| `ENABLE_STUDIO_SWAP` | no | Leave `false` until a saved Rumble session is on the volume |
| `S3_ENDPOINT` | no | S3-compatible endpoint. For R2: `https://<accountid>.r2.cloudflarestorage.com` |
| `S3_REGION` | no | `auto` for R2 |
| `S3_BUCKET` | no | Bucket name |
| `S3_ACCESS_KEY_ID` | no | Access key |
| `S3_SECRET_ACCESS_KEY` | no | Secret key |
| `S3_PUBLIC_BASE_URL` | no | Public or CDN base, no trailing slash. When set, the desk links here instead of streaming through Vercel |

`S3_*` is optional. With none of them set, files stay on the Railway volume and the dashboard streams them through `/api/media`. A public bucket URL is the better path for full videos, because a Vercel function is a poor place to download a long MP4.

## 4. What happens on boot

The worker runs `prisma migrate deploy`, creates `RENDERS_DIR`, opens the HTTP API, then arms cron. You do not run a migration by hand unless you want to apply it before the first deploy:

```bash
DATABASE_URL="postgresql://…" npx prisma migrate deploy
```

## 5. Check that it is wired

1. Open `https://<worker>/health`. You should see `{"ok":true}`.
2. `GET /v1/status` without a token returns 401. With `Authorization: Bearer <WORKER_API_TOKEN>` it returns the latest pipeline row.
3. Open the Vercel URL. Sign in with `DASHBOARD_PASSWORD`.
4. Setup should show the worker, ffmpeg, Playwright, and Postgres as ready.
5. Run pipeline now. The desk returns immediately. The worker logs the scan. Status comes back from Postgres.

X copy stays a draft. The worker never posts it.

## 6. Local equivalent

```bash
docker run --name rumble-postgres -e POSTGRES_USER=radar -e POSTGRES_PASSWORD=radar -e POSTGRES_DB=radar -p 54329:5432 -d postgres:16
cp .env.example .env
npm install
npm run worker
npm run dev
```

`WORKER_URL` in `.env.example` is `http://127.0.0.1:8080`. The dashboard uses that. Set `DASHBOARD_PASSWORD` when you want the sign-in page locally. While it is empty, `next dev` stays open.

To build the same image Railway builds:

```bash
docker build -t rumble-radar-worker .
docker run --rm -p 8080:8080 \
  -e DATABASE_URL="postgresql://radar:radar@host.docker.internal:54329/radar" \
  -e WORKER_API_TOKEN="change-me" \
  -e RENDERS_DIR=/data/renders \
  --add-host=host.docker.internal:host-gateway \
  rumble-radar-worker
```

On Linux, `host.docker.internal` needs the `--add-host` flag above. The container cannot see `127.0.0.1` on your machine.

## 7. Things you still do by hand

- Create the Railway project, Postgres plugin, worker service, volume at `/data`, and public worker domain.
- Create the Vercel project and paste the env vars.
- Add a residential proxy if Rumble shows a check page from Railway's network.
- Run `npm run rumble:login` on a computer with a screen if you want a saved session, then copy that file onto the volume.
- Upload finished videos to Rumble yourself. Paste the public URL back into Start here.
