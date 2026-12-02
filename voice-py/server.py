"""Local voice-clone sidecar.

Chatterbox (Resemble AI, MIT) is the default. OpenVoice V2 (MIT) is optional.
This process refuses Coqui XTTS-v2 and F5-TTS. Those weights are not licensed
for a monetized channel.

The server starts even when the models are not installed. A clone request then
returns a clear error instead of crashing the video desk.
"""

from __future__ import annotations

import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


PORT = int(os.environ.get("VOICE_PORT", "8095"))


def clone_chatterbox(text: str, sample: str, dest: Path, rate: float) -> None:
    import torch
    from chatterbox.tts import ChatterboxTTS

    device = "cuda" if torch.cuda.is_available() else "cpu"
    model = ChatterboxTTS.from_pretrained(device=device)
    wav = model.generate(text, audio_prompt_path=sample)
    import soundfile as sf

    audio = wav.detach().cpu().numpy()
    if audio.ndim > 1:
        audio = audio.squeeze()
    if rate and rate != 1:
        audio = audio  # rate is applied by ffmpeg loudnorm on the Node side
    sf.write(dest, audio, model.sr)


def clone_openvoice(text: str, sample: str, dest: Path) -> None:
    ckpt = os.environ.get("OPENVOICE_CKPT", "").strip()
    if not ckpt:
        raise RuntimeError("OpenVoice V2 is optional. Set OPENVOICE_CKPT to the MIT checkpoint folder.")
    try:
        import openvoice  # noqa: F401
    except Exception as error:  # pragma: no cover - optional install
        raise RuntimeError(
            "OpenVoice V2 is not installed. It is MIT. Do not substitute Coqui XTTS-v2 or F5-TTS."
        ) from error
    raise RuntimeError(
        f"OpenVoice V2 import succeeded, but this sidecar does not auto-download weights. Point OPENVOICE_CKPT at {ckpt} and follow the upstream MIT example."
    )


class Handler(BaseHTTPRequestHandler):
    def _json(self, code: int, payload: dict) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:  # noqa: N802
        if self.path.startswith("/health"):
            self._json(200, {"ok": True, "engines": ["chatterbox", "openvoice"], "commercial": "MIT only"})
            return
        self._json(404, {"error": "not found"})

    def do_POST(self) -> None:  # noqa: N802
        if not self.path.startswith("/clone"):
            self._json(404, {"error": "not found"})
            return
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length) if length else b"{}"
        try:
            job = json.loads(raw.decode("utf-8"))
        except json.JSONDecodeError:
            self._json(400, {"error": "JSON body required."})
            return
        text = str(job.get("text") or "").strip()
        sample = str(job.get("samplePath") or "").strip()
        engine = str(job.get("engine") or "chatterbox").strip().lower()
        rate = float(job.get("rate") or 1)
        if engine in {"xtts", "xtts-v2", "coqui", "f5", "f5-tts"}:
            self._json(400, {"error": "That model is not allowed. Use Chatterbox or OpenVoice V2, both MIT."})
            return
        if not text or not sample:
            self._json(400, {"error": "text and samplePath are required."})
            return
        if not Path(sample).is_file():
            self._json(400, {"error": f"Sample not found: {sample}"})
            return
        dest = Path(os.environ.get("VOICE_OUT", "storage/voices")) / "clone-preview.wav"
        dest.parent.mkdir(parents=True, exist_ok=True)
        try:
            if engine == "openvoice":
                clone_openvoice(text, sample, dest)
            else:
                clone_chatterbox(text, sample, dest, rate)
        except Exception as error:  # pragma: no cover - depends on local wheels
            self._json(503, {"error": str(error)})
            return
        data = dest.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", "audio/wav")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, fmt: str, *args) -> None:
        print(f"[voice-py] {fmt % args}")


def main() -> None:
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"Voice sidecar on http://127.0.0.1:{PORT}. Chatterbox MIT, OpenVoice V2 MIT. XTTS and F5 are refused.")
    server.serve_forever()


if __name__ == "__main__":
    main()
