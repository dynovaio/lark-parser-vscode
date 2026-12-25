#!/usr/bin/env python3
"""Stateless JSON stdin/stdout bridge for lark-parser-formatter."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path


def _configure_sys_path(use_bundled: bool) -> None:
    bundled_dir = Path(__file__).resolve().parent
    libs_dir = str(bundled_dir / "libs")
    if libs_dir in sys.path:
        sys.path.remove(libs_dir)
    if use_bundled:
        sys.path.insert(0, libs_dir)
    else:
        sys.path.append(libs_dir)


def _parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Lark Parser Formatter VS Code bridge")
    parser.add_argument(
        "--version",
        action="store_true",
        help="Print formatter version and exit",
    )
    parser.add_argument(
        "--use-bundled",
        action="store_true",
        help="Prefer bundled/libs packages",
    )
    parser.add_argument(
        "--source-path",
        type=str,
        default="",
        help="Document or workspace path for TOML config discovery",
    )
    parser.add_argument("--tab-size", type=int, default=4, help="Editor tabSize")
    parser.add_argument(
        "--insert-spaces",
        action=argparse.BooleanOptionalAction,
        default=True,
    )
    parser.add_argument(
        "--insert-final-newline",
        action=argparse.BooleanOptionalAction,
        default=True,
    )
    parser.add_argument(
        "--start-line",
        type=int,
        default=None,
        help="0-based range start line",
    )
    parser.add_argument(
        "--end-line",
        type=int,
        default=None,
        help="0-based range end line",
    )
    parser.add_argument(
        "--end-character",
        type=int,
        default=None,
        help="0-based range end character",
    )
    return parser.parse_args()


def main() -> None:
    args = _parse_args()
    _configure_sys_path(use_bundled=args.use_bundled)

    try:
        import lark_parser_formatter
        from lark_parser_formatter import (
            FormatterConfig,
            FormatterError,
            compute_range_edit,
            format_text,
        )
    except ImportError as exc:
        sys.stderr.write(f"Failed to import lark_parser_formatter: {exc}\n")
        sys.exit(1)

    if args.version:
        sys.stdout.write(f"{lark_parser_formatter.__version__}\n")
        return

    raw_source = sys.stdin.buffer.read().decode("utf-8")
    if not raw_source:
        sys.stdout.write(json.dumps({"ok": True, "edits": []}))
        return

    raw_lines = [line.rstrip("\r") for line in raw_source.split("\n")]
    normalized_source = raw_source.replace("\r\n", "\n")

    discovery_path = Path(args.source_path) if args.source_path else None
    config = FormatterConfig.discover(discovery_path).with_lsp_options(
        tab_size=args.tab_size,
        insert_spaces=args.insert_spaces,
    )

    try:
        if args.start_line is not None and args.end_line is not None:
            start_line_1b = max(1, args.start_line + 1)
            if args.end_line > args.start_line and (args.end_character or 0) == 0:
                end_line_1b = args.end_line
            else:
                end_line_1b = args.end_line + 1
            end_line_1b = max(start_line_1b, end_line_1b)

            edit = compute_range_edit(
                normalized_source,
                start_line_1b,
                end_line_1b,
                config,
            )
            if edit is None:
                sys.stdout.write(json.dumps({"ok": True, "edits": []}))
                return

            norm_lines = normalized_source.split("\n")
            start_idx = edit.start_line - 1
            if edit.end_line < len(norm_lines):
                end_line_0b = edit.end_line
                end_char_0b = 0
                new_text = edit.new_text
                original_slice = "".join(
                    f"{line}\n" for line in norm_lines[start_idx : edit.end_line]
                )
            else:
                end_line_0b = len(raw_lines) - 1
                end_char_0b = len(raw_lines[end_line_0b])
                new_text = (
                    edit.new_text.rstrip("\n")
                    if not args.insert_final_newline
                    else edit.new_text
                )
                original_slice = "\n".join(norm_lines[start_idx:])

            if new_text == original_slice and "\r\n" not in raw_source:
                sys.stdout.write(json.dumps({"ok": True, "edits": []}))
                return

            edits = [
                {
                    "range": {
                        "start": {"line": start_idx, "character": 0},
                        "end": {"line": end_line_0b, "character": end_char_0b},
                    },
                    "newText": new_text,
                }
            ]
        else:
            new_text = format_text(normalized_source, config)
            if not args.insert_final_newline:
                new_text = new_text.rstrip("\n")
            if new_text == normalized_source and "\r\n" not in raw_source:
                sys.stdout.write(json.dumps({"ok": True, "edits": []}))
                return

            last_idx = len(raw_lines) - 1
            edits = [
                {
                    "range": {
                        "start": {"line": 0, "character": 0},
                        "end": {"line": last_idx, "character": len(raw_lines[last_idx])},
                    },
                    "newText": new_text,
                }
            ]
    except FormatterError as exc:
        sys.stdout.write(json.dumps({"ok": False, "edits": [], "error": str(exc)}))
        return

    sys.stdout.write(json.dumps({"ok": True, "edits": edits}))


if __name__ == "__main__":
    main()
