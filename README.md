# Rumble Radar

Find a niche, explore keywords, generate Rumble SEO packages, track competitors, monitor your own channel stats, record a commentary, and upload it. Every feature works 100% free out of the box using public Rumble pages, free RSS feeds (Google Trends + news desks), and the local template/mining engine. Missing API keys do not crash anything. They turn off the extra features and say so on the Setup page.

## Pages in the VidIQ-for-Rumble suite

- **`/` (Research Desk)**: High-CPM niche discovery board, live pipeline logs, and the Growth Desk (render queue, X drafts, A/B watchdog, homepage visual patterns).
- **`/keywords` (Keyword & Trending Topic Explorer)**: Type any keyword for a Rumble-specific read (result count, competition level, top & recent videos with upload age, 24h saturation, views/followers outlier ratio, related keywords mined from competing titles, and Opportunity Score), plus a Trending Topics overlay (Google Trends + News RSS + optional X) and saved keywords watchlist with Postgres snapshot history charts.
- **`/generate` (Title, Description & Tag Generator)**: Input a topic, keyword, draft title, or Rumble video URL. Outputs 10 title options (with CTR score and character count), a full SEO description (hook, summary, timestamps placeholder, hashtags), and 15–25 tags scored by frequency and performance in current Rumble results. Works free locally (or uses `OPENAI_API_KEY` if set), with one-click copy buttons and saved history.
- **`/video-generator` (Local-First AI Video Generator)**: Chat-driven split-screen workspace where you paste a script, upload background screenshots/diagrams, and upload a talking avatar (portrait image or `.webm`/`.mp4` green-screen video). Automatically builds a storyboard, synthesizes voiceover & word-level timestamps, previews live at 30fps via `@remotion/player`, and exports a 1920×1080 H.264 MP4 on the worker via `@remotion/renderer`. Includes a one-click **Load Demo Project** mode that previews and exports a real 1080p MP4 immediately with zero Python models, zero LLMs, and no internet.
- **`/competitors` (Competitor Channel Tracking)**: Track any number of Rumble channels (`/c/...` or `/user/...`, no 3-channel cap). Worker cron (`COMPETITOR_CRON`, every 6h by default) snapshots followers, videos, views, and upload times. Shows growth charts, upload cadence, best upload days/hours, top 7d/30d videos, outliers, and in-app + Discord/Telegram alerts for new uploads and view spikes.
- **`/my-channel` (My Channel Stats Dashboard)**: Enter your Rumble channel URL once to auto-import all public videos and track followers/views over time. Includes KPI cards (7d/30d growth), growth charts, sortable per-video table, best-performing topics and upload windows, plain-English recommendations, manual/session Studio metrics (Revenue, CTR, Watch Time), and integration with `PortfolioChannel` / `TrackedVideo`.
- **`/upload-timing` (Best Upload Time)**: see the section below.
- **`/start` (Create & Upload Wizard)** & **`/setup` (Doctor Checklist)**.

### Copyright & Ban-Risk Scanner (`/risk-scanner`)

- Pre-upload (file upload or local path) and post-upload (Rumble URL) audits with a timestamped CRITICAL / WARNING / INFO report, a 0-100 Channel Safety Score, and a fix for every flag. Click a timestamp to jump the preview there.
- Checks: audio fingerprint (ACRCloud / AudD), pHash licensing conflicts vs your other channels, OCR for network logos and stock watermarks, faster-whisper transcript, LLM ToS classifier (any OpenAI-compatible key), PII regex, NudeNet NSFW, profanity density, spam / links, ad-restricted keywords. Missing keys or Python packages show as "skipped".
- Runs on the worker (Postgres-backed queue); heavy ML is a Python sidecar in `scanner-py/`. Setup, scoring and costs: [docs/risk-scanner.md](docs/risk-scanner.md). CLI: `npm run risk:scan -- video.mp4`.

### Best Upload Time (`/upload-timing`)

Rumble does not publish audience-activity data, so this page estimates good upload slots from public video performance the tool already stores: tracked competitor videos, keyword-scan results, and your own channel's videos. Each video is bucketed by the UTC day and hour it was published and compared with its own channel's typical video. When the worker has captured a view snapshot in the first 48 hours, the score is views per hour; otherwise it is total views adjusted for age. A slot needs at least 3 videos (adjustable) to be recommended, and confidence is low/medium/high by sample size and channel diversity. Your own uploads count double once you have 10 or more.

