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

"""Runs the PRD Typeahead benchmark suite against the active decision backend."""

from __future__ import annotations

import argparse
import asyncio
import sys
from pathlib import Path
from typing import Any

_SAMPLE_ROOT = Path(__file__).resolve().parent.parent
if str(_SAMPLE_ROOT) not in sys.path:
    sys.path.insert(0, str(_SAMPLE_ROOT))

from scripts.report_latency import format_markdown_table  # noqa: E402
from server.backend import (  # noqa: E402
    describe_model,
    load_decision_model,
    load_threshold,
)
from server.contracts import (  # noqa: E402
    RPC_CATALOG_ID,
    SURFACE_ID,
    LockState,
    TypeaheadRequest,
)
from server.extractors import resolve_and_warmup_extractor  # noqa: E402
from server.metrics import (  # noqa: E402
    DEFAULT_LOG_PATH,
    BatchLogger,
    compute_latency_summary,
    load_jsonl_rows,
)
from server.pipeline import LockThenParallelPipeline  # noqa: E402
from server.rpc_validation import ValidationService  # noqa: E402
from server.surfaces import AGENDA_PREDICATE  # noqa: E402

MEETING_PREFIXES: tuple[str, ...] = (
    "Sched",
    "Schedule a meeting",
    "Schedule a meeting with Priya",
    "Schedule a meeting with Priya Tuesday at 3pm",
    "Schedule a meeting with Priya Tuesday at 3pm for 30 min",
    "Schedule a meeting with Priya Tuesday at 3pm for 30 min on video",
)
STANDALONE_PROMPTS: tuple[str, ...] = (
    "What is the baggage fee?",
    "Split the dinner bill with Sam",
)
AGENDA_CASES: tuple[tuple[str, str], ...] = (
    ("bench-off-topic", "Team offsite ideas"),
    ("bench-on-topic", "Launch checklist review"),
)


def _validation_envelope(call_id: str, value: str) -> dict[str, Any]:
    return {
        "version": "1.0",
        "callAgentFunction": {
            "surfaceId": SURFACE_ID,
            "functionCallId": call_id,
            "callFunction": {
                "@call": AGENDA_PREDICATE.name,
                "catalogId": RPC_CATALOG_ID,
                "args": {"value": value},
            },
        },
    }


def _print_turn(
    label: str, mode: str, ms: float, rows: list[Any], skipped: bool
) -> None:
    summary = ", ".join(
        f"{r.technique}:{r.question_id}={r.answer}"
        + (f"({r.prob:.2f})" if r.prob is not None else "")
        for r in rows
    )
    skip_tag = " [router-skipped]" if skipped else ""
    print(f"  {label:<58} -> {mode:<9} {ms:6.1f} ms{skip_tag} | {summary}")


async def _run_iteration(
    pipeline: LockThenParallelPipeline,
    validation: ValidationService,
    *,
    session_id: str,
) -> None:
    lock = LockState()
    for prefix in MEETING_PREFIXES:
        req = TypeaheadRequest(
            text=prefix,
            locked_template=lock.locked_template,
            locked_prefix=lock.locked_prefix,
            surface_mounted=lock.surface_mounted,
            video_visible=lock.video_visible,
        )
        res = await pipeline.run_turn(req, session_id=session_id)
        lock = res.lock
        _print_turn(
            prefix,
            res.mode,
            res.trace.latency_ms,
            res.trace.rows,
            res.lock.router_skipped,
        )

    for call_id, agenda in AGENDA_CASES:
        val = await validation.handle_call(
            _validation_envelope(call_id, agenda),
            session_id=session_id,
        )
        rows = [val.trace.row] if val.trace.row else []
        _print_turn(
            f"Agenda: {agenda}",
            f"ok={val.trace.ok}",
            val.trace.latency_ms,
            rows,
            False,
        )

    for prompt in STANDALONE_PROMPTS:
        res = await pipeline.run_turn(
            TypeaheadRequest(text=prompt),
            session_id=session_id,
        )
        _print_turn(
            prompt,
            res.mode,
            res.trace.latency_ms,
            res.trace.rows,
            res.lock.router_skipped,
        )


async def run_benchmark(
    *,
    backend: str | None,
    extractor_backend: str | None,
    log_path: Path,
    repeats: int,
    include_standin: bool,
) -> int:
    model = load_decision_model(backend)
    meta = describe_model(model)
    if meta.is_standin and not include_standin:
        print(
            "Refusing to run publishable benchmark on RuleStandIn. Set"
            " DECISION_BACKEND=gemini or DECISION_BACKEND=jev, or pass"
            " --include-standin.",
            file=sys.stderr,
        )
        close_fn = getattr(model, "aclose", None)
        if callable(close_fn):
            await close_fn()
        return 2

    extractor = None
    try:
        # Disable LRU caching during benchmarks so repeated iterations measure
        # real uncached extraction latency rather than 0 ms cache hits.
        extractor = await resolve_and_warmup_extractor(
            extractor_backend,
            cache_size=0,
        )
        batch_logger = BatchLogger(log_path)
        threshold = load_threshold()
        pipeline = LockThenParallelPipeline(
            model,
            batch_logger,
            threshold=threshold,
            extractor=extractor,
        )
        validation = ValidationService(model, batch_logger)

        print(
            f"Benchmarking backend={meta.backend} model={meta.model_id}"
            f" extractor={extractor.meta.backend} ({extractor.meta.model_id})"
            f" (repeats={repeats})"
        )
        for run_idx in range(repeats):
            print(f"\n--- Run {run_idx + 1}/{repeats} ---")
            await _run_iteration(
                pipeline,
                validation,
                session_id=f"bench-{meta.backend}-{run_idx}",
            )
    finally:
        if extractor is not None:
            await extractor.aclose()
        close_fn = getattr(model, "aclose", None)
        if callable(close_fn):
            await close_fn()

    rows = load_jsonl_rows(log_path)
    summary = compute_latency_summary(rows, include_standin=include_standin)
    print("\n" + format_markdown_table(summary))
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "Run live Typeahead decision benchmarks and print report_latency.py"
            " summary."
        )
    )
    parser.add_argument(
        "--backend",
        default=None,
        help="Override DECISION_BACKEND (e.g. gemini, jev).",
    )
    parser.add_argument(
        "--extractor",
        default=None,
        help="Override EXTRACTOR_BACKEND (e.g. gliner2, flash-lite, regex).",
    )
    parser.add_argument(
        "--log",
        type=Path,
        default=DEFAULT_LOG_PATH,
        help="JSONL output log path.",
    )
    parser.add_argument(
        "--repeats",
        type=int,
        default=2,
        help="Number of full scenario repetitions to measure.",
    )
    parser.add_argument(
        "--include-standin",
        action="store_true",
        help="Allow running against RuleStandIn (never publish stand-in numbers).",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    return asyncio.run(
        run_benchmark(
            backend=args.backend,
            extractor_backend=args.extractor,
            log_path=args.log,
            repeats=max(1, args.repeats),
            include_standin=args.include_standin,
        )
    )


if __name__ == "__main__":
    raise SystemExit(main())
