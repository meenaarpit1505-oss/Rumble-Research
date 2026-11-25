# Copyright & Ban-Risk Scanner (`/risk-scanner`)

Audits a video **before** you upload it (local file / path) or **after** (a Rumble URL) and produces a
timestamped risk report in three tiers:

| Tier | Meaning | Typical causes |
| --- | --- | --- |
| **CRITICAL** | Ban / DMCA-strike risk | Commercial music match, watermarked stock footage, long unedited broadcast clip, a match against a registered copyrighted clip, doxxing a private person, incitement, scam / crypto solicitation, nudity |
| **WARNING** | Demonetization risk | Shorter broadcast footage, profanity in the first 60 s, heavy profanity, ad-restricted words in the title / description / speech, shortened or risky links, spam wording |
| **INFO** | Review needed | Borderline fair-use logos, a © notice, Rumble *Exclusive* licensing conflicts (same video already on YouTube/X...), unknown external links, your own contact email |

> This is a risk aid, not legal advice. Fingerprint APIs only know the catalogues they index, OCR misses
> stylised logos, and the LLM can be wrong. A clean report lowers risk; it does not guarantee that Rumble or
> a rights holder won't act.

## 1. Architecture and pipeline

```mermaid
flowchart LR
  subgraph Web["Next.js app (dashboard)"]
    UI["/risk-scanner page"] -->|POST /api/risk/upload (streamed)| UP[(uploads dir)]
    UI -->|POST /api/risk/scans| API[API routes]
    API -->|INSERT RiskScan status=queued| DB[(Postgres)]
    API -->|POST /v1/risk/kick| W
    UI -->|poll GET /api/risk/scans/:id| API
    UI -->|Range GET .../media| API
  end
  subgraph W["Worker (npm run worker)"]
    Q["Queue poller\nFOR UPDATE SKIP LOCKED"] --> ING["1 Ingest\nyt-dlp / Playwright fallback\nffprobe + SHA-256"]
    ING --> EX["2 FFmpeg extraction\n16 kHz WAV, 12 s MP3 chunks,\n1 keyframe / 2 s, thumbnail"]
    EX --> A1["Audio fingerprint\nACRCloud / AudD"]
    EX --> V1["pHash (Python)"]
    EX --> V2["OCR (Python)\ntesseract / PaddleOCR"]
    EX --> V3["NSFW (Python)\nNudeNet / Sightengine"]
    EX --> T1["Transcribe (Python)\nfaster-whisper, word timestamps"]
    V1 --> LIC["Licensing + reference\nSHA-256, pHash, title"]
    T1 --> NLP["Text checks\nPII regex, profanity,\nspam/links, ad keywords,\nLLM ToS classifier"]
    V2 --> NLP
    V2 --> VIS["Logo / watermark rules"]
    A1 & LIC & NLP & VIS & V3 --> AGG["3 Aggregator\nmerge, dedupe, tips, score"]
    AGG -->|RiskFlag rows + score| DB
  end
```

Flow, step by step:

1. **Queue.** The API stores a `RiskScan` row (`status=queued`) and nudges the worker. The worker also polls
   every `RISK_POLL_MS` (5 s), so scans still run if the nudge is missed. Claims use
   `UPDATE ... WHERE id = (SELECT ... FOR UPDATE SKIP LOCKED)`, which is safe with more than one worker; a scan
   stuck in `running` for 2 h is re-claimed (max 3 attempts).
2. **Ingest** (`lib/risk/download.ts`, `extract.ts`). Uploads are streamed straight to disk. URLs are
   downloaded with **yt-dlp** (≤720p). If Rumble answers 403 (Cloudflare), the worker falls back to the app's
   existing **Playwright** scraper session (same profile / `rumble:login` session), reads the embed id and
   fetches the MP4 from Rumble's embed API. Then `ffprobe` + SHA-256. If the video can't be read the scan is
   marked **failed** (a score with nothing checked would look falsely safe).
3. **FFmpeg extraction.** 16 kHz mono WAV (for Whisper), 12 s 44.1 kHz MP3 chunks (for fingerprinting),
   keyframes at 1 per `RISK_KEYFRAME_INTERVAL_SEC` (2 s, max 960 px wide), and a thumbnail (the one from the
   URL, or the frame ~10 % in).
