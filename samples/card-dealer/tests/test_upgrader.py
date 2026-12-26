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

"""Unit tests for templates, extractors, UpgraderService, and abstention paths."""

from __future__ import annotations

import asyncio
import json
import threading
from collections.abc import Sequence
from pathlib import Path
from typing import Any

import pytest
from a2ui.experimental.decision import (
    DecisionAnswer,
    DecisionBatch,
    DecisionDistribution,
    DecisionModelError,
    ExpressSurfaceSpec,
    QuestionKind,
    answer_from_distribution,
)
from a2ui.experimental.decision.prose import (
    DeterministicMockExtractor,
    ExtractedField,
    ExtractionResult,
    FieldExtractionError,
    FieldType,
    ProseTemplateSpec,
    TypedFieldSpec,
)

from server.extractors import RegexFieldExtractor
from server.metrics import BatchMetricsLogger
from server.standin import RuleStandIn
from server.templates import PROSE_TEMPLATES, SAMPLE_FIXTURES
from server.upgrader import UpgraderService, classify_abstain_reason


class _ScriptedDecisionModel:
    """Deterministic `DecisionModel` with configurable gate/template probabilities."""

    backend_kind = "gemini"
    model_id = "scripted-decision"

    def __init__(
        self,
        *,
        gate_yes: float = 0.92,
        template_choice: str = "order_details",
        template_prob: float = 0.90,
        delay_seconds: float = 0.0,
    ) -> None:
        self._gate_yes = gate_yes
        self._template_choice = template_choice
        self._template_prob = template_prob
        self._delay_seconds = delay_seconds

    async def __call__(self, batch: DecisionBatch) -> tuple[DecisionAnswer, ...]:
        if self._delay_seconds > 0:
            await asyncio.sleep(self._delay_seconds)
        answers: list[DecisionAnswer] = []
        for question in batch.questions:
            if question.kind is QuestionKind.BOOLEAN:
                probs = {
                    "yes": self._gate_yes,
                    "no": round(1.0 - self._gate_yes, 6),
                }
            else:
                candidates = question.candidates()
                rest = (1.0 - self._template_prob) / max(len(candidates) - 1, 1)
                probs = {
                    cand: (
                        self._template_prob
                        if cand == self._template_choice
                        else round(rest, 6)
                    )
                    for cand in candidates
                }
            dist = DecisionDistribution(probabilities=probs, calibrated=True)
            answers.append(answer_from_distribution(question, dist))
        return tuple(answers)


class _FailingDecisionModel:
    backend_kind = "gemini"
    model_id = "failing-decision"

    async def __call__(self, batch: DecisionBatch) -> tuple[DecisionAnswer, ...]:
        del batch
        raise DecisionModelError("upstream decision backend unavailable")


class _FailingExtractor:

    @property
    def model_id(self) -> str:
        return "failing-extractor"

    async def extract(
        self,
        text: str,
        fields: Sequence[TypedFieldSpec],
        *,
        timeout_seconds: float | None = None,
    ) -> ExtractionResult:
        del text, fields, timeout_seconds
        raise FieldExtractionError("upstream extractor failure")


class _DelayedExtractor:
    """Wraps `RegexFieldExtractor` with per-input delay to test concurrency."""

    def __init__(self, inner: RegexFieldExtractor) -> None:
        self._inner = inner

    @property
    def model_id(self) -> str:
        return self._inner.model_id

    async def extract(
        self,
        text: str,
        fields: Sequence[TypedFieldSpec],
        *,
        timeout_seconds: float | None = None,
    ) -> ExtractionResult:
        if "ORD-8492" in text:
            await asyncio.sleep(0.04)
        elif "prod-web-04" in text:
            await asyncio.sleep(0.01)
        return await self._inner.extract(text, fields, timeout_seconds=timeout_seconds)


def _message_kinds(messages: Sequence[dict[str, Any]]) -> list[str]:
    kinds: list[str] = []
    for msg in messages:
        for key in ("createSurface", "updateComponents", "updateDataModel"):
            if key in msg:
                kinds.append(key)
    return kinds


