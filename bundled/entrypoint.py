#!/usr/bin/env python3
"""Bundled stdio entrypoint for Lark Parser Language Server."""

from __future__ import annotations

import sys
from pathlib import Path

BUNDLED_DIR = Path(__file__).resolve().parent
LIBS_DIR = BUNDLED_DIR / "libs"

if str(BUNDLED_DIR) not in sys.path:
    sys.path.insert(0, str(BUNDLED_DIR))
if str(LIBS_DIR) not in sys.path:
    sys.path.insert(0, str(LIBS_DIR))


def run() -> None:
    try:
        from lark_parser_language_server.__main__ import main
    except ImportError as exc:
        sys.stderr.write(
            f"Failed to import bundled Lark Parser Language Server: {exc}\n"
        )
        sys.exit(1)

    main()


if __name__ == "__main__":
    run()
