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

"""Structured JSONL batch logger and latency summary helpers."""

from __future__ import annotations

import asyncio
import json
import math
from collections import defaultdict
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from .contracts import BatchOutcome

_SAMPLE_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_LOG_PATH = _SAMPLE_ROOT / "logs" / "batches.jsonl"


@dataclass(frozen=True)
class BatchLogEntry:
    """One recorded decision batch line written to `logs/batches.jsonl`."""

    timestamp: str
    demo: str
    backend: str
    model_id: str
    stage: str
    text_len: int
    question_count: int
    question_ids: list[str]
    answers: list[dict[str, Any]]
    latency_ms: float
    router_skipped: bool
    outcome: BatchOutcome
    below_threshold_count: int = 0
    extractor_backend: str = ""
    extractor_ms: float = 0.0
    extractor_cached: bool = False


class BatchLogger:
    """Append-only async-safe JSONL logger anchored under `samples/typeahead/logs/`."""

    def __init__(self, log_path: Path | None = None) -> None:
        self._path = (log_path or DEFAULT_LOG_PATH).resolve()
        self._lock = asyncio.Lock()

    @property
    def path(self) -> Path:
        return self._path

    async def append(self, entry: BatchLogEntry) -> None:
        line = json.dumps(asdict(entry), separators=(",", ":")) + "\n"
        async with self._lock:
            self._path.parent.mkdir(parents=True, exist_ok=True)
            with self._path.open("a", encoding="utf-8") as handle:
                handle.write(line)

    def make_entry(
        self,
        *,
        backend: str,
        model_id: str,
        stage: str,
        text_len: int,
        question_ids: list[str],
        answers: list[dict[str, Any]],
        latency_ms: float,
        router_skipped: bool,
        outcome: BatchOutcome,
        below_threshold_count: int = 0,
        extractor_backend: str = "",
        extractor_ms: float = 0.0,
        extractor_cached: bool = False,
    ) -> BatchLogEntry:
        return BatchLogEntry(
            timestamp=datetime.now(UTC).isoformat(),
            demo="typeahead",
            backend=backend,
            model_id=model_id,
            stage=stage,
            text_len=text_len,
            question_count=len(question_ids),
            question_ids=question_ids,
            answers=answers,
            latency_ms=round(latency_ms, 2),
            router_skipped=router_skipped,
            outcome=outcome,
            below_threshold_count=below_threshold_count,
            extractor_backend=extractor_backend,
            extractor_ms=round(extractor_ms, 2),
            extractor_cached=extractor_cached,
        )


def _percentile(sorted_vals: list[float], pct: float) -> float:
    if not sorted_vals:
        return 0.0
    if len(sorted_vals) == 1:
        return sorted_vals[0]
    rank = (len(sorted_vals) - 1) * (pct / 100.0)
    low = math.floor(rank)
    high = math.ceil(rank)
    if low == high:
        return sorted_vals[low]
    weight = rank - low
    return sorted_vals[low] * (1.0 - weight) + sorted_vals[high] * weight


def load_jsonl_rows(log_path: Path) -> list[dict[str, Any]]:
    """Loads valid JSON object rows from a JSONL file."""
    if not log_path.exists():
        return []
    rows: list[dict[str, Any]] = []
    with log_path.open("r", encoding="utf-8") as handle:
        for line in handle:
            stripped = line.strip()
            if not stripped:
                continue
            item = json.loads(stripped)
            if isinstance(item, dict):
                rows.append(item)
    return rows


def _mean_question_count(rows: list[dict[str, Any]]) -> float:
    if not rows:
        return 0.0
    return sum(float(r.get("question_count", 0)) for r in rows) / len(rows)


def _is_below_threshold(row: dict[str, Any]) -> bool:
    return (
        int(row.get("below_threshold_count", 0)) > 0
        or row.get("outcome") == "abstained"
    )


def _summarize_group(group: list[dict[str, Any]]) -> dict[str, Any]:
    latencies = sorted(float(r.get("latency_ms", 0.0)) for r in group)
    ext_latencies = sorted(
        float(r.get("extractor_ms", 0.0))
        for r in group
        if str(r.get("extractor_backend", "")).strip()
        and not bool(r.get("extractor_cached", False))
    )
    q_counts = sorted(float(r.get("question_count", 0)) for r in group)
    total = len(group)
    below_batches = sum(1 for r in group if _is_below_threshold(r))
    fallback_batches = sum(1 for r in group if r.get("outcome") == "fallback")
    skipped_rows = [r for r in group if r.get("router_skipped")]
    unskipped_rows = [
        r
        for r in group
        if not r.get("router_skipped") and r.get("stage") != "validation"
    ]
    saved_per_skip = (
        max(
            0.0,
            _mean_question_count(unskipped_rows) - _mean_question_count(skipped_rows),
        )
        if skipped_rows
        else 0.0
    )
    return {
        "batches": total,
        "p50_ms": round(_percentile(latencies, 50.0), 1),
        "p95_ms": round(_percentile(latencies, 95.0), 1),
        "extractor_p50_ms": round(_percentile(ext_latencies, 50.0), 1),
        "extractor_p95_ms": round(_percentile(ext_latencies, 95.0), 1),
        "median_questions": round(_percentile(q_counts, 50.0), 1),
        "below_threshold_share": round(below_batches / total, 3),
        "fallback_share": round(fallback_batches / total, 3),
        "router_skip_count": len(skipped_rows),
        "router_skip_saved_questions": round(saved_per_skip, 1),
    }


def _group_label(backend: str, model_id: str, extractor_backend: str) -> str:
    if extractor_backend:
        return f"{backend} ({model_id}) [{extractor_backend}]"
    return f"{backend} ({model_id})"


def compute_latency_summary(
    rows: list[dict[str, Any]],
    *,
    include_standin: bool = False,
) -> dict[str, dict[str, Any]]:
    """Computes per-backend latency and decision-count statistics.

    Excludes `backend == "standin"` by default so stand-in rows are never
    mistaken for real model benchmarks. Groups rows by `extractor_backend`
    when recorded so runs on different extractors stay separated.
    """
    grouped: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in rows:
        backend = str(row.get("backend", "unknown"))
        if backend == "standin" and not include_standin:
            continue
        model_id = str(row.get("model_id", backend))
        extractor_backend = str(row.get("extractor_backend", "") or "").strip()
        grouped[_group_label(backend, model_id, extractor_backend)].append(row)
    return {key: _summarize_group(items) for key, items in sorted(grouped.items())}
