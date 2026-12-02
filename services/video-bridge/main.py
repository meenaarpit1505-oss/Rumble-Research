"""
Optional Local FastAPI Video Bridge for Rumble Radar (/video-generator).
Wraps open-source local models:
  - Kokoro-82M TTS (/tts and /v1/audio/speech)
  - faster-whisper word-level transcription (/transcribe)
  - MuseTalk portrait lip-sync (/avatar/musetalk)

The Node.js worker and /video-generator UI work 100% without this service
by falling back to deterministic local mocks. Start this bridge when you
want neural local TTS, Whisper word alignment, or MuseTalk lip-sync.
"""

import base64
import math
import os
import subprocess
import tempfile
import wave
from pathlib import Path
from typing import List, Optional

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

app = FastAPI(
    title="Rumble Radar Local Video Bridge",
    version="1.0.0",
    description="Local-first bridge for Kokoro TTS, faster-whisper word timestamps, and MuseTalk lip-sync.",
)


class TTSRequest(BaseModel):
    text: Optional[str] = None
    input: Optional[str] = None
    voice: str = "af_heart"
    outputPath: Optional[str] = None


class TranscribeRequest(BaseModel):
    audioPath: str
    fps: int = 30


class MuseTalkRequest(BaseModel):
    avatarPath: str
    audioPath: str
    outputPath: Optional[str] = None


def _synthesize_fallback_wav(text: str, out_path: Path) -> None:
    words = [w for w in text.split() if w.strip()]
    duration_sec = max(4.0, len(words) / 2.45)
    sample_rate = 24000
    total_samples = int(duration_sec * sample_rate)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(out_path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        frames = bytearray(total_samples * 2)
        for i in range(total_samples):
            t = i / sample_rate
            val = int(math.sin(2.0 * math.pi * 150.0 * t) * 900)
            frames[2 * i] = val & 0xFF
            frames[2 * i + 1] = (val >> 8) & 0xFF
        wf.writeframes(bytes(frames))


@app.get("/health")
def health():
    kokoro_installed = False
    whisper_installed = False
    try:
        import kokoro  # type: ignore # noqa: F401
        kokoro_installed = True
    except ImportError:
        pass

    try:
        import faster_whisper  # type: ignore # noqa: F401
        whisper_installed = True
    except ImportError:
        pass

    musetalk_dir = os.environ.get("MUSETALK_ROOT", "")
    return {
        "ok": True,
        "kokoro": kokoro_installed,
        "faster_whisper": whisper_installed,
        "musetalk": bool(musetalk_dir and Path(musetalk_dir).exists()),
    }


@app.post("/tts")
@app.post("/v1/audio/speech")
def synthesize_speech(req: TTSRequest):
    spoken_text = (req.text or req.input or "").strip()
    if not spoken_text:
        raise HTTPException(status_code=400, detail="text is required")

    target_path = (
        Path(req.outputPath)
        if req.outputPath
        else Path(tempfile.gettempdir()) / f"kokoro_{os.getpid()}.wav"
    )
    target_path.parent.mkdir(parents=True, exist_ok=True)

    try:
        from kokoro import KPipeline  # type: ignore
        import soundfile as sf  # type: ignore
        import numpy as np  # type: ignore

        pipeline = KPipeline(lang_code=req.voice[:1] or "a")
        chunks = []
        for _, _, audio in pipeline(spoken_text, voice=req.voice, speed=1.0):
            chunks.append(audio)
        if chunks:
            merged = np.concatenate(chunks)
            sf.write(str(target_path), merged, 24000)
        else:
            _synthesize_fallback_wav(spoken_text, target_path)
    except Exception:
        _synthesize_fallback_wav(spoken_text, target_path)

    raw_bytes = target_path.read_bytes()
    return {
        "ok": True,
        "audioPath": str(target_path),
        "audioBase64": base64.b64encode(raw_bytes).decode("ascii"),
    }


@app.post("/transcribe")
def transcribe_words(req: TranscribeRequest):
    audio_file = Path(req.audioPath)
    if not audio_file.exists():
        raise HTTPException(status_code=404, detail="audioPath does not exist")

    try:
        from faster_whisper import WhisperModel  # type: ignore

        model_size = os.environ.get("WHISPER_MODEL", "base.en")
        model = WhisperModel(model_size, device="cpu", compute_type="int8")
        segments, _ = model.transcribe(str(audio_file), word_timestamps=True)
        words: List[dict] = []
        for segment in segments:
            for w in segment.words or []:
                token = (w.word or "").strip()
                if not token:
                    continue
                start_frame = max(0, int(round(w.start * req.fps)))
                end_frame = max(start_frame + 1, int(round(w.end * req.fps)))
                words.append(
                    {
                        "word": token,
                        "start": w.start,
                        "end": w.end,
                        "startFrame": start_frame,
                        "endFrame": end_frame,
                    }
                )
        return {"ok": True, "words": words}
    except Exception as exc:
        raise HTTPException(
            status_code=503,
            detail=f"faster-whisper not available ({exc}). Node worker will use estimated word timings.",
        )


@app.post("/avatar/musetalk")
def sync_avatar(req: MuseTalkRequest):
    avatar_file = Path(req.avatarPath)
    audio_file = Path(req.audioPath)
    if not avatar_file.exists() or not audio_file.exists():
        raise HTTPException(status_code=404, detail="avatarPath and audioPath must exist")

    target_path = (
        Path(req.outputPath)
        if req.outputPath
        else Path(tempfile.gettempdir()) / f"musetalk_{os.getpid()}.mp4"
    )
    target_path.parent.mkdir(parents=True, exist_ok=True)

    musetalk_cmd = os.environ.get("MUSETALK_CMD", "").strip()
    if musetalk_cmd:
        cmd = [
            musetalk_cmd,
            "--source_image",
            str(avatar_file),
            "--driven_audio",
            str(audio_file),
            "--result_dir",
            str(target_path.parent),
            "--output",
            str(target_path),
        ]
        subprocess.run(cmd, check=True, timeout=180)
        if target_path.exists():
            return {
                "ok": True,
                "outputPath": str(target_path),
                "videoBase64": base64.b64encode(target_path.read_bytes()).decode("ascii"),
            }

    raise HTTPException(
        status_code=503,
        detail="MuseTalk weights/command not configured. Node worker will use static portrait talking glow.",
    )
