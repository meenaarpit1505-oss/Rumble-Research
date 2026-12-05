# Heartland Report avatar motion v3

Read [tv-news-v2.md](./tv-news-v2.md) first. This file is the live-anchor layer on that desk. The wizard is still the one at `/video-generator`. Nothing here uploads a video by itself.

Branch: `feat/avatar-motion-v3`, opened into `feat/tv-news-v2`.

## Decisions (checked 2026-12-03)

The animator is a provider, same idea as lip-sync and the voice engine. Auto picks the first option that is allowed. A missing key or a missing GPU falls through. The CPU puppet is the last stop, and it is never a frozen still.

| Order | When it runs | Model |
| --- | --- | --- |
| 1 | `FAL_KEY` is set and you approved a paid animator | `fal-ai/bytedance/omnihuman` |
| 2 | Replicate token is set, fal is not available, and you approved a paid animator | `bytedance/omni-human` |
| 3 | `nvidia-smi` works and `AVATAR_ANIMATOR_URL` answers | Your sidecar |
| 4 | Anything else, including `TV_NEWS_CI=1` | CPU puppet in `lib/tv-news/puppet.ts` |

Slugs are not hardcoded as the only choice. `AVATAR_FAL_MODEL` and `AVATAR_REPLICATE_MODEL` override them.

### Licenses

- **fal-ai/bytedance/omnihuman.** Checked 2026-12-03. The public fal overview said commercial use is allowed through the fal partnership, and a public listing priced the model at $0.14 per second. The API schema takes `image_url` and `audio_url` and caps audio at 30 seconds. This desk still cuts every shot at 8 seconds. BytePlus's own terms, as summarized by a third-party reading on 2026-09-23, restrict API resale into user-generated-content tools and say that model service is not offered in the US. This desk calls fal, not BytePlus, and only after you approve a paid animator. Posture in code: commercial. Page: https://fal.ai/models/fal-ai/bytedance/omnihuman
- **bytedance/omni-human on Replicate.** Checked 2026-12-03. The readme markets the model to social creators and does not link third-party commercial terms, and it does not print a price. A LiteLLM page dated 2026-12-02 listed $0.14 per second. Posture: unconfirmed. Auto uses it only when fal is not configured and you have approved a paid animator. Page: https://replicate.com/bytedance/omni-human
- **bytedance/omni-human-1.5 and fal-ai/bytedance/omnihuman/v1.5.** Not defaults. The same BytePlus restriction note applies. They run only if you set that slug, pick that provider in the studio step, and approve the paid call.
- **Hedra Character-3.** Deferred. The Hedra API id is `hedra-character-3`. A price page listed 540p at 2.5 cents per second, 720p at 5 cents, and 1080p at 6.25 cents. Hedra terms updated 2026-09-04 say the user owns the output, and a third-party plan page (checked 2026-11-26) lists commercial use on paid plans. No confirmed fal or Replicate slug was found, so this desk does not call it.
- **EchoMimic V2.** Not called. The code repository is Apache-2.0. The README says academic research. GitHub issue 187 (2026-11-03) asks whether the weights are commercial. The sidecar URL is a generic GPU hook, not this model.
- **Hallo3.** Not called. The code is MIT and the weights follow CogVideoX. That is not a clear commercial grant for a monetized channel.
- **LatentSync (`bytedance/latentsync`).** Kept as an optional post-pass. It is off unless the studio step has “LatentSync post-pass” checked and paid lip-sync is approved. The existing estimate still applies. This desk did not newly clear that license. The checkbox is the explicit opt-in.
- **Anime plate.** Live2D Cubism is proprietary and is not bundled. A generative anime model would either change the face every render or depend on a weight file whose commercial terms are not clear. The anime style is a deterministic grade and edge overlay of your photo, written once to `storage/avatars/<channel>/anime-<hash>.png` and reused. The same file is the face on every later video. The puppet draws blinks, brows, the mouth, and a point on that plate.
- **Motion QA** uses frame-difference energy (an optical-flow stand-in) in 1.75 second windows, plus autocorrelation of that energy. No face-landmark model is bundled. A slow breath is correlated at every short lag, so a loop is flagged only when one lag stands above the others. B-roll holds are not judged. A window is frozen when mean energy stays under 0.035 and the variance stays under 0.001. An on-camera span of 6 seconds or more fails if a blink gap is longer than 5.5 seconds.

