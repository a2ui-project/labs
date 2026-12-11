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

"""Per-branch recording proxy wrapping a `DecisionModel`."""

from __future__ import annotations

import time
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from a2ui.experimental.decision import (
    DecisionAnswer,
    DecisionBatch,
    DecisionModel,
)


@dataclass(frozen=True)
class RecordedBatchCall:
    """One captured `DecisionModel` call exchange."""

    batch: DecisionBatch
    answers: tuple[DecisionAnswer, ...]
    latency_ms: float


class RecordingDecisionBackend:
    """Callable `DecisionModel` proxy capturing batches, answers, and latency.

    Create a fresh instance per concurrent `asyncio.gather` branch and per RPC
    call so concurrent decision calls never interleave recorded answers.
    """

    def __init__(self, inner: DecisionModel) -> None:
        self._inner = inner
        self.calls: list[RecordedBatchCall] = []

    @property
    def backend_kind(self) -> str:
        return str(getattr(self._inner, "backend_kind", "custom"))

    @property
    def model_id(self) -> str:
        return str(getattr(self._inner, "model_id", "custom"))

    @property
    def endpoint_url(self) -> str | None:
        return getattr(self._inner, "endpoint_url", None)

    async def __call__(
        self,
        batch: DecisionBatch,
    ) -> tuple[DecisionAnswer, ...]:
        start = time.perf_counter()
        answers = tuple(await self._inner(batch))
        elapsed_ms = (time.perf_counter() - start) * 1000.0
        server_ms = getattr(self._inner, "last_call_latency_ms", None)
        latency_ms = (
            float(server_ms) if isinstance(server_ms, (int, float)) else elapsed_ms
        )
        self.calls.append(
            RecordedBatchCall(batch=batch, answers=answers, latency_ms=latency_ms)
        )
        return answers

    async def aclose(self) -> None:
        close_fn = getattr(self._inner, "aclose", None)
        if callable(close_fn):
            await close_fn()

    async def __aenter__(self) -> RecordingDecisionBackend:
        return self

    async def __aexit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        del exc_type, exc, tb
        await self.aclose()


def flatten_recorded_calls(
    calls: Sequence[RecordedBatchCall],
) -> tuple[list[Any], list[DecisionAnswer], float]:
    """Flattens recorded calls into combined questions, answers, and latency."""
    questions: list[Any] = []
    answers: list[DecisionAnswer] = []
    total_ms = 0.0
    for call in calls:
        questions.extend(call.batch.questions)
        answers.extend(call.answers)
        total_ms += call.latency_ms
    return questions, answers, total_ms