4. **Parallel checks** (`lib/risk/pipeline.ts`). Fingerprint, pHash, OCR, NSFW and transcription start
   together. Licensing waits for pHash; the text checks and LLM wait for transcript + OCR. Every check is
   wrapped: a missing key, binary or Python package throws `SkipCheck` and the check shows as **skipped**
   with the reason; an unexpected error shows as **failed**; the scan continues either way.
5. **Aggregator** (`lib/risk/aggregate.ts`). Merges overlapping flags of the same severity / category /
   check (gap ≤ 2 s), dedupes untimed ones, attaches a remediation tip, counts tiers, computes the score and
   coverage, then writes `RiskFlag` rows.

### Heavy ML runs in a Python sidecar

`scanner-py/` is a tiny package invoked as `python -m rumble_risk <command> --request req.json`; it prints one
JSON object. Commands: `probe`, `transcribe`, `phash`, `ocr`, `nsfw`. Every heavy import is lazy, and a
missing package returns `{"skipped": true, "reason": ...}`. Node passes requests through a JSON file, so long
frame lists don't hit the Windows command-line limit.

## 2. How each check works

| Check | Module | What it does | Severity rules |
| --- | --- | --- | --- |
| Audio fingerprint | `providers/fingerprint.ts`, `rules/fingerprint.ts` | Sends 12 s chunks (sampled evenly, max `RISK_FINGERPRINT_MAX_CHUNKS`) to ACRCloud (HMAC-SHA1 signed `/v1/identify`) or AudD. Consecutive chunks of the same track merge. | ≥2 chunks or ≥20 s → CRITICAL; one chunk → WARNING. ACRCloud stream matches → broadcast audio. |
| pHash | sidecar `phash` | 64-bit perceptual hash per keyframe + an edge-strength "detail" score. | Feeds licensing. Flat frames (detail < 8) are ignored for matching. |
| Licensing + reference | `rules/licensing.ts` | Compares file SHA-256, frame pHashes (Hamming ≤ 8) and title (bigram Dice ≥ 0.8) with `ChannelAssetHash`. `kind=own` = your videos elsewhere; `kind=reference` = known copyrighted clips you register. | Own duplicate → INFO (Rumble Exclusive conflict). Reference clip ≥3 matching frames → CRITICAL. Needs ≥3 distinct matching hashes, so a repeated static frame is not evidence. |
| On-screen text | sidecar `ocr` + `rules/visual.ts` | Tesseract (or PaddleOCR) on up to 300 keyframes; matches stock watermarks (Shutterstock, Getty, iStock, Storyblocks...), network / league marks (CNN, FOX NEWS, ESPN, NFL...), scoreboards, news chyrons, © notices. | Stock watermark → CRITICAL. Broadcast mark ≥45 s → CRITICAL, ≥6 s → WARNING, shorter → INFO (fair-use review). |
| Transcript | sidecar `transcribe` | faster-whisper with VAD and word timestamps (`RISK_WHISPER_MODEL`, default `base`). | Feeds text checks. |
| PII / doxxing | `rules/pii.ts` | Regex pre-pass over speech, OCR, title, description: SSN, payment cards (Luhn), street addresses, Aadhaar, PAN, email, phone (US + India), IP. Matches are pinned to the exact words via word timestamps and redacted in the evidence. | IDs / cards / addresses → CRITICAL; phone / email / IP → WARNING; contact details in your own description → INFO. |
| LLM ToS classifier | `lib/risk/llm.ts` | Batches transcript + OCR spans (`[seg-12] (transcript 61.2-66.0s) text`) into an OpenAI-compatible chat call with a strict-JSON prompt (below). The reply is validated with zod (enum categories, 0..1 confidence, known span ids); invalid replies are retried twice with the validation error. `response_format: json_object` is used, and dropped automatically if a provider rejects it. | Model decides CRITICAL / WARNING / INFO per the rubric. |
| NSFW | sidecar `nsfw` (NudeNet) or Sightengine | Every keyframe + the thumbnail. | Exposed genitalia / breasts / buttocks → CRITICAL; covered/suggestive → WARNING. Thumbnail flags are untimed. |
| Profanity | `rules/profanity.ts` | Strong words weight 1, mild 0.3; hits in the first 60 s count double toward density. | Opening hits (any strong word, or ≥2 weighted) → WARNING; ≥3 weighted/min overall → WARNING; ≥1/min with ≥3 hits → INFO; strong words later → INFO point flags. |
| Spam & links | `rules/spam.ts` | Solicitation patterns (DM me, crypto / gift cards, double your money, giveaways, sub4sub...), URLs vs `RISK_ALLOWED_LINK_DOMAINS`, shorteners, risky TLDs, >5 links, keyword stuffing, all-caps title. | Crypto/doubling scams → CRITICAL; shorteners, risky domains, solicitation, stuffing → WARNING; other links → INFO. |
| Ad keywords | `rules/spam.ts` | Weighted list (violence/tragedy, drugs, adult, crime, weapons, sensitive claims) in title, description/tags, and per-100-words in speech. | Title weight ≥1 → WARNING; speech ≥1.5/100 words → WARNING, ≥0.5 → INFO (points at the densest segment). |