def _all_component_types(messages: Sequence[dict[str, Any]]) -> list[str]:
    types_seen: list[str] = []
    for msg in messages:
        for key in ("createSurface", "updateComponents"):
            section = msg.get(key)
            if not isinstance(section, dict):
                continue
            for comp in section.get("components", []):
                comp_type = comp.get("component")
                if isinstance(comp_type, str):
                    types_seen.append(comp_type)
    return types_seen


def _data_model_payload(messages: Sequence[dict[str, Any]]) -> dict[str, Any]:
    for msg in messages:
        upd = msg.get("updateDataModel")
        if isinstance(upd, dict) and isinstance(upd.get("value"), dict):
            return upd["value"]
    return {}


def test_templates_align_required_paths_and_strip_buttons() -> None:
    assert tuple(tmpl.id for tmpl in PROSE_TEMPLATES) == (
        "order_details",
        "host_health",
        "resort_status",
    )
    for tmpl in PROSE_TEMPLATES:
        assert isinstance(tmpl.surface, ExpressSurfaceSpec)
        expected_required = tuple(f.path for f in tmpl.fields if f.required)
        assert tmpl.surface.required_paths == expected_required
        assert "Button(" not in tmpl.surface.dsl
        assert "action=" not in tmpl.surface.dsl

    assert len(SAMPLE_FIXTURES) == 5
    structured = [f for f in SAMPLE_FIXTURES if f.category == "structured"]
    unstructured = [f for f in SAMPLE_FIXTURES if f.category == "unstructured"]
    assert len(structured) == 3
    assert len(unstructured) == 2


@pytest.mark.parametrize(
    ("fixture_id", "expected_template", "expected_keys"),
    [
        (
            "order",
            "order_details",
            {"orderId", "status", "carrier", "estimatedDelivery", "totalUsd"},
        ),
        (
            "host",
            "host_health",
            {"host", "status", "cpu", "cpuDelta", "uptimeHours"},
        ),
        (
            "resort",
            "resort_status",
            {"name", "status", "elevation", "snowDepth", "openRuns"},
        ),
    ],
)
async def test_upgrade_all_three_templates_emits_readonly_v1_messages(
    tmp_path: Path,
    fixture_id: str,
    expected_template: str,
    expected_keys: set[str],
) -> None:
    fixture = next(f for f in SAMPLE_FIXTURES if f.id == fixture_id)
    log_path = tmp_path / "batches.jsonl"
    service = UpgraderService(
        RuleStandIn(),
        RegexFieldExtractor(),
        threshold=0.70,
        is_standin_model=True,
        is_standin_extractor=True,
        metrics_logger=BatchMetricsLogger(log_path),
    )

    resp = await service.upgrade_prose(
        fixture.prose, surface_id=f"preview_{fixture_id}"
    )

    assert resp.abstained is False
    assert resp.abstain_category == "none"
    assert resp.template_id == expected_template
    assert resp.surface_id == f"preview_{fixture_id}"
    assert resp.trace.grounded is True
    assert len(resp.trace.calls) == 2
    assert all(msg.get("version") == "1.0" for msg in resp.messages)
    kinds = _message_kinds(resp.messages)
    assert "createSurface" in kinds
    assert "updateDataModel" in kinds
    component_types = _all_component_types(resp.messages)
    assert "Card" in component_types
    assert "Text" in component_types
    assert "Button" not in component_types
    data = _data_model_payload(resp.messages)
    assert expected_keys.issubset(data.keys())
    if expected_template == "host_health":
        assert data["uptimeHours"] == 412
        assert isinstance(data["uptimeHours"], int)

    rows = [json.loads(line) for line in log_path.read_text().splitlines()]
    assert len(rows) == 1
    assert rows[0]["outcome"] == "upgraded"
    assert rows[0]["template_id"] == expected_template
    assert rows[0]["is_standin"] is True


async def test_unstructured_fixtures_abstain_cleanly(tmp_path: Path) -> None:
    service = UpgraderService(
        RuleStandIn(),
        RegexFieldExtractor(),
        threshold=0.70,
        is_standin_model=True,
        is_standin_extractor=True,
        metrics_logger=BatchMetricsLogger(tmp_path / "batches.jsonl"),
    )

    for fixture in SAMPLE_FIXTURES:
        if fixture.category != "unstructured":
            continue
        resp = await service.upgrade_prose(fixture.prose)
        assert resp.abstained is True
        assert resp.abstain_category == "gate_below_threshold"
        assert resp.messages == []
        assert resp.surface_id is None
        assert resp.trace.grounded is False