- Shows a 7×24 heatmap (IST by default, with a US Eastern toggle) and the top 3–5 slots, e.g. "Tue 8:30 PM IST (10:00 AM ET)".
- Filters: niche/keyword, competitor set, or "my channel only". A compact "Best time to upload" card also appears on `/my-channel` and next to the `/generate` output.
- Data: competitor, keyword, and my-channel scans on the worker now append rows to `VideoViewSnapshot` (migration `20261124000000_upload_timing`). Videos with only a "3 days ago" label and no exact time are skipped, because their hour is unknown. Demo seed rows are never used.
- `TIMING_DISPLAY_ZONES` (default `Asia/Kolkata,America/New_York`) sets the display zones. `GET /api/timing?scope=all|competitors|keywords|mine&niche=&channels=&minSample=3&days=180` returns the JSON.
- `/setup` shows how much timing data is stored.

## Run on your PC (own database)

This is the default way to run Rumble Radar. Everything stays on your Windows PC, including the database (portable Postgres on port 54329). No Supabase, Vercel or Railway needed.

Needs: Git, Node.js 20+, and ffmpeg (`winget install --id Gyan.FFmpeg -e`). Python 3.10 or 3.11 is optional and only used for voice cloning.

PowerShell 5, from the project folder (`C:\Rumble-Video-tool\Reseach-tool`):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup-windows.ps1
powershell -ExecutionPolicy Bypass -File scripts\start-windows.ps1
```

`scripts\setup-windows.ps1` is safe to run again. In order it:

1. checks `git`, `node` and `ffmpeg` (prints the `winget` command if ffmpeg is missing),
2. `git fetch` and checks out `integration/rumble-radar-complete` (`-Branch <name>` to change, `-SkipGit` to skip; it will not switch branches over uncommitted changes),
3. `npm install`,
4. creates `.env` from `.env.example` if missing, with `DATABASE_URL` pointing at `127.0.0.1:54329`. It only asks for values that are missing, never prints secrets, and generates `WORKER_API_TOKEN` if it is absent. `-NoPrompt` never asks,
5. starts the portable Postgres if it finds it and it is not running (looks under `C:\Rumble-Video-tool`, `C:\pgsql`, `Program Files\PostgreSQL`; or set `$env:PG_BIN` and `$env:PGDATA`). Otherwise it prints instructions,
6. `prisma migrate deploy`, then `prisma generate`,
7. creates `voice-py\.venv` and installs Chatterbox when Python 3.10/3.11 exists (otherwise skipped with a note; `-SkipVoice` to skip),
8. prints how to start everything.

`npx` is broken on some PCs, so the scripts call tools directly as `node node_modules\...`.

`scripts\start-windows.ps1` opens the app (port 38471) and the worker (port 8080) in two windows, then opens <http://localhost:38471>. Add `-Voice` to also start the voice sidecar (port 8095) and `-NoBrowser` to skip the browser. By hand:

```powershell
node node_modules\next\dist\bin\next dev -p 38471
node node_modules\tsx\dist\cli.mjs scripts\worker.ts
```

One-time Rumble sign-in (saves a session, never your password): `node node_modules\tsx\dist\cli.mjs scripts\rumble-login.ts`. Your voice sample, avatar photo, `.env` and `secrets\` are git-ignored and never committed.

## Quick start in 15 minutes

1. Install [Node.js 20 or newer](https://nodejs.org).
2. Install ffmpeg.
   - macOS: `brew install ffmpeg`
   - Windows, in PowerShell: `winget install Gyan.FFmpeg` then close and reopen the terminal
   - Linux: `sudo apt-get install -y ffmpeg`
3. Start Postgres and point `DATABASE_URL` at it. A local container is enough:

```bash
docker run --name rumble-postgres -e POSTGRES_USER=radar -e POSTGRES_PASSWORD=radar -e POSTGRES_DB=radar -p 54329:5432 -d postgres:16
```

4. In this folder, copy `.env.example` to `.env`, then:

```bash
npm install
npm run setup
npm run worker
npm run dev
```

`npm run worker` applies the database migrations, listens on port 8080, and runs the schedules. The dashboard on port 38471 reads Postgres and sends scrape, render, and download requests to `WORKER_URL`.

5. Open [http://127.0.0.1:38471/setup](http://127.0.0.1:38471/setup). Required items are the worker, ffmpeg, the Playwright browser, and Postgres. Everything else is optional. Set `DASHBOARD_PASSWORD` before you put the site on the public internet.
6. Open [Start here](http://127.0.0.1:38471/start). If the niche list is empty, go back to the desk and click **Run pipeline now**. Pick a topic, name a channel, edit the script, make a thumbnail, and render. Download the video, the Short, the thumbnail, the description, and the tags.
7. Upload the file to Rumble yourself. Paste the public URL back into Start here so the view check can watch the first two hours.

Hosting the dashboard on Vercel and the worker on Railway is written out in [DEPLOY.md](DEPLOY.md).

`npm run doctor` prints the same checklist as the Setup page.

### Where the optional keys come from

| Key | What you get | Where to create it |
| --- | --- | --- |
| `OPENAI_API_KEY` | Better titles, a vision read of thumbnails, and a generated thumbnail image | [platform.openai.com/api-keys](https://platform.openai.com/api-keys) |
| `ELEVENLABS_API_KEY` | A spoken voice track instead of silence | [elevenlabs.io](https://elevenlabs.io/app/settings/api-keys) |
| `PEXELS_API_KEY` | Matching stock clips instead of a plain card | [pexels.com/api](https://www.pexels.com/api/) |
| `PIXABAY_API_KEY` | Backup stock clips if Pexels has nothing | [pixabay.com/api/docs](https://pixabay.com/api/docs/) |
| `DISCORD_WEBHOOK_URL` | Alerts when a niche scores 80+ or a new video misses its view goal | Discord channel, Integrations, Webhooks |
| `X_BEARER_TOKEN` | Recent posts to reply under. Drafts only. Nothing is posted. | [developer.x.com](https://developer.x.com) |
| `SCRAPER_PROXY` | A residential proxy when Rumble shows a check page | Your proxy provider |

Leave a key blank if you do not have it.

### If Rumble shows "Just a moment"

That is a block, not a bug. The scan stops after one retry. On your own computer, set `RUMBLE_HEADLESS=false` in `.env`, run `npm run rumble:login`, log in in the window, and press Enter. The app saves a session file. It never asks you to type a password into the terminal. If you are on a server or a VPN, add a residential address to `SCRAPER_PROXY`, or several separated by commas in `SCRAPER_PROXIES`.

Scores made without Rumble videos are labeled **trend only**.

## Setup commands

```bash
npm install
npm run setup
npm run dev
npm run worker
```

The dashboard listens on [http://127.0.0.1:38471](http://127.0.0.1:38471).

Copy the environment file and fill in only what you use:

```bash
cp .env.example .env
```

Run a scan from the **Run pipeline now** button, or from a second terminal:

```bash
npm run pipeline
```

Leave the scheduler running in its own process:

```bash
npm run worker
```

The worker uses `CRON_SCHEDULE` (default `0 */4 * * *`, every 4 hours). It does not scrape on boot unless `RUN_ON_WORKER_START=true`. The dashboard never starts Playwright, ffmpeg, or cron. Set `WORKER_URL` and the same `WORKER_API_TOKEN` on both processes.

## What a run does

1. Reads Google Trends daily and 4-hour RSS for `TREND_GEO`, plus politics, finance, tech, crypto, and viral-news feeds.
2. Dedupes keywords and scores velocity from traffic, cross-feed mentions, and recency.
3. Searches Rumble for the top keywords, one at a time by default, with a random delay between `RUMBLE_MIN_DELAY_MS` and `RUMBLE_MAX_DELAY_MS`.
4. Reads the top 15 results: title, URL, thumbnail, views, upload time, channel, and channel audience. Audience counts are cached for 24 hours in `ChannelCache`. On Rumble the public audience number is followers. The `subscribers` JSON field on channel pages is often 0 and is not used when followers are present.
5. Computes the breakout outlier ratio as `views / max(audience, 1)` when the audience is known. Unknown audiences are left out of the outlier average so a missing channel page cannot fake a breakout.
6. 24-hour saturation is how many of those results were uploaded in the last 24 hours.
7. Classifies CPM. Finance, news, politics, and tech are 1.5x. Gaming and memes are 0.6x. Everything else is 1.0x. The model picks the category. The multiplier and the 1–100 score are applied in code.
8. Above `TITLE_SCORE_THRESHOLD` (75), and only when `OPENAI_API_KEY` is set, writes 5 titles and a two-sentence thumbnail brief.
9. Above `ALERT_SCORE_THRESHOLD` (80), posts a Discord embed when `DISCORD_WEBHOOK_URL` is set. Telegram is optional and needs both `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`.

If Rumble returns a captcha or a Cloudflare challenge, the scan stops. It does not retry the block.

Without `OPENAI_API_KEY`, a keyword classifier supplies the CPM tier and title generation is skipped. The pipeline still finishes.

X (Twitter) trends are optional. Set `X_BEARER_TOKEN` to enable them. If the token is missing or rejected, that source is skipped.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Dashboard on port 38471 |
| `npm run worker` | Scheduler process |
| `npm run pipeline` | One scan in the foreground |
| `npm run probe:trends` | Print the live trend list and exit |
| `npm run probe:rumble -- bitcoin` | Search Rumble for one keyword and print the parsed rows |
| `npm run seed:demo` | Load live trends plus a sample board so the desk is not empty |
| `npm test` | Parser, velocity, score, and alert-payload tests |
| `npm run build` | Production build |

`POST /api/pipeline/run` asks the worker to start a scan and returns immediately. `GET /api/pipeline/status` reads Postgres. `GET /api/niches` accepts `q`, `cpmTier`, `category`, `minScore`, `from`, `to`, `sort`, `limit`, and `offset`. Video and thumbnail links are either an object-storage URL or `/api/media/...`, which streams the file from the worker.

## Environment

Every variable is documented in `.env.example`. `DATABASE_URL` is a Postgres connection string. **Local Postgres on your own PC is the default** (`postgresql://radar:radar@127.0.0.1:54329/radar`) and is all a personal tool needs. Supabase or Railway are optional, only for hosting the dashboard online (see [DEPLOY.md](DEPLOY.md)).