### LLM prompt (strict JSON)

The system prompt (`LLM_SYSTEM_PROMPT` in `lib/risk/llm.ts`) limits the model to five categories
(`violence_incitement`, `illegal_acts`, `graphic_gore`, `doxxing_pii`, `defamation`), gives a severity rubric,
says political / controversial opinions are allowed, that news reporting is not incitement, and that
defamation only applies to **private** individuals. It must answer with only:

```json
{"flags":[{"span_ids":["seg-3"],"category":"violence_incitement","severity":"WARNING","confidence":0.6,
  "evidence":"exact quote","rationale":"why","remediation":"one concrete fix"}]}
```

## 3. Data schema

Migration `prisma/migrations/20261125120000_risk_scanner`. JSON blobs are `TEXT`, like the rest of the schema.

- **`RiskScan`** (scans): `status` (queued/running/completed/failed), `stage`, `progress`, `sourceType`
  (upload/url/path), `sourceUrl`, `filePath`, `title`, `description`, `tags`, `rumbleLicense`
  (exclusive/non_exclusive/unknown), `thumbnailPath`, `durationSec`, `fileSha256`, `safetyScore`, `verdict`,
  `coverage`, tier counts, `checks` (JSON list of `{id, status: ran|skipped|failed, reason, provider,
  durationMs, flagCount}`), `transcript` (JSON), `error`, queue fields (`attempts`, `lockedAt`) and timestamps.
- **`RiskFlag`** (risk_flags): `scanId` → RiskScan (cascade), `severity`, `category`, `checkId`, `title`,
  `startSec` / `endSec` (null = whole video / metadata / thumbnail), `confidence` (0..1), `evidence`,
  `remediation`, `meta` (JSON).
- **`ChannelAssetHash`** (channel_asset_hashes): `kind` (own/reference), `platform`, `channelName`,
  `externalId` (unique per platform), `url`, `title`, `titleNorm`, `filePath`, `fileSha256`, `frameHashes`
  (JSON hex list), `durationSec`, `hashStatus` (none/pending/done/failed), `hashError`.

## 4. Channel Safety Score (0-100)

`lib/risk/aggregate.ts` → `SCORE_WEIGHTS`:

- Each flag costs `BASE_PENALTY[severity] × confidence`: **CRITICAL 30, WARNING 10, INFO 2**.
- Inside one category, flags are sorted by cost and the n-th is multiplied by **0.6^(n-1)**, so twenty
  profanity hits can't outweigh one DMCA match (a category's total converges to 2.5× its first flag).
- Any CRITICAL with confidence ≥ **0.75** caps the score at **49**.
- `score = clamp(round(100 − Σ penalties), 0, 100)`.
- Verdict: ≥85 *safe*, 60-84 *review*, 40-59 *high risk*, <40 *do not upload*; any CRITICAL with a score under 50 is also *do not upload*.
- **Coverage** = share of content checks that ran. The UI warns when it's below 80 %: the score only reflects
  the checks that ran.

## 5. API