async def test_abstention_empty_input(tmp_path: Path) -> None:
    service = UpgraderService(
        RuleStandIn(),
        RegexFieldExtractor(),
        threshold=0.70,
        is_standin_model=True,
        is_standin_extractor=True,
        metrics_logger=BatchMetricsLogger(tmp_path / "batches.jsonl"),
    )
    resp = await service.upgrade_prose("   ")
    assert resp.abstained is True
    assert resp.abstain_category == "empty_input"
    assert resp.messages == []
    assert resp.trace.calls == []


async def test_abstention_gate_below_threshold(tmp_path: Path) -> None:
    service = UpgraderService(
        _ScriptedDecisionModel(
            gate_yes=0.42, template_choice="order_details", template_prob=0.90
        ),
        RegexFieldExtractor(),
        threshold=0.70,
        is_standin_model=False,
        is_standin_extractor=True,
        metrics_logger=BatchMetricsLogger(tmp_path / "batches.jsonl"),
    )
    resp = await service.upgrade_prose("Order ORD-8492 is Out for delivery.")
    assert resp.abstained is True
    assert resp.abstain_category == "gate_below_threshold"
    assert resp.messages == []


async def test_abstention_template_confidence_068_below_070_overrides_sdk_default(
    tmp_path: Path,
) -> None:
    service = UpgraderService(
        _ScriptedDecisionModel(
            gate_yes=0.92, template_choice="order_details", template_prob=0.68
        ),
        RegexFieldExtractor(),
        threshold=0.70,
        is_standin_model=False,
        is_standin_extractor=True,
        metrics_logger=BatchMetricsLogger(tmp_path / "batches.jsonl"),
    )
    resp = await service.upgrade_prose("Order ORD-8492 is Out for delivery.")
    assert resp.abstained is True
    assert resp.abstain_category == "template_below_threshold"
    assert resp.messages == []
    select_call = next(
        c for c in resp.trace.calls if c.question_id == "select:template"
    )
    assert select_call.prob == pytest.approx(0.68, abs=1e-4)
    assert select_call.confident is False


async def test_abstention_missing_required_field(tmp_path: Path) -> None:
    extractor = DeterministicMockExtractor({
        "/orderId": ExtractedField(
            path="/orderId",
            value="ORD-8492",
            found=True,
            confidence=0.95,
            p_null=0.01,
            source_span="ORD-8492",
        ),
        # /status intentionally missing
    })
    service = UpgraderService(
        _ScriptedDecisionModel(template_choice="order_details"),
        extractor,
        threshold=0.70,
        is_standin_model=False,
        is_standin_extractor=False,
        metrics_logger=BatchMetricsLogger(tmp_path / "batches.jsonl"),
    )
    resp = await service.upgrade_prose("Order ORD-8492 was updated today.")
    assert resp.abstained is True
    assert resp.abstain_category == "missing_required_field"
    assert resp.messages == []
    assert "/orderId" in resp.trace.extracted_fields
    assert resp.trace.extracted_fields["/status"].found is False


