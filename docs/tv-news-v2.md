# Heartland Report video generator v2

Read [tv-news-mode.md](./tv-news-mode.md) first. This file only adds the v2 desk. The v1 template, schema version, and tests stay in place. Live-anchor motion is in [avatar-motion-v3.md](./avatar-motion-v3.md).

Branch: `feat/tv-news-v2`, opened into `feat/tv-news-mode`.

## Decisions

- The burned MP4 uses the same graphics plan as the preview. When Chrome or Playwright Chromium is already installed, each shot can get a transparent ProRes 4444 overlay from `@remotion/renderer`. When it is not, ffmpeg draws the captions, data cards, lower third, bug shine, ticker, ET and IST clock, and the wipe, slide, or BREAKING flash. `TV_NEWS_CI=1` and `TV_NEWS_FFMPEG_ONLY=1` always use ffmpeg, so a laptop without Chromium still gets a finished file.
- Scene clips render in a pool of two (`TV_NEWS_PARALLEL`) and concat with stream copy. The clip cache key includes `v2-baked`.
- Fonts in `public/fonts` are OFL: Bebas Neue, Oswald Medium, Inter. Remotion uses `@font-face`. ffmpeg uses `fontfile=`.
- Camera moves use a smoothstep, not a linear zoom.
- Paid lip-sync and ElevenLabs are estimated in the UI and are not called until you approve them. `allowPaidLipsync` defaults to false.
- Sync Labs needs a public file URL. This desk does not upload your avatar to a public bucket. If that URL is missing, the CPU puppet is used.
- The CPU puppet is the last-resort talking head. Avatar motion v3 adds nods, a shoulder shift, brow lifts, and a point on top of the mouth shapes and blinks. The full provider order, licenses, and QA rules are in [avatar-motion-v3.md](./avatar-motion-v3.md). It is skipped when `TV_NEWS_CI=1` or `TV_NEWS_PUPPET=0` so the sample render stays short. A normal render plays that clip inside the anchor window, with the desk still in front.
- A claim that is not in fetched source text stays in the script with the word UNVERIFIED, in red in the editor, and cannot become a quote card or a data card. The script is not padded with invented sentences to reach 900 words.
- B-roll score is token overlap, orientation, resolution, and license. CLIP is not bundled. YouTube, Rumble, and TV-network hosts score zero. This desk does not generate a realistic picture of a real person. A Commons portrait is used only when the license allows it.
- Extra titles, thumbnail scores, shorts metadata, claims, and the upload queue live in `storage` JSON. The Prisma tables for the landscape file, the first short, the first thumbnail, and the SRT are unchanged.
- If fewer than three competitor uploads share a Tuesday, Wednesday, or Thursday hour, the slot is the next Tue–Thu at 8:30 PM IST. The review screen shows IST and ET.
- If Rumble’s form has no schedule control, `node-cron` in the worker uploads at the chosen time. The password is never stored. A Cloudflare “just a moment” page is waited out and retried. A captcha stops the job.
- Voice samples live in gitignored `storage/voices`. Chatterbox (MIT) is the commercial-use default. OpenVoice V2 (MIT) is the alternative and needs `OPENVOICE_CKPT`. Coqui XTTS-v2 (CPML) and F5-TTS non-commercial weights are not used, because this is a monetized channel.
- OpenVoice V2 in `voice-py/server.py` checks the checkpoint path and does not download weights. Until that checkpoint is installed, pick Chatterbox.

## Windows 10 or 11, PowerShell 5

`npx` is not used. Run one command, then the next. Do not join lines.

Install ffmpeg:

```
winget install --id Gyan.FFmpeg -e
```

Close the window and open a new PowerShell so `ffmpeg` is on PATH.

Install Node dependencies from the repo folder:

```
cd C:\path\to\Rumble-research
node node_modules\npm\bin\npm-cli.js install
```

If `node_modules` is not there yet, install npm’s package with the Node installer, then run:

```
npm install
```

Only that one `npm install` is required. After it, use `node node_modules\...`.

Typecheck, lint, and tests:

```
node node_modules\typescript\bin\tsc --noEmit
node node_modules\eslint\bin\eslint.js .
node --import tsx --test lib\tv-news\v2.test.ts
node --import tsx --test lib\tv-news\render-ci.test.ts
```

Dev server and worker, in two windows:

