"""Command implementations. Heavy imports happen inside each function."""
from __future__ import annotations

import importlib
import os
import shutil
from typing import Any


class Skipped(Exception):
    """Raised when an optional dependency is missing."""


def _require(module: str, pip_name: str | None = None):
    try:
        return importlib.import_module(module)
    except ImportError as exc:
        raise Skipped(f"Python package '{pip_name or module}' is not installed ({exc}). pip install {pip_name or module}") from exc


def _version(module: str) -> str | None:
    try:
        from importlib.metadata import version

        return version(module)
    except Exception:  # noqa: BLE001
        return None


# ---------------------------------------------------------------- probe
def probe(req: dict) -> dict:
    import sys

    modules: dict[str, Any] = {}
    for mod, dist in [("faster_whisper", "faster-whisper"), ("imagehash", "ImageHash"), ("PIL", "Pillow"), ("pytesseract", "pytesseract"), ("paddleocr", "paddleocr"), ("nudenet", "nudenet")]:
        try:
            importlib.import_module(mod)
            modules[dist] = {"ok": True, "version": _version(dist)}
        except Exception as exc:  # noqa: BLE001
            modules[dist] = {"ok": False, "error": str(exc)[:200]}
    tess: dict[str, Any] = {"ok": False}
    cmd = _tesseract_cmd(req.get("tesseractCmd"))
    if cmd:
        tess = {"ok": True, "version": cmd}
    else:
        tess = {"ok": False, "error": "tesseract binary not found (install Tesseract OCR or set TESSERACT_CMD)"}
    return {"python": sys.version.split()[0], "modules": modules, "tesseract": tess}


# ---------------------------------------------------------------- transcribe
def _load_wav_16k(path: str):
    """Return a float32 numpy array for a 16 kHz mono 16-bit WAV, or the path if it isn't one."""
    import wave

    try:
        import numpy as np

        with wave.open(path, "rb") as w:
            if w.getframerate() != 16000 or w.getnchannels() != 1 or w.getsampwidth() != 2:
                return path
            raw = w.readframes(w.getnframes())
        return np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    except Exception:  # noqa: BLE001 - let faster-whisper try its own decoder
        return path

def transcribe(req: dict) -> dict:
    fw = _require("faster_whisper", "faster-whisper")
    audio = req["audio"]
    model_name = req.get("model") or "base"
    device = req.get("device") or "auto"
    compute_type = req.get("computeType") or "int8"
    model = fw.WhisperModel(model_name, device=device, compute_type=compute_type)
    # The orchestrator always hands us a 16 kHz mono PCM WAV. Decoding it here with the
    # stdlib avoids PyAV version mismatches inside faster-whisper's own decoder.
    source = _load_wav_16k(audio)
    segments, info = model.transcribe(source, word_timestamps=True, vad_filter=True, beam_size=5, condition_on_previous_text=False)
    out = []
    for i, seg in enumerate(segments):
        words = [
            {"word": w.word.strip(), "start": round(float(w.start), 2), "end": round(float(w.end), 2), "prob": round(float(w.probability), 3)}
            for w in (seg.words or [])
            if w.word and w.word.strip()
        ]
        out.append({"id": i, "start": round(float(seg.start), 2), "end": round(float(seg.end), 2), "text": seg.text.strip(), "words": words})
    return {"language": getattr(info, "language", None), "durationSec": round(float(getattr(info, "duration", 0.0) or 0.0), 2), "segments": out}


# ---------------------------------------------------------------- phash
def phash(req: dict) -> dict:
    imagehash = _require("imagehash", "ImageHash")
    pil = _require("PIL.Image", "Pillow")
    from PIL import ImageFilter, ImageStat

    hashes = []
    for path in req.get("images", []):
        with pil.open(path) as im:
            rgb = im.convert("RGB")
            # "detail" = mean edge strength of a 64x64 grayscale thumbnail. Flat slides and
            # black frames score low; their pHashes collide across unrelated videos.
            small = rgb.convert("L").resize((64, 64))
            detail = ImageStat.Stat(small.filter(ImageFilter.FIND_EDGES)).mean[0]
            hashes.append({"path": path, "phash": str(imagehash.phash(rgb)), "detail": round(float(detail), 2)})
    return {"hashes": hashes}


# ---------------------------------------------------------------- ocr
def _tesseract_cmd(explicit: str | None) -> str | None:
    if explicit and os.path.exists(explicit):
        return explicit
    found = shutil.which("tesseract")
    if found:
        return found
    default_win = r"C:\Program Files\Tesseract-OCR\tesseract.exe"
    return default_win if os.path.exists(default_win) else None


def _prep(img):
    """Upscale small frames and convert to grayscale: tesseract reads overlays better."""
    from PIL import ImageOps

    g = ImageOps.grayscale(img)
    if g.width < 1280:
        scale = 1280 / g.width
        g = g.resize((1280, int(g.height * scale)))
    return g


def _ocr_tesseract(images: list[str], cmd: str | None) -> dict:
    pytesseract = _require("pytesseract")
    pil = _require("PIL.Image", "Pillow")
    tcmd = _tesseract_cmd(cmd)
    if not tcmd:
        raise Skipped("Tesseract OCR binary not found. Install it (Windows: UB-Mannheim build) or set TESSERACT_CMD.")
    pytesseract.pytesseract.tesseract_cmd = tcmd
    frames = []
    for path in images:
        with pil.open(path) as im:
            data = pytesseract.image_to_data(_prep(im.convert("RGB")), config="--psm 11", output_type=pytesseract.Output.DICT)
        words, confs = [], []
        for text, conf in zip(data.get("text", []), data.get("conf", [])):
            try:
                c = float(conf)
            except (TypeError, ValueError):
                c = -1
            t = (text or "").strip()
            if t and c >= 55 and (len(t) > 1 or t.isalnum()):
                words.append(t)
                confs.append(c)
        frames.append({"path": path, "text": " ".join(words), "confidence": round(sum(confs) / len(confs) / 100, 3) if confs else 0})
    return {"engine": "tesseract", "frames": frames}


def _ocr_paddle(images: list[str]) -> dict:
    paddleocr = _require("paddleocr")
    ocr = paddleocr.PaddleOCR(use_angle_cls=False, lang="en", show_log=False)
    frames = []
    for path in images:
        result = ocr.ocr(path, cls=False) or []
        words, confs = [], []
        for page in result:
            for line in page or []:
                text, conf = line[1][0], float(line[1][1])
                if conf >= 0.6:
                    words.append(text)
                    confs.append(conf)
        frames.append({"path": path, "text": " ".join(words), "confidence": round(sum(confs) / len(confs), 3) if confs else 0})
    return {"engine": "paddleocr", "frames": frames}


def ocr(req: dict) -> dict:
    images = req.get("images", [])
    engine = (req.get("engine") or "auto").lower()
    if engine == "paddle":
        return _ocr_paddle(images)
    if engine == "tesseract":
        return _ocr_tesseract(images, req.get("tesseractCmd"))
    try:
        return _ocr_tesseract(images, req.get("tesseractCmd"))
    except Skipped as first:
        try:
            return _ocr_paddle(images)
        except Skipped:
            raise first


# ---------------------------------------------------------------- nsfw
def nsfw(req: dict) -> dict:
    nudenet = _require("nudenet")
    detector = nudenet.NudeDetector()
    frames = []
    for path in req.get("images", []):
        dets = detector.detect(path) or []
        frames.append({"path": path, "detections": [{"label": d.get("class"), "score": round(float(d.get("score", 0)), 3)} for d in dets]})
    return {"frames": frames}