async def test_uptime_hours_type_mismatch_omitted_optional_and_abstains_when_required(
    tmp_path: Path,
) -> None:
    prose = (
        "Production server prod-web-04 is currently degraded at 87% CPU"
        " after four hundred hours of uptime."
    )
    bad_uptime_extractor = DeterministicMockExtractor({
        "/host": ExtractedField(
            path="/host",
            value="prod-web-04",
            found=True,
            confidence=0.95,
            p_null=0.01,
            source_span="prod-web-04",
        ),
        "/status": ExtractedField(
            path="/status",
            value="degraded",
            found=True,
            confidence=0.95,
            p_null=0.01,
            source_span="degraded",
        ),
        "/cpu": ExtractedField(
            path="/cpu",
            value="87%",
            found=True,
            confidence=0.95,
            p_null=0.01,
            source_span="87%",
        ),
        "/uptimeHours": ExtractedField(
            path="/uptimeHours",
            value="four hundred",
            found=True,
            confidence=0.95,
            p_null=0.01,
            source_span="four hundred",
        ),
    })

    # 1. With standard host_health (/uptimeHours optional), invalid string is dropped.
    service = UpgraderService(
        _ScriptedDecisionModel(template_choice="host_health"),
        bad_uptime_extractor,
        threshold=0.70,
        is_standin_model=False,
        is_standin_extractor=False,
        metrics_logger=BatchMetricsLogger(tmp_path / "opt.jsonl"),
    )
    resp_opt = await service.upgrade_prose(prose)
    assert resp_opt.abstained is False
    assert "uptimeHours" not in _data_model_payload(resp_opt.messages)
    assert resp_opt.trace.extracted_fields["/uptimeHours"].value == "four hundred"

    # 2. When /uptimeHours is required FieldType.NUMBER, mismatch triggers type_mismatch abstention.
    strict_host = ProseTemplateSpec(
        id="host_health",
        description="Host health with required numeric uptime",
        surface=ExpressSurfaceSpec(
            id="host_health",
            description="Host health card",
            dsl="root = Card(Column([Text($/host), Text($/uptimeHours)]))",
            required_paths=("/host", "/uptimeHours"),
        ),
        fields=(
            TypedFieldSpec("/host", FieldType.TEXT, "Hostname", required=True),
            TypedFieldSpec(
                "/uptimeHours", FieldType.NUMBER, "Uptime hours", required=True
            ),
        ),
    )
    strict_service = UpgraderService(
        _ScriptedDecisionModel(template_choice="host_health"),
        bad_uptime_extractor,
        threshold=0.70,
        is_standin_model=False,
        is_standin_extractor=False,
        metrics_logger=BatchMetricsLogger(tmp_path / "req.jsonl"),
        templates=(strict_host,),
    )
    resp_req = await strict_service.upgrade_prose(prose)
    assert resp_req.abstained is True
    assert resp_req.abstain_category == "type_mismatch"
    assert resp_req.messages == []
    assert resp_req.trace.extracted_fields["/uptimeHours"].value == "four hundred"


async def test_hallucinated_value_fails_grounding_and_surfaces_failed_source_span(
    tmp_path: Path,
) -> None:
    hallucinating_extractor = DeterministicMockExtractor({
        "/orderId": ExtractedField(
            path="/orderId",
            value="ORD-9999",
            found=True,
            confidence=0.98,
            p_null=0.01,
            source_span="ORD-9999",
        ),
        "/status": ExtractedField(
            path="/status",
            value="Out for delivery",
            found=True,
            confidence=0.95,
            p_null=0.01,
            source_span="Out for delivery",
        ),
    })
    service = UpgraderService(
        _ScriptedDecisionModel(template_choice="order_details"),
        hallucinating_extractor,
        threshold=0.70,
        is_standin_model=False,
        is_standin_extractor=False,
        metrics_logger=BatchMetricsLogger(tmp_path / "grounding.jsonl"),
    )

    resp = await service.upgrade_prose(
        "Your order ORD-8492 is currently Out for delivery."
    )
    assert resp.abstained is True
    assert resp.abstain_category == "ungrounded_field"
    assert resp.trace.grounded is False
    assert resp.messages == []
    assert "/orderId" in resp.trace.extracted_fields
    assert resp.trace.extracted_fields["/orderId"].value == "ORD-9999"
    assert resp.trace.extracted_fields["/orderId"].source_span == "ORD-9999"


async def test_errors_propagate_without_fallback(tmp_path: Path) -> None:
    logger = BatchMetricsLogger(tmp_path / "errors.jsonl")

    decision_fail_svc = UpgraderService(
        _FailingDecisionModel(),
        RegexFieldExtractor(),
        threshold=0.70,
        is_standin_model=False,
        is_standin_extractor=True,
        metrics_logger=logger,
    )
    with pytest.raises(DecisionModelError, match="unavailable"):
        await decision_fail_svc.upgrade_prose("Order ORD-8492 is Out for delivery.")

    extractor_fail_svc = UpgraderService(
        _ScriptedDecisionModel(template_choice="order_details"),
        _FailingExtractor(),
        threshold=0.70,
        is_standin_model=False,
        is_standin_extractor=False,
        metrics_logger=logger,
    )
    with pytest.raises(FieldExtractionError, match="upstream extractor failure"):
        await extractor_fail_svc.upgrade_prose("Order ORD-8492 is Out for delivery.")