`SCRAPER_PROXY` is optional (`http://user:pass@host:port`). `RUMBLE_CONCURRENCY` defaults to 1. `RUMBLE_BROWSER_CHANNEL=chrome` uses a system Chrome when you have one.

## Known limits

Rumble sits behind Cloudflare. From a datacenter IP the stealth browser often stops on the “Just a moment…” challenge. The scan records that as `blocked` and keeps whatever it already parsed. A residential `SCRAPER_PROXY` is the practical fix. Selectors were checked against the public search HTML from 7 September 2026 (`li.video-listing-entry`, `h3.video-item--title`, `div.video-item--views`, `time[datetime]`, `a.video-item--by-a`) and the channel follower markup (`53.4K Followers`, JSON `"followers"`). A fixture of that markup is in `fixtures/rumble-search.html` and is covered by `npm test`.

Manual runs from the dashboard call the worker. The Next.js server only reads and writes Postgres. Playwright and ffmpeg stay in the worker process, which is what you deploy to Railway.

`npm run seed:demo` mixes live trend rows with a labeled sample of supply, including the archived Bitcoin search parsed by the same scraper. Sample rows are badged in the UI.

## Content and growth engine

The same worker also runs five more schedules:

- `HOMEPAGE_CRON` (default every 2 hours) reads the Rumble homepage, Trending, and Editor's Picks. Small channels on those pages are sent to vision, or to a local pattern guess when `OPENAI_API_KEY` is empty. Those patterns are written into thumbnail briefs.
- `RENDER_CRON` (default every minute) renders one queued video at a time.
- `AB_CRON` (default every 30 minutes) checks registered Rumble URLs. A miss inside the first two hours sends a Discord payload for Variant B.
- `COMPETITOR_CRON` (default `0 */6 * * *`, every 6 hours) snapshots all tracked competitor channels (`/competitors`), records follower & view growth, and fires in-app + Discord/Telegram alerts when a new upload lands or a video spikes above `COMPETITOR_SPIKE_MULTIPLIER` (default `2.2x` channel average).
- `MY_CHANNEL_CRON` (default `15 */6 * * *`, every 6 hours) syncs your configured Rumble channel (`MY_CHANNEL_URL` or saved in `/my-channel`) and updates follower/view snapshots and `TrackedVideo` rows.

