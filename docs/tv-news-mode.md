# TV News mode — Heartland Report

This document is the plan for the **TV News Report** template, then the setup steps to render one. The classic explainer at `/video-generator` stays as it is.

## What already exists

- Page: `app/video-generator/page.tsx` and `components/video-generator.tsx` (Remotion player, chat director, uploads).
- Data: `VideoProject`, `VideoAsset`, `VideoJob` in Postgres, with a JSON file fallback when Postgres is down.
- Timeline: `lib/video/timeline.ts` (zod). Scenes are explainer slides with a hero or circle PiP avatar.
- Jobs: `lib/video/worker-jobs.ts` runs storyboard, Kokoro TTS, Whisper timestamps, MuseTalk-or-static avatar, then Remotion (ffmpeg color fallback).
- Worker: `scripts/worker.ts` and `worker/http.ts` on port 8080. `POST /v1/video/render` calls `runRenderStep`.
- B-roll for the older long-form pipeline lives in `lib/media/broll.ts` (Pexels, Pixabay, or a color plate).
- There is no `lib/risk` module in this repo.

## What this template reuses

- `VideoProject` / `VideoJob` so progress (percent and current scene) still shows up on the existing job API.
- Kokoro (`lib/video/providers/tts.ts`) and Whisper alignment (`lib/video/providers/whisper.ts`), including their offline mocks.
- `runFfmpeg` / font discovery in `lib/media/ffmpeg.ts`.
- Remotion player and the `ExplainerVideo` composition. TV News adds a second composition; it does not replace the first.
- Pexels and Pixabay keys already read in `lib/env.ts`.
- Upload size limits and `/api/media/[name]` for finished files.

## What stays untouched

- Explainer storyboard, chat director, PiP layouts, and demo project.
- Niche pipeline, scrapers, SEO generator, upload-timing, and the older `RenderJob` growth desk.
- A TV News project is stored with `VideoProject.status = "tv-news"`. The classic list skips those rows so a news show is not opened as an explainer.

## What is new

| Piece | Where |
| --- | --- |
| Zod scene timeline | `lib/tv-news/schema.ts` |
| Auto-director and manual edits | `lib/tv-news/director.ts` |
| Brand and three studio presets | `lib/tv-news/brand.ts`, `public/tv-news/` |
| License, allowlist, risk gate | `lib/tv-news/license.ts`, `lib/tv-news/risk-gate.ts` |
| Avatar cutout, Tier A motion, optional Tier B | `lib/tv-news/avatar.ts`, `lib/tv-news/motion.ts` |
| B-roll providers | `lib/tv-news/broll.ts` |
| ffmpeg show renderer, shorts, thumbnail, SRT | `lib/tv-news/render-ffmpeg.ts` |
| Remotion broadcast graphics (preview and optional file render) | `remotion/HeartlandReport.tsx` |
| Wizard | `components/tv-news/wizard.tsx` |

The file renderer is ffmpeg so a 7-minute 1080p30 show stays in the laptop CPU budget. The wizard preview is the Remotion composition (bug shine, tags, lower third, ticking ET/IST clock, word-highlighted captions). The burned file uses the same layout bands: bug, tag, lower third, name strap, ticker, and a clock box that advances with each shot.

## Data model

`TvNewsShow` is one row per project (`projectId` unique, cascade delete):

- `preset` — `heartland-prime` | `heartland-night` | `heartland-desk`
- `timelineJson` — zod-validated scene timeline (`format: "tv-news"`)
- `anchorName`, `voiceKind`, `voicePath`, `avatarTier`
- `riskScore`, `riskDetail`, `riskBlocked`
- `progressScene` — shot id currently encoding
- `outputLandscape`, `outputShort`, `outputThumbnail`, `outputSrt`
- `notices` — JSON array of missing-key and fallback messages

`TvNewsAsset` stores every image, clip, voice, and generated plate:

- `provider` — `pexels` | `pixabay` | `wikimedia` | `upload` | `generated`
- `license`, `licenseUrl`, `author`, `sourceUrl`, `attribution`
- `requiresCredit` — burned on screen when true
- `localPath`, `contentHash`, `keywords`

