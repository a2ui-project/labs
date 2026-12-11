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

"""Prose-to-card upgrade service, per-request recording proxy, and abstention classifier."""

from __future__ import annotations

import asyncio
import time
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any, Literal

from a2ui.core.basic_catalog import BasicCatalog
from a2ui.experimental.decision import (
    DecisionAnswer,
    DecisionBatch,
    DecisionModel,
)
from a2ui.experimental.decision.prose import (
    ExtractionResult,
    ExtractionThresholds,
    FieldExtractor,
    ProseSurfaceUpgrader,
    ProseTemplateSpec,
)
from a2ui.inference_formats import to_message_dicts

from .backend import describe_decision_model
from .chat_agent import get_chat_model_name
from .extractors import RecordingFieldExtractor
from .metrics import BatchMetricsLogger
from .schemas import (
    DEFAULT_DECISION_THRESHOLD,
    DEFAULT_GATE_THRESHOLD,
    UPGRADE_TIMEOUT_SECONDS,
    AbstainCategory,
    DecisionCallItem,
    ExtractedFieldDiagnostic,
    ModelMeta,
    ProseTrace,
    TimingBreakdown,
    UpgradeResponse,
)
from .templates import PROSE_TEMPLATES

_QUESTION_LABELS: dict[str, str] = {
    "gate:has_structured_content": "Has structured content",
    "select:template": "Select card template",
}

_ABSTAIN_REASON_RULES: tuple[tuple[str, AbstainCategory], ...] = (
    ("empty prose input", "empty_input"),
    ("structured-content gate", "gate_below_threshold"),
    ("template selection chose none", "template_none"),
    ("unknown template choice", "template_none"),
    ("template confidence", "template_below_threshold"),
    ("required field redacted or missing", "redacted_field"),
    ("missing field", "missing_required_field"),
    ("source_span is not grounded", "ungrounded_field"),
    ("value type mismatch", "type_mismatch"),
    ("confidence", "low_field_confidence"),
    ("p_null", "low_field_confidence"),
    ("was truncated", "low_field_confidence"),
    ("flagged needs_review", "low_field_confidence"),
)


@dataclass(frozen=True)
class RecordedBatchCall:
    """One captured `DecisionModel` call exchange."""

    batch: DecisionBatch
    answers: tuple[DecisionAnswer, ...]
    latency_ms: float


class RecordingDecisionBackend:
    """Per-request `DecisionModel` proxy capturing batches, answers, and latency."""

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
        self.calls.append(
            RecordedBatchCall(
                batch=batch,
                answers=answers,
                latency_ms=elapsed_ms,
            )
        )
        return answers

    async def aclose(self) -> None:
        close_fn = getattr(self._inner, "aclose", None)
        if callable(close_fn):
            await close_fn()


def classify_abstain_reason(reason: str) -> AbstainCategory:
    """Maps a `ProseSurfaceUpgrader` English abstention string to an `AbstainCategory`."""
    normalized = reason.strip().lower()
    if not normalized:
        return "none"
    for needle, category in _ABSTAIN_REASON_RULES:
        if needle in normalized:
            return category
    return "other"


def _build_decision_calls(
    recorded: Sequence[RecordedBatchCall],
    *,
    gate_threshold: float,
    template_threshold: float,
) -> list[DecisionCallItem]:
    """Formats recorded decision batches into UI trace items."""
    items: list[DecisionCallItem] = []
    for batch_call in recorded:
        for answer in batch_call.answers:
            top_choice, top_prob = answer.top()
            qid = answer.question_id
            threshold = (
                gate_threshold if qid.startswith("gate:") else template_threshold
            )
            items.append(
                DecisionCallItem(
                    technique="Prose",
                    question_id=qid,
                    label=_QUESTION_LABELS.get(qid, qid),
                    answer=top_choice,
                    prob=round(float(top_prob), 6),
                    confident=float(top_prob) >= threshold,
                )
            )
    return items


def _build_extracted_diagnostics(
    extraction: ExtractionResult | None,
) -> dict[str, ExtractedFieldDiagnostic]:
    """Converts captured `ExtractionResult` entries into serializable diagnostics."""
    if extraction is None:
        return {}
    return {
        path: ExtractedFieldDiagnostic(
            path=entry.path,
            value=entry.value,
            found=entry.found,
            confidence=round(float(entry.confidence), 6),
            p_null=round(float(entry.p_null), 6),
            source_span=entry.source_span,
        )
        for path, entry in extraction.fields.items()
    }


def _extract_surface_id(
    messages: Sequence[dict[str, Any]], fallback: str | None
) -> str | None:
    """Extracts `surfaceId` from serialized v1.0 A2UI messages."""
    for message in messages:
        create_surface = message.get("createSurface")
        if isinstance(create_surface, dict):
            sid = create_surface.get("surfaceId")
            if isinstance(sid, str) and sid:
                return sid
    return fallback