Install ffmpeg before rendering:

```bash
sudo apt-get install -y ffmpeg
ffmpeg -version
```

`fluent-ffmpeg` calls that local binary. Without `ELEVENLABS_API_KEY` the voice track is silent. Without `PEXELS_API_KEY` and `PIXABAY_API_KEY` the B-roll is a labeled color plate. The script is original commentary built from up to three source articles. It does not paste the articles into the timeline.

```bash
npm run render:sample
```

Files land in `RENDERS_DIR` (default `data/renders`). The dashboard shows the long video, the 45-second vertical Short, the pinned comment, and the X drafts. Those drafts have copy buttons and open an X compose window. The app does not post to X.

Save a creator session on a machine with a display. The script never asks for a password:

```bash
npm run rumble:login
```

That writes `secrets/rumble-storage.json`. Set `ENABLE_STUDIO_SWAP=true` only after that file exists. The A/B watchdog can then try a title swap with the saved session.

The portfolio holds at most three channels. Each one shows niche keywords, tracked videos, views per day, estimated RPM, and a Kill, Hold, or Scale call after 30 days of history.

## Local-First Video Generator (`/video-generator`)

`/video-generator` turns a technical script, background screenshots/diagrams, and a talking avatar into a 1920×1080 (30fps, H.264 MP4 + AAC audio) explainer video for your Rumble channel.