```
node node_modules\next\dist\bin\next dev -p 38471
node node_modules\tsx\dist\cli.mjs scripts\worker.ts
```

Rumble login (a window must be able to show a browser). This saves `secrets\rumble-storage.json` and does not ask the app to store your password:

```
node node_modules\tsx\dist\cli.mjs scripts\rumble-login.ts
```

### Voice sidecar (Python 3.11)

```
py -3.11 -m venv voice-py\.venv
voice-py\.venv\Scripts\python.exe -m pip install --upgrade pip
voice-py\.venv\Scripts\python.exe -m pip install torch --index-url https://download.pytorch.org/whl/cpu
voice-py\.venv\Scripts\python.exe -m pip install -r voice-py\requirements.txt
$env:VOICE_PORT = "8095"
voice-py\.venv\Scripts\python.exe voice-py\server.py
```

In the app env file:

```
VOICE_CLONE_URL=http://127.0.0.1:8095
```

Chatterbox downloads its MIT weights on the first clone. That step needs a network. OpenVoice V2 is not installed by this requirements file. Set `OPENVOICE_CKPT` only after you place the MIT checkpoints yourself.

Upload a 20 to 60 second MP3 or WAV on `/voice`. The file stays under `storage\voices`.

## What each step does

1. Topic. Optional source URLs. One click fetches the pages, reads competitor titles already in the database, and writes a sourced script.
2. Script. UNVERIFIED claims are red and cannot become cards.
3. Voice. Record in the browser, upload a file, or use the profile on `/voice`.
4. Studio and avatar. The cost line is an estimate. Approve paid lip-sync only if you want Replicate or Sync Labs.
5. Timeline. Top 6 stills, Swap, upload your own, or search again.
6. Render. Progress per scene.
7. Thumbnail and title. Three 1280x720 files and five titles, each with the score reasons.
8. Shorts. Up to three 9:16 cuts, staggered a day apart if you include them in the schedule.
9. Review and schedule. Risk 60 or higher, licensed assets, and the Approve and schedule checkbox.

## Environment variables

Empty means that step falls back. The wizard lists the missing name.

| Variable | Where | Cost |
| --- | --- | --- |
| `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | Groq (`https://api.groq.com/openai/v1`) or OpenAI (`https://api.openai.com/v1`) | Groq has a free tier with limits. OpenAI is paid per token. Empty uses the local sourced draft. |
| `PEXELS_API_KEY` | https://www.pexels.com/api/ | Free key. |
| `PIXABAY_API_KEY` | https://pixabay.com/api/docs/ | Free key. |
| Wikimedia Commons | No key. | Free. |
| `REPLICATE_API_TOKEN` | https://replicate.com/account/api-tokens | Paid. Default model `bytedance/latentsync`. This desk estimates `$0.02` per second until you set `LIPSYNC_USD_PER_SEC`. Check the model page before you approve. |
| `LIPSYNC_REPLICATE_MODEL` | Replicate model slug | Same bill as the model you pick. |
| `SYNC_API_KEY` | https://sync.so | Paid. Estimate `$0.05` per second via `SYNC_USD_PER_SEC`. Needs a public media URL, so this build falls back to the puppet. |
| `LIPSYNC_URL` or `MUSETALK_URL` | Your GPU sidecar | Free on your machine. Used only when `nvidia-smi` works. |
| `VOICE_CLONE_URL` | `http://127.0.0.1:8095` after the Python sidecar | Free. Chatterbox is MIT. |
| `OPENVOICE_CKPT` | Your folder of OpenVoice V2 MIT weights | Free. Not auto-downloaded. |
| `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID` | https://elevenlabs.io | Paid plan for Instant Voice Clone. Estimate `$0.10` per 1,000 characters via `ELEVENLABS_USD_PER_1K_CHARS`. A preview spends credits. |
| `REMOTION_CHROME_EXECUTABLE` | Chrome or Edge path | Free. Empty uses ffmpeg graphics. |
| `RUMBLE_STORAGE_STATE` | Written by the login script | Free. Session cookie file only. |
| `KOKORO_URL`, `EDGE_TTS_VOICE`, `WHISPER_URL` | Existing v1 voice tools | Free local tools. |

`TV_NEWS_CI`, `TV_NEWS_OFFLINE`, `TV_NEWS_FFMPEG_ONLY`, `TV_NEWS_PARALLEL`, and `TV_NEWS_PUPPET` are local switches, not accounts.
