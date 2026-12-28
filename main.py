"""Sandbox entrypoint: copy PREDICTED.json to /output/PREDICTED.json.

Stdlib only, no network, no secrets. The live bot (bot.mjs) runs on the
entrant's own machine; nothing else here is scored.
"""
import os
import shutil
import sys


def main() -> int:
    here = os.path.dirname(os.path.abspath(__file__))
    src = os.path.join(os.environ.get("MAKEFUN_BOT_DIR", here), "PREDICTED.json")
    if not os.path.exists(src):
        src = os.path.join(here, "PREDICTED.json")
    out_dir = os.environ.get("MAKEFUN_OUTPUT_DIR", "/output")
    os.makedirs(out_dir, exist_ok=True)
    try:
        shutil.copyfile(src, os.path.join(out_dir, "PREDICTED.json"))
    except OSError as exc:
        print(f"PREDICTED.json copy failed: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