Downloads are allowed only from Pexels, Pixabay, and Wikimedia Commons hosts. YouTube, Vimeo, Rumble, and TV-network hosts are rejected before any file is saved. Commons rows must be public domain, CC0, CC BY, or CC BY-SA. CC BY and CC BY-SA set `requiresCredit`.

If `lib/risk` exports `scanTvNews` or `scan`, the render calls it. This repo does not ship that module. The local gate scores license completeness and blocked hosts, and upload is refused when the score is under 60.

Both tables have a JSON-file fallback next to the existing video-generator store, so a missing column or a stopped Postgres still lets the wizard run.

## Scene rules

Shot types: `ANCHOR_WIDE`, `ANCHOR_MEDIUM`, `ANCHOR_CLOSE`, `OTS_BOX`, `FULLSCREEN_BROLL`, `QUOTE_CARD`, `DATA_CARD`, `SPLIT_SCREEN`, `COLD_OPEN`, `COMING_UP`, `OUTRO`.

- Paragraph openings start on an anchor shot. Anchor shots cycle wide (scale 1), medium (1.25), close (1.6).
- A sentence with a quotation, a number, a document, a place, or a person becomes a quote, data, split, or b-roll shot. Numbers and quotes are copied from the script text only.
- Auto shots are 3–6 seconds. The schema rejects anything over 8 seconds. Manual edits are re-split before they are saved.
- Anchor shots set `deskInFront: true`. The desk layer is composited after the avatar.
- Captions sit in a band above the lower third (`lib/tv-news/layout.ts`). The bug and the tag pill do not share a corner.

## Windows setup

PowerShell 5 does not chain commands with `&&` or `||`, and `npx` is unreliable here. Run each line on its own. From the repo root (`C:\Rumble-Video-tool\Reseach-tool` on the development machine):

```powershell
git checkout feat/tv-news-mode
node node_modules\prisma\build\index.js generate
node node_modules\prisma\build\index.js db push
```

Optional keys live in `.env`. Empty keys are safe. The wizard names each one that is missing.

```powershell
# PEXELS_API_KEY, PIXABAY_API_KEY
# LLM_BASE_URL, LLM_API_KEY, LLM_MODEL
# KOKORO_URL or KOKORO_CLI, WHISPER_URL or WHISPER_CLI
# EDGE_TTS_VOICE=en-US-ChristopherNeural
# MUSETALK_URL or LIPSYNC_URL for Tier B, only if nvidia-smi works
```

Install ffmpeg so `ffmpeg` and `ffprobe` are on PATH (`winget install Gyan.FFmpeg`, then open a new terminal). Optional, for a cleaner cutout: `pip install rembg` and `pip install edge-tts`.

Start the dashboard:

```powershell
node node_modules\next\dist\bin\next dev -p 38471
```

Start the worker in a second terminal (set `WORKER_API_TOKEN` in `.env` first):

```powershell
node node_modules\tsx\dist\cli.mjs scripts\worker.ts
```

Open `http://127.0.0.1:38471/video-generator`. **TV News Report** is the default template. The wizard is: script, studio, avatar, timeline, render, downloads.

Render the built-in 30-second sample from the command line (no browser). It writes 16:9, 9:16, a thumbnail, and an SRT under the video assets folder:

```powershell
node node_modules\tsx\dist\cli.mjs scripts\render-tv-news.ts
```

Use your own script and avatar:

```powershell
node node_modules\tsx\dist\cli.mjs scripts\render-tv-news.ts --script C:\path\script.txt --avatar C:\path\anchor.png --preset heartland-desk
```

CI and laptops without a browser use the low-resolution ffmpeg path:

```powershell
$env:TV_NEWS_CI = "1"
node node_modules\tsx\dist\cli.mjs scripts\render-tv-news.ts
```

Tests:

```powershell
node --import tsx --test lib\tv-news\director.test.ts lib\tv-news\schema.test.ts lib\tv-news\license.test.ts lib\tv-news\script-assist.test.ts lib\tv-news\render-ci.test.ts
```