### How it works (and why Demo Mode works out of the box)

1. **Storyboarding (`lib/video/storyboard.ts`)**: Uses the Vercel AI SDK (`generateObject()` + `@ai-sdk/openai-compatible`) against a local LLM such as Ollama (`VIDEO_LLM_BASE_URL`, default `http://localhost:11434/v1`). When no local LLM is running, it automatically falls back to a deterministic local storyboarder that splits your script into sections, assigns uploaded images round-robin, uses the `hero` avatar layout for intro/outro and `pip` in between, and applies follow-up chat layout instructions.
2. **Voice & Word Timestamps (`lib/video/providers/tts.ts`, `lib/video/providers/whisper.ts`)**: Connects to local **Kokoro TTS** (`KOKORO_URL` / `KOKORO_CLI`) and local **Whisper** (`WHISPER_URL` / `WHISPER_CLI`). When not installed, it generates a clean local WAV voice cadence track and estimates word-level `{word, startFrame, endFrame}` timings from word length, punctuation pauses, and speaking rate.
3. **Avatar Overlay (`lib/video/providers/avatar.ts`)**: Connects to local **MuseTalk** (`MUSETALK_URL`) for portrait lip-sync, or runs `ffmpeg` `chromakey` on uploaded green-screen `.mp4`/`.webm` videos to produce transparent WebM VP9 alpha overlays. When MuseTalk is not running, static portraits animate with an audio-reactive talking scale and glow effect.
4. **Remotion Compositor & Worker Renderer (`remotion/`, `lib/video/remotion-render.ts`)**: Shares the exact same `<ExplainerVideo />` composition (`<AnimatedBackground />`, `<AvatarOverlay />`, `<DynamicCaptions />`, `<AudioTrack />`) between `@remotion/player` in the browser and `renderMedia()` on the worker.

### Optional local AI setup (Ollama, Kokoro, Whisper, MuseTalk)

All local models are optional:

- **Ollama (AI Director)**: Install from [ollama.com](https://ollama.com), run `ollama pull llama3.2`, and set `VIDEO_LLM_BASE_URL="http://localhost:11434/v1"` and `VIDEO_LLM_MODEL="llama3.2"`.
- **Python FastAPI Video Bridge (`/services/video-bridge`)**: A ready-to-run FastAPI server wrapping `kokoro`, `faster-whisper`, and `MuseTalk` is included in [`services/video-bridge/README.md`](services/video-bridge/README.md). Start it on port `8090` and set `KOKORO_URL`, `WHISPER_URL`, and `MUSETALK_URL` to `http://127.0.0.1:8090`.

### Remotion License Note

This project uses [Remotion](https://www.remotion.dev) (`remotion`, `@remotion/player`, `@remotion/bundler`, `@remotion/renderer`) for local video preview and rendering. Remotion is **free for individuals and small companies/teams of up to 3 people** under the [Remotion License](https://www.remotion.dev/license). Larger commercial teams (4+ people) must obtain a company license from Remotion.