class UpgraderService:
    """Orchestrates `ProseSurfaceUpgrader` with per-request isolation and metrics."""

    def __init__(
        self,
        decision_model: DecisionModel,
        extractor: FieldExtractor,
        *,
        threshold: float = DEFAULT_DECISION_THRESHOLD,
        is_standin_model: bool = False,
        is_standin_extractor: bool = False,
        metrics_logger: BatchMetricsLogger,
        chat_model: str | None = None,
        templates: Sequence[ProseTemplateSpec] = PROSE_TEMPLATES,
        gate_threshold: float = DEFAULT_GATE_THRESHOLD,
    ) -> None:
        self._decision_model = decision_model
        self._extractor = extractor
        self._threshold = threshold
        self._gate_threshold = gate_threshold
        self._is_standin_model = is_standin_model
        self._is_standin_extractor = is_standin_extractor
        self._metrics_logger = metrics_logger
        self._chat_model = (chat_model or get_chat_model_name()).strip()
        self._templates = tuple(templates)
        self._transport_catalogs = (BasicCatalog("v1.0"),)

    async def upgrade_prose(
        self,
        prose: str,
        *,
        user_query: str = "",
        surface_id: str | None = None,
        mode: Literal["chat", "prose"] = "prose",
        chat_ms: float | None = None,
    ) -> UpgradeResponse:
        """Runs gate, template selection, extraction, and v1.0 compilation for `prose`."""
        decision_recorder = RecordingDecisionBackend(self._decision_model)
        extractor_recorder = RecordingFieldExtractor(self._extractor)
        upgrader = ProseSurfaceUpgrader(
            decision_recorder,
            extractor_recorder,
            transport_catalogs=self._transport_catalogs,
            templates=self._templates,
            gate_threshold=self._gate_threshold,
            min_template_confidence=self._threshold,
            extraction_thresholds=ExtractionThresholds(require_grounded_span=True),
            on_extractor_error="raise",
        )

        result = await upgrader.upgrade(
            prose,
            user_query=user_query,
            surface_id=surface_id,
            timeout_seconds=UPGRADE_TIMEOUT_SECONDS,
        )

        messages = to_message_dicts(result.messages) if result.messages else []
        abstain_category: AbstainCategory = (
            classify_abstain_reason(result.reason) if result.abstained else "none"
        )
        calls = _build_decision_calls(
            decision_recorder.calls,
            gate_threshold=self._gate_threshold,
            template_threshold=self._threshold,
        )
        extracted_fields = _build_extracted_diagnostics(extractor_recorder.last_result)
        decision_ms = sum(call.latency_ms for call in decision_recorder.calls)
        extraction_ms = (
            float(extractor_recorder.last_result.latency_ms)
            if extractor_recorder.last_result is not None
            else float(result.extraction_latency_ms)
        )
        backend_kind, decision_model_id = describe_decision_model(
            self._decision_model, "custom"
        )
        extractor_model_id = extractor_recorder.model_id
        resolved_surface_id = (
            None if result.abstained else _extract_surface_id(messages, surface_id)
        )

        await asyncio.to_thread(
            self._metrics_logger.log_batch,
            mode=mode,
            backend=backend_kind,
            model_id=decision_model_id,
            extractor_model=extractor_model_id,
            is_standin=self._is_standin_model or self._is_standin_extractor,
            text_len=len(prose),
            calls=calls,
            decision_latency_ms=decision_ms,
            extraction_latency_ms=extraction_ms,
            chat_latency_ms=chat_ms,
            template_id=result.template_id,
            abstained=result.abstained,
            abstain_reason=result.reason,
            abstain_category=abstain_category,
        )

        return UpgradeResponse(
            prose=prose,
            surface_id=resolved_surface_id,
            template_id=result.template_id,
            messages=messages,
            trace=ProseTrace(
                calls=calls,
                extractor_model=extractor_model_id,
                grounded=not result.abstained,
                extracted_fields=extracted_fields,
                abstain_reason=result.reason if result.abstained else "",
            ),
            timings=TimingBreakdown(
                chat_ms=round(chat_ms, 3) if chat_ms is not None else None,
                decision_ms=round(decision_ms, 3),
                extraction_ms=round(extraction_ms, 3),
            ),
            abstained=result.abstained,
            reason=result.reason,
            abstain_category=abstain_category,
            model=ModelMeta(
                backend=backend_kind,
                decision_model=decision_model_id,
                extractor_model=extractor_model_id,
                chat_model=self._chat_model,
                is_standin=self._is_standin_model,
                is_standin_extractor=self._is_standin_extractor,
            ),
        )
