#!/usr/bin/env python3
# Copyright 2024 Google LLC
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     https://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

"""Reports per-backend latency and question-count metrics from JSONL logs."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

_SAMPLE_ROOT = Path(__file__).resolve().parent.parent
if str(_SAMPLE_ROOT) not in sys.path:
    sys.path.insert(0, str(_SAMPLE_ROOT))

from server.metrics import (  # noqa: E402
    DEFAULT_LOG_PATH,
    compute_latency_summary,
    load_jsonl_rows,
)


def format_markdown_table(summary: dict[str, dict[str, object]]) -> str:
    """Formats per-backend metrics as a Markdown table."""
    if not summary:
        return (
            "No matching batches found (pass --include-standin to include stand-in"
            " rows)."
        )
    has_extractor = any(
        float(stats.get("extractor_p50_ms", 0.0)) > 0.0
        or float(stats.get("extractor_p95_ms", 0.0)) > 0.0
        for stats in summary.values()
    )
    ext_header = " Extractor p50/p95 (ms) |" if has_extractor else ""
    ext_align = " ---: |" if has_extractor else ""
    lines = [
        (
            "| Backend | Batches | p50 (ms) | p95 (ms) |"
            f"{ext_header}"
            " Median Qs | Below Threshold | Fallback | Router Skips (Saved Qs) |"
        ),
        f"| :--- | ---: | ---: | ---: |{ext_align} ---: | ---: | ---: | :--- |",
    ]
    for backend, stats in summary.items():
        below_pct = f"{float(stats['below_threshold_share']) * 100:.1f}%"
        fb_pct = f"{float(stats['fallback_share']) * 100:.1f}%"
        skip_str = (
            f"{stats['router_skip_count']} (-{stats['router_skip_saved_questions']} Qs)"
        )
        ext_cell = (
            f" {stats.get('extractor_p50_ms', 0.0)}/{stats.get('extractor_p95_ms', 0.0)} |"
            if has_extractor
            else ""
        )
        lines.append(
            f"| {backend} | {stats['batches']} | {stats['p50_ms']} | {stats['p95_ms']}"
            f" |{ext_cell} {stats['median_questions']} | {below_pct} | {fb_pct}"
            f" | {skip_str} |"
        )
    return "\n".join(lines)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "Compute per-backend latency and question statistics from batches.jsonl."
        )
    )
    parser.add_argument(
        "--log",
        type=Path,
        default=DEFAULT_LOG_PATH,
        help="Path to the JSONL batch log file.",
    )
    parser.add_argument(
        "--include-standin",
        action="store_true",
        help=(
            "Include RuleStandIn rows (excluded by default; never publish stand-in"
            " numbers)."
        ),
    )
    parser.add_argument(
        "--json",
        action="store_true",
        help="Emit JSON output instead of a Markdown table.",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    rows = load_jsonl_rows(args.log)
    summary = compute_latency_summary(rows, include_standin=args.include_standin)
    if args.json:
        print(json.dumps(summary, indent=2))
    else:
        print(format_markdown_table(summary))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