| Route | Purpose |
| --- | --- |
| `POST /api/risk/upload` | Raw body = the video, header `X-File-Name`. Streams to `RISK_WORK_DIR/uploads`, returns `{uploadId}`. |
| `POST /api/risk/scans` | `{source:"upload", uploadId}` · `{source:"url", url}` · `{source:"path", path}` plus `title, description, tags, rumbleLicense`. Returns `{id}` (202). |
| `GET /api/risk/scans` / `GET /api/risk/scans/:id` | List / full report (scan, checks, flags, transcript preview). |
| `POST /api/risk/scans/:id {action:"rerun"}`, `DELETE /api/risk/scans/:id` | Re-queue (e.g. after adding keys) / delete. |
| `GET /api/risk/scans/:id/media`, `/thumbnail` | Range-enabled stream for the preview player (local disk, else proxied from the worker). |
| `GET/POST/DELETE /api/risk/assets` | List / register (one or `{assets:[...]}`) / remove channel assets. With `filePath` or `url` and no hashes, the worker hashes it. |
| `GET /api/risk/capabilities` | Which modules are installed / configured. |
| Worker: `POST /v1/risk/kick`, `GET /v1/risk/capabilities`, `GET /v1/risk/scans/:id/media` | Bearer `WORKER_API_TOKEN`. |

CLI: `npm run risk:scan -- video.mp4 [--title ...] [--json] [--save]` runs one scan without the web app;
`npm run risk:assets -- --channel-url https://www.youtube.com/@you/videos [--hash]` or `--folder <dir>`
registers your other channels' videos.

## 6. Setup on Windows (your PC)

1. **ffmpeg** is already installed for the Video Generator. **yt-dlp**: `winget install yt-dlp.yt-dlp`
   (or `pip install yt-dlp`).
2. **Python 3.11 or 3.12** from python.org (tick "Add to PATH"). Then, in PowerShell:
   ```powershell
   cd C:\Rumble-Video-tool\Reseach-tool\scanner-py
   python -m venv .venv
   .venv\Scripts\python -m pip install --upgrade pip
   .venv\Scripts\python -m pip install -r requirements.txt
   ```
   First transcription downloads the Whisper model (~150 MB for `base`). NudeNet ships its model in the wheel.
3. **Tesseract OCR**: install the UB-Mannheim Windows build to `C:\Program Files\Tesseract-OCR` (auto-detected),
   or set `TESSERACT_CMD`.
4. `.env`: `RISK_PYTHON_BIN=C:\Rumble-Video-tool\Reseach-tool\scanner-py\.venv\Scripts\python.exe`. Optional
   keys: `ACRCLOUD_*` or `AUDD_API_TOKEN`, `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL`.
5. Restart the worker (it applies the migration on start) and the dev server, open `/risk-scanner`. The
   "Scanner modules" box shows what's ready.

Upload scans need the web app and worker on the same disk (true on your PC). On a Vercel deployment use URL
scans; Vercel can't accept large uploads.

## 7. Costs (as of Nov 2026, check the providers)

- **AudD**: 300 free requests (14-day trial); Indie $5/month incl. 1,000 requests, then $5 per 1,000.
  One request = one 12 s chunk, so a 10-min video fully scanned = 50 requests ≈ $0.25; with the default
  30-chunk cap ≈ $0.15.
- **ACRCloud**: 14-day free trial; usage-based per recognition, rates shown only in the console / by sales.
- **LLM**: one 10-min video ≈ 2-4k input tokens per batch, usually 1 batch. gpt-4o-mini ($0.15 / $0.60 per
  1M tokens) ≈ $0.001 per video. Groq `openai/gpt-oss-20b` ($0.075 / $0.30) is cheaper; a local Ollama model
  is free.
- **Sightengine** (optional NSFW API): paid per operation; local NudeNet is free.
- Everything else (ffmpeg, faster-whisper, pHash, Tesseract, NudeNet) runs locally for free.

## 8. Limitations

- Fingerprint APIs only recognise what's in their catalogue, and the sample cap can skip a short song.
  No match ≠ licensed.
- pHash finds near-identical frames, not re-edited / cropped / mirrored footage. The reference library is only
  as good as what you register.
- OCR misses stylised or tiny logos; graphic violence without words isn't detected (no gore vision model).
- Whisper `base` mishears names and numbers (and synthetic voices); use `small` for accuracy.
- The LLM can be wrong both ways, and defamation depends on facts it can't verify.
- Rumble's policies change; the keyword lists and thresholds are a starting point to tune.
