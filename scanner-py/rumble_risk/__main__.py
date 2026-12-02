"""CLI entry: python -m rumble_risk {probe|transcribe|phash|ocr|nsfw} --request req.json

Every command prints exactly one JSON object on the last stdout line.
Missing optional dependencies return {"skipped": true, "reason": "..."} (exit 0)
so the Node orchestrator can mark the check as skipped instead of failing.
"""
from __future__ import annotations

import argparse
import json
import sys
import traceback


def _emit(obj: dict) -> None:
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="rumble_risk")
    parser.add_argument("command", choices=["probe", "transcribe", "phash", "ocr", "nsfw"])
    parser.add_argument("--request", help="Path to a JSON request file", default=None)
    args = parser.parse_args(argv)
    request: dict = {}
    if args.request:
        with open(args.request, "r", encoding="utf-8") as fh:
            request = json.load(fh)

    from . import commands  # imported lazily so `probe` works without heavy deps

    try:
        handler = getattr(commands, args.command)
        _emit(handler(request))
        return 0
    except commands.Skipped as exc:  # optional dependency missing
        _emit({"skipped": True, "reason": str(exc)})
        return 0
    except Exception as exc:  # noqa: BLE001 - report any failure as JSON
        traceback.print_exc(file=sys.stderr)
        _emit({"error": f"{type(exc).__name__}: {exc}"})
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
