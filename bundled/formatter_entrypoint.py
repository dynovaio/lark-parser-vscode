#!/usr/bin/env python3
"""Stateless JSON stdin/stdout bridge for lark-parser-formatter."""

from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Callable
from pathlib import Path
from typing import Any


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


def _make_edit_dict(
    start_line: int,
    start_char: int,
    end_line: int,
    end_char: int,
    new_text: str,
) -> dict[str, Any]:
    return {
        "range": {
            "start": {"line": start_line, "character": start_char},
            "end": {"line": end_line, "character": end_char},
        },
        "newText": new_text,
    }


def _compute_range_bounds_1b(args: argparse.Namespace) -> tuple[int, int]:
    start_line_1b = max(1, args.start_line + 1)
    if args.end_line > args.start_line and (args.end_character or 0) == 0:
        end_line_1b = args.end_line
    else:
        end_line_1b = args.end_line + 1
    return start_line_1b, max(start_line_1b, end_line_1b)


def _format_range_edits(
    args: argparse.Namespace,
    normalized_source: str,
    raw_lines: list[str],
    has_crlf: bool,
    config: Any,
    compute_range_edit_fn: Callable[..., Any],
) -> list[dict[str, Any]]:
    start_1b, end_1b = _compute_range_bounds_1b(args)
    edit = compute_range_edit_fn(normalized_source, start_1b, end_1b, config)
    if edit is None:
        return []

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

    if new_text == original_slice and not has_crlf:
        return []

    return [_make_edit_dict(start_idx, 0, end_line_0b, end_char_0b, new_text)]


def _format_full_edits(
    args: argparse.Namespace,
    normalized_source: str,
    raw_lines: list[str],
    has_crlf: bool,
    config: Any,
    format_text_fn: Callable[..., str],
) -> list[dict[str, Any]]:
    new_text = format_text_fn(normalized_source, config)
    if not args.insert_final_newline:
        new_text = new_text.rstrip("\n")
    if new_text == normalized_source and not has_crlf:
        return []

    last_idx = len(raw_lines) - 1
    return [_make_edit_dict(0, 0, last_idx, len(raw_lines[last_idx]), new_text)]


def _write_json(payload: dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(payload))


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
        _write_json({"ok": True, "edits": []})
        return

    raw_lines = [line.rstrip("\r") for line in raw_source.split("\n")]
    normalized_source = raw_source.replace("\r\n", "\n")
    has_crlf = "\r\n" in raw_source
    discovery_path = Path(args.source_path) if args.source_path else None
    config = FormatterConfig.discover(discovery_path).with_lsp_options(
        tab_size=args.tab_size,
        insert_spaces=args.insert_spaces,
    )

    try:
        is_range = args.start_line is not None and args.end_line is not None
        edits = (
            _format_range_edits(
                args,
                normalized_source,
                raw_lines,
                has_crlf,
                config,
                compute_range_edit,
            )
            if is_range
            else _format_full_edits(
                args,
                normalized_source,
                raw_lines,
                has_crlf,
                config,
                format_text,
            )
        )
    except FormatterError as exc:
        _write_json({"ok": False, "edits": [], "error": str(exc)})
        return

    _write_json({"ok": True, "edits": edits})


if __name__ == "__main__":
    main()