### What was deferred

A real Live2D rig, Hedra, EchoMimic weights, and Hallo3. If a later model’s license is commercial, set the slug and approve it. If the license forbids commercial use, leave it off. The code treats an unknown slug as unconfirmed: it runs only when you set it and approve it. A slug marked forbidden is never called.

The studio plate is the existing Heartland preset (`heartland-prime`, `heartland-night`, `heartland-desk`). The wall and the inset video wall are blurred. The desk and a fullscreen story plate stay sharp. The plate camera does not wander. Anchor shots can still use the slow push from v2.

Shots are the chunk size. A shot longer than 8 seconds, or longer than the provider cap, is split. Clips are concatenated with ffmpeg (a reencode, so the cut is on a frame). Each clip is cached under the video assets directory as `tv-cache/animator-<hash>.mp4`. The hash covers provider, model, style, avatar bytes, the audio chunk, and the cues. A cache hit does not call the API.

## Windows 10 or 11, PowerShell 5

Run one command, then the next. Do not join lines with `&&` or `||`. Do not use `npx`.

Install ffmpeg if `ffmpeg -version` fails:

```
winget install --id Gyan.FFmpeg -e
```

Close PowerShell and open it again so `ffmpeg` is on PATH.

From the repo folder, install dependencies. If `node_modules` is already there:

```
node node_modules\npm\bin\npm-cli.js install
```

If `node_modules` is not there yet, use the npm that came with Node, once:

```
npm install
```

After that, use `node node_modules\...`.

Typecheck, lint, and the motion tests:

```
node node_modules\typescript\bin\tsc --noEmit
node node_modules\eslint\bin\eslint.js .
node --import tsx --test lib\tv-news\motion-v3.test.ts
node --import tsx --test lib\tv-news\render-ci.test.ts
```

Dev server and worker, in two windows:

```
node node_modules\next\dist\bin\next dev -p 38471
node node_modules\tsx\dist\cli.mjs scripts\worker.ts
```

`TV_NEWS_CI=1` forces the puppet and does not call fal or Replicate. The low-res sample render still writes an MP4. The heavy puppet is skipped inside that CI render, the same as v2. The motion tests still build tiny clips and run QA.

### Avatar sidecar

There is no bundled GPU model. Point `AVATAR_ANIMATOR_URL` at a service you run yourself. It is used only when `nvidia-smi` succeeds. This desk does not pretend that service runs on CPU.

The desk POSTs multipart form data:

- `image` — the prepared half-body still
- `audio` — the wav for that shot chunk
- `style` — `realistic` or `anime`
- `cues` — JSON array of `{ kind, startFrame, endFrame, word, shotId }`

Respond with `200` and a video body (mp4). A non-200, a timeout, or a missing GPU falls back to the puppet for that chunk.

A commercial open model can sit behind that URL. Document its license yourself before you use it on a monetized channel. EchoMimic and Hallo3 are not wired, for the license reasons above.

## Environment variables

Keys come only from the environment. Empty means that service is skipped.

