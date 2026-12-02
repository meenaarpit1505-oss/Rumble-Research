# Local Video Bridge (`/services/video-bridge`)

This optional Python FastAPI microservice connects local open-source speech and avatar models to the Rumble Radar **Video Generator** (`/video-generator`):

1. **Kokoro-82M TTS** (`POST /tts` or `POST /v1/audio/speech`) — fast, natural local text-to-speech.
2. **faster-whisper** (`POST /transcribe`) — word-level `{word, startFrame, endFrame}` timestamp extraction.
3. **MuseTalk** (`POST /avatar/musetalk`) — portrait-to-lip-sync talking head generation.

> **100% Optional**: The Next.js dashboard and Node.js worker run completely without this Python bridge! When this bridge is not running, the worker automatically falls back to its built-in deterministic storyboarder, local WAV speech-cadence generator, word-length timestamp estimator, and audio-reactive portrait glow animation.

## Quick Start

```bash
cd services/video-bridge
python -m venv .venv
# Windows PowerShell:
.\.venv\Scripts\Activate.ps1
# macOS / Linux:
# source .venv/bin/activate

pip install -r requirements.txt
# Optional: install neural TTS and Whisper models
pip install kokoro faster-whisper

uvicorn main:app --host 127.0.0.1 --port 8090
```

## Connect to Rumble Radar `.env`

Add these URLs to your root `.env` file and restart `npm run worker`:

```env
KOKORO_URL="http://127.0.0.1:8090"
WHISPER_URL="http://127.0.0.1:8090"
MUSETALK_URL="http://127.0.0.1:8090"
```

Open [http://127.0.0.1:38471/setup](http://127.0.0.1:38471/setup) to verify that Kokoro, Whisper, and MuseTalk report **Ready**.
