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

"""CLI summary report for Card Dealer JSONL latency and abstention logs."""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
from collections import Counter, defaultdict
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

_STANDIN_BACKENDS = frozenset({"standin", "mock"})


def is_standin_row(row: Mapping[str, Any]) -> bool:
    """Returns True when a log row came from a stand-in, mock, or regex backend."""
    if bool(row.get("is_standin")):
        return True
    backend = str(row.get("backend", "")).strip().lower()
    if backend in _STANDIN_BACKENDS:
        return True
    model_id = str(row.get("model_id", "")).lower()
    extractor_model = str(row.get("extractor_model", "")).lower()
    return (
        "standin" in model_id
        or "regex" in extractor_model
        or "standin" in extractor_model
    )


def percentile(values: Sequence[float], pct: float) -> float | None:
    """Computes linear-interpolated percentile `pct` in [0, 100] for `values`."""
    if not values:
        return None
    ordered = sorted(float(v) for v in values)
    if len(ordered) == 1:
        return round(ordered[0], 3)
    rank = (len(ordered) - 1) * (pct / 100.0)
    lower = math.floor(rank)
    upper = math.ceil(rank)
    fraction = rank - lower
    interpolated = ordered[lower] + (ordered[upper] - ordered[lower]) * fraction
    return round(interpolated, 3)


def load_records(
    log_path: Path, *, include_standin: bool = False
) -> list[dict[str, Any]]:
    """Loads JSONL batch metric records, excluding stand-in rows by default."""
    if not log_path.is_file():
        return []
    records: list[dict[str, Any]] = []
    with log_path.open("r", encoding="utf-8") as handle:
        for line in handle:
            stripped = line.strip()
            if not stripped:
                continue
            try:
                parsed = json.loads(stripped)
            except json.JSONDecodeError:
                continue
            if not isinstance(parsed, dict):
                continue
            if not include_standin and is_standin_row(parsed):
                continue
            records.append(parsed)
    return records


def _extract_numeric(
    rows: Sequence[Mapping[str, Any]],
    key: str,
    *,
    positive_only: bool = False,
) -> list[float]:
    """Collects finite numeric latency values for `key`."""
    result: list[float] = []
    for row in rows:
        raw = row.get(key)
        if isinstance(raw, bool) or not isinstance(raw, (int, float)):
            continue
        val = float(raw)
        if not math.isfinite(val):
            continue
        if positive_only and val <= 0.0:
            continue
        result.append(val)
    return result


def _summarize_group(backend: str, rows: Sequence[Mapping[str, Any]]) -> dict[str, Any]:
    """Aggregates counts, latencies, upgrade share, and abstentions for one backend."""
    total = len(rows)
    upgraded = sum(1 for row in rows if row.get("outcome") == "upgraded")
    abstained = total - upgraded
    decision_lat = _extract_numeric(rows, "decision_latency_ms")
    extraction_lat = _extract_numeric(rows, "extraction_latency_ms", positive_only=True)
    chat_lat = _extract_numeric(rows, "chat_latency_ms")

    abstain_counts: Counter[str] = Counter()
    for row in rows:
        if row.get("outcome") == "abstained":
            category = str(row.get("abstain_category") or "other")
            abstain_counts[category] += 1

    return {
        "backend": backend,
        "batch_count": total,
        "upgraded_count": upgraded,
        "abstained_count": abstained,
        "upgrade_share": round(upgraded / total, 4) if total else 0.0,
        "decision_latency_ms": {
            "p50": percentile(decision_lat, 50.0),
            "p95": percentile(decision_lat, 95.0),
        },
        "extraction_latency_ms": {
            "p50": percentile(extraction_lat, 50.0),
            "p95": percentile(extraction_lat, 95.0),
        },
        "chat_latency_ms": {
            "p50": percentile(chat_lat, 50.0),
            "p95": percentile(chat_lat, 95.0),
        },
        "abstain_breakdown": dict(sorted(abstain_counts.items())),
    }


def summarize_records(
    records: Sequence[Mapping[str, Any]],
) -> dict[str, Any]:
    """Groups batch records by backend and computes summary metrics."""
    grouped: dict[str, list[Mapping[str, Any]]] = defaultdict(list)
    for row in records:
        backend = str(row.get("backend") or "unknown")
        grouped[backend].append(row)

    backends = {
        backend: _summarize_group(backend, grouped[backend])
        for backend in sorted(grouped)
    }
    return {
        "total_batches": len(records),
        "backends": backends,
    }


def _fmt_ms(value: float | None) -> str:
    return f"{value:.1f}ms" if value is not None else "-"


def format_report(summary: Mapping[str, Any]) -> str:
    """Formats a summary dict into a compact text table."""
    backends = summary.get("backends", {})
    if not backends:
        return "No matching batch records found."
    lines = [
        (
            "Backend        Batches  Upgrade%  Dec p50    Dec p95    Ext p50    Chat"
            " p50   Abstentions"
        ),
        "-" * 92,
    ]
    for name, stats in backends.items():
        upgrade_pct = f"{stats['upgrade_share'] * 100:.1f}%"
        dec = stats["decision_latency_ms"]
        ext = stats["extraction_latency_ms"]
        chat = stats["chat_latency_ms"]
        abstentions = (
            ", ".join(f"{cat}={cnt}" for cat, cnt in stats["abstain_breakdown"].items())
            or "-"
        )
        lines.append(
            f"{name:<14} {stats['batch_count']:<8} {upgrade_pct:<9} "
            f"{_fmt_ms(dec['p50']):<10} {_fmt_ms(dec['p95']):<10} "
            f"{_fmt_ms(ext['p50']):<10} {_fmt_ms(chat['p50']):<10} {abstentions}"
        )
    return "\n".join(lines)


def build_parser() -> argparse.ArgumentParser:
    """Builds the CLI argument parser."""
    default_log = os.environ.get("CARD_DEALER_LOG_PATH", "logs/batches.jsonl")
    parser = argparse.ArgumentParser(
        description="Summarize Card Dealer JSONL latency and abstention metrics."
    )
    parser.add_argument(
        "--log",
        type=Path,
        default=Path(default_log),
        help="Path to the JSONL batch metrics file.",
    )
    parser.add_argument(
        "--include-standin",
        action="store_true",
        help="Include standin, mock, and regex rows (excluded by default).",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        dest="as_json",
        help="Emit the summary as formatted JSON.",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    """CLI entrypoint."""
    args = build_parser().parse_args(argv)
    records = load_records(args.log, include_standin=args.include_standin)
    summary = summarize_records(records)
    if args.as_json:
        sys.stdout.write(f"{json.dumps(summary, indent=2)}\n")
    else:
        sys.stdout.write(f"{format_report(summary)}\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