| Name | Where | Paid? |
| --- | --- | --- |
| `FAL_KEY` | fal dashboard, API keys | Yes, when a render is approved |
| `REPLICATE_API_TOKEN` | replicate.com/account/api-tokens | Yes, when a render is approved. Already used by lip-sync |
| `AVATAR_FAL_MODEL` | optional slug, default `fal-ai/bytedance/omnihuman` | Follows the model |
| `AVATAR_REPLICATE_MODEL` | optional slug, default `bytedance/omni-human` | Follows the model |
| `AVATAR_ANIMATOR_URL` | your sidecar, for example `http://127.0.0.1:8096/animate` | Your machine |
| `AVATAR_USD_PER_SEC` | estimate override, default `0.14` | Not a charge |
| `AVATAR_KEY_COLOR` | optional hex, for example `00ff00`, if a hosted clip needs a color key | No |
| `LIPSYNC_REPLICATE_MODEL` | optional LatentSync post, default `bytedance/latentsync` | Yes, only if the post-pass is approved |
| `LIPSYNC_USD_PER_SEC` | lip-sync estimate override | Not a charge |

As of 2026-12-03, a public fal overview listed $0.14 per second for `fal-ai/bytedance/omnihuman`. A LiteLLM listing dated 2026-12-02 listed $0.14 per second for Replicate `bytedance/omni-human`. The Replicate readme fetched the same week did not print a price. This desk does not bill. It multiplies seconds by `AVATAR_USD_PER_SEC` and labels the result as an estimate. Set `AVATAR_USD_PER_SEC` to the rate on the model page you are actually using. Puppet and the local sidecar estimate as $0.

The studio step lists a missing key as `missing fal: set FAL_KEY` or `missing Replicate: set REPLICATE_API_TOKEN`. The capabilities route also reports whether fal and the sidecar URL are set.

## Approve a paid animator

1. Open `/video-generator` and go to Studio & avatar.
2. Leave style on Realistic unless you want the cached anime plate. The choice is saved for that channel under `storage/avatars/<channel>/profile.json`. That folder is gitignored.
3. Leave Animator on Auto, or pick Replicate, fal, Local sidecar, or Puppet.
4. Click “Show animator estimate”. Read the model slug and the dollar line. It is an estimate.
5. Click “Approve paid animator”. Until you do, no hosted animator call is made, even if the keys are present.
6. LatentSync stays off unless you check “LatentSync post-pass” and also click “Approve paid lip-sync”.

On the Script step, tags you can type are `[stress]`, `[point]`, `[brows]`, `[pause]`, and `[smile]`. The director adds `[stress]` on numbers, `[brows]` on a person’s name, and `[point]` on a bill that is already in the script. It does not invent `[pause]` or `[smile]`, and it does not invent facts. Tags are removed from the spoken line, the burned captions, and the word timings. They stay on the cue timeline.

## How to read a QA failure

After the anchor clip is built, QA runs. A failure is saved on the timeline and thrown, so the render does not finish a shippable file. The Render step shows the report in red. The same text is in the job error and in `notices`.

A report looks like this:

```
Motion QA failed.
1.83–3.58s shot-3 frozen: Motion energy stayed near zero.
4.10–5.40s shot-3 looping: Motion energy repeated about every 0.40s (autocorrelation 0.94).
0.00–6.20s shot-4 unblinking: No blink for 6.2s.
```

- **frozen** — that window did not move. A hosted model returned a still, or a cache hit is a bad clip. Render again after the model or the still changes. The cache key includes the avatar bytes and the audio.
- **looping** — the motion energy repeats on a short cycle. That is the “swaying photo” failure.
- **unblinking** — an on-camera span of at least 6 seconds went more than 5.5 seconds without a blink. Blink times come from the timeline (`blinkFrames`), which is also what the puppet draws.

`TV_NEWS_CI=1` records the report and does not throw, so the sample render can finish. A normal render throws.

## What you set before a real hosted render

- `FAL_KEY` or `REPLICATE_API_TOKEN` in `.env`
- An anchor photo on the studio step (it stays under gitignored storage, not in git)
- “Show animator estimate”, then “Approve paid animator”
- ffmpeg on PATH

Without those, the desk still renders. The anchor is the CPU puppet: blinks, a breath and shoulder shift, nods on stress, brow lifts, and a point. The desk stays in front. Nothing is uploaded until Review & schedule, the risk score is 60 or higher, and you click Approve and schedule.