async def test_concurrent_requests_do_not_interleave_recorders(
    tmp_path: Path,
) -> None:
    service = UpgraderService(
        RuleStandIn(),
        _DelayedExtractor(RegexFieldExtractor()),
        threshold=0.70,
        is_standin_model=True,
        is_standin_extractor=True,
        metrics_logger=BatchMetricsLogger(tmp_path / "concurrent.jsonl"),
    )
    order_prose = next(f.prose for f in SAMPLE_FIXTURES if f.id == "order")
    host_prose = next(f.prose for f in SAMPLE_FIXTURES if f.id == "host")
    resort_prose = next(f.prose for f in SAMPLE_FIXTURES if f.id == "resort")
    advice_prose = next(f.prose for f in SAMPLE_FIXTURES if f.id == "linux_advice")

    order_resp, host_resp, resort_resp, advice_resp = await asyncio.gather(
        service.upgrade_prose(order_prose, surface_id="surf_order"),
        service.upgrade_prose(host_prose, surface_id="surf_host"),
        service.upgrade_prose(resort_prose, surface_id="surf_resort"),
        service.upgrade_prose(advice_prose, surface_id="surf_advice"),
    )

    assert order_resp.template_id == "order_details"
    assert order_resp.trace.extracted_fields["/orderId"].value == "ORD-8492"
    assert "/host" not in order_resp.trace.extracted_fields

    assert host_resp.template_id == "host_health"
    assert host_resp.trace.extracted_fields["/host"].value == "prod-web-04"
    assert "/orderId" not in host_resp.trace.extracted_fields

    assert resort_resp.template_id == "resort_status"
    assert resort_resp.trace.extracted_fields["/name"].value == "Snowbird"
    assert "/host" not in resort_resp.trace.extracted_fields

    assert advice_resp.abstained is True
    assert advice_resp.trace.extracted_fields == {}


@pytest.mark.parametrize(
    ("reason", "expected"),
    [
        ("", "none"),
        ("empty prose input", "empty_input"),
        (
            "structured-content gate 0.120 below gate_threshold 0.500",
            "gate_below_threshold",
        ),
        ("template selection chose none", "template_none"),
        ("unknown template choice 'mystery'", "template_none"),
        (
            "template confidence 0.680 below min_template_confidence 0.700",
            "template_below_threshold",
        ),
        ("missing field '/orderId'", "missing_required_field"),
        (
            "field '/orderId' source_span is not grounded in prose",
            "ungrounded_field",
        ),
        ("field '/orderId' confidence 0.400 < 0.700", "low_field_confidence"),
        ("field '/orderId' p_null 0.800 >= 0.500", "low_field_confidence"),
        ("field '/orderId' was truncated", "low_field_confidence"),
        ("field '/orderId' flagged needs_review", "low_field_confidence"),
        (
            "field '/uptimeHours' value type mismatch for 'number'",
            "type_mismatch",
        ),
        (
            "required field redacted or missing: '/orderId'",
            "redacted_field",
        ),
        ("some unforeseen abstention reason", "other"),
    ],
)
def test_classify_abstain_reason_covers_all_sdk_reasons(
    reason: str, expected: str
) -> None:
    assert classify_abstain_reason(reason) == expected


async def test_upgrade_prose_logs_metrics_in_worker_thread(tmp_path: Path) -> None:
    loop_thread_id = threading.get_ident()
    seen_threads: list[int] = []

    class _ThreadRecordingLogger(BatchMetricsLogger):

        def log_batch(self, **kwargs: Any) -> dict[str, Any]:
            seen_threads.append(threading.get_ident())
            return super().log_batch(**kwargs)

    service = UpgraderService(
        RuleStandIn(),
        RegexFieldExtractor(),
        is_standin_model=True,
        is_standin_extractor=True,
        metrics_logger=_ThreadRecordingLogger(log_path=tmp_path / "batches.jsonl"),
    )
    order_prose = next(f.prose for f in SAMPLE_FIXTURES if f.id == "order")
    await service.upgrade_prose(order_prose, surface_id="surf_thread")

    assert len(seen_threads) == 1
    assert seen_threads[0] != loop_thread_id
