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

"""Append-only JSONL batch metrics logger for Card Dealer."""

from __future__ import annotations

import json
import os
import threading
from collections.abc import Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

from .schemas import AbstainCategory, DecisionCallItem

DEFAULT_LOG_PATH = Path("logs/batches.jsonl")
DEMO_NAME = "card-dealer"


def resolve_log_path(log_path: str | Path | None = None) -> Path:
    """Resolves the JSONL log file path from argument or `CARD_DEALER_LOG_PATH`."""
    if log_path is not None:
        return Path(log_path)
    env_path = os.environ.get("CARD_DEALER_LOG_PATH")
    if env_path and env_path.strip():
        return Path(env_path.strip())
    return DEFAULT_LOG_PATH


class BatchMetricsLogger:
    """Thread-safe append-only JSONL logger for decision and extraction metrics."""

    def __init__(self, log_path: str | Path | None = None) -> None:
        self._path = resolve_log_path(log_path)
        self._lock = threading.Lock()

    @property
    def path(self) -> Path:
        return self._path

    def log_batch(
        self,
        *,
        mode: Literal["chat", "prose"],
        backend: str,
        model_id: str,
        extractor_model: str,
        is_standin: bool,
        text_len: int,
        calls: Sequence[DecisionCallItem],
        decision_latency_ms: float,
        extraction_latency_ms: float,
        chat_latency_ms: float | None,
        template_id: str | None,
        abstained: bool,
        abstain_reason: str,
        abstain_category: AbstainCategory,
    ) -> dict[str, Any]:
        """Appends one structured metrics record to the JSONL log."""
        record: dict[str, Any] = {
            "timestamp": datetime.now(UTC).isoformat(),
            "demo": DEMO_NAME,
            "mode": mode,
            "backend": backend,
            "model_id": model_id,
            "extractor_model": extractor_model,
            "is_standin": is_standin,
            "text_len": text_len,
            "question_count": len(calls),
            "question_ids": [call.question_id for call in calls],
            "answers": {
                call.question_id: {
                    "answer": call.answer,
                    "prob": round(call.prob, 6),
                    "confident": call.confident,
                }
                for call in calls
            },
            "decision_latency_ms": round(decision_latency_ms, 3),
            "extraction_latency_ms": round(extraction_latency_ms, 3),
            "chat_latency_ms": (
                round(chat_latency_ms, 3) if chat_latency_ms is not None else None
            ),
            "template_id": template_id,
            "outcome": "abstained" if abstained else "upgraded",
            "abstain_reason": abstain_reason,
            "abstain_category": abstain_category,
        }
        serialized = json.dumps(record, ensure_ascii=False)
        with self._lock:
            self._path.parent.mkdir(parents=True, exist_ok=True)
            with self._path.open("a", encoding="utf-8") as handle:
                handle.write(f"{serialized}\n")
        return record
