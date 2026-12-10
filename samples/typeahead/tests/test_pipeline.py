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

"""Unit tests for surfaces, pipeline, RPC validation, and Express fallback."""

from __future__ import annotations

import asyncio
import json
from collections.abc import Awaitable, Callable
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from a2ui.experimental.decision import (
    DecisionAnswer,
    DecisionBatch,
    DecisionDistribution,
    DecisionModelError,
    DecisionQuestion,
    answer_from_distribution,
)
from a2ui.experimental.decision.rpc import SessionRateLimiter
from a2ui.inference_formats import to_message_models
from a2ui.utils import validate_payload

from server.contracts import (
    AGENDA_REJECT,
    DEFAULT_THRESHOLD,
    RPC_CATALOG_ID,
    SURFACE_ID,
    ExtractorMeta,
    FallbackRequest,
    TypeaheadRequest,
)
from server.extractors import ExtractionResult, ExtractorError
from server.fallback import (
    ExpressFallbackGenerator,
    FallbackGenerationError,
    FallbackRateLimitedError,
    FallbackUnavailableError,
)
from server.metrics import BatchLogger, load_jsonl_rows
from server.pipeline import LockThenParallelPipeline
from server.rpc_validation import ValidationService
from server.standin import RuleStandIn
from server.surfaces import (
    AGENDA_PREDICATE,
    build_rpc_schema_catalog,
    get_basic_v1_catalog,
)


def _bool_answer(question: DecisionQuestion, yes_prob: float) -> DecisionAnswer:
    p = max(0.0, min(1.0, yes_prob))
    return answer_from_distribution(
        question,
        DecisionDistribution(
            probabilities={"yes": round(p, 4), "no": round(1.0 - p, 4)},
            calibrated=True,
        ),
    )


def _choice_answer(
    question: DecisionQuestion, probs: dict[str, float]
) -> DecisionAnswer:
    return answer_from_distribution(
        question,
        DecisionDistribution(probabilities=probs, calibrated=True),
    )


class ScriptedDecisionModel:
    """Deterministic `DecisionModel` stub backed by a custom async or sync handler."""

    backend_kind = "scripted"
    model_id = "scripted-test-model"

    def __init__(
        self,
        handler: Callable[
            [DecisionBatch],
            tuple[DecisionAnswer, ...] | Awaitable[tuple[DecisionAnswer, ...]],
        ],
    ) -> None:
        self._handler = handler
        self.seen_batches: list[DecisionBatch] = []

    async def __call__(self, batch: DecisionBatch) -> tuple[DecisionAnswer, ...]:
        self.seen_batches.append(batch)
        result = self._handler(batch)
        if isinstance(result, Awaitable):
            return await result
        return result


def _make_rpc_envelope(
    value: Any,
    *,
    call_id: str = "call-1",
    surface_id: str = SURFACE_ID,
) -> dict[str, Any]:
    return {
        "version": "1.0",
        "callAgentFunction": {
            "surfaceId": surface_id,
            "functionCallId": call_id,
            "callFunction": {
                "@call": AGENDA_PREDICATE.name,
                "catalogId": RPC_CATALOG_ID,
                "args": {"value": value},
            },
        },
    }


def _find_op(messages: list[dict[str, Any]], op_name: str) -> dict[str, Any] | None:
    for msg in messages:
        if op_name in msg:
            return msg[op_name]
    return None


def _all_ops(messages: list[dict[str, Any]], op_name: str) -> list[dict[str, Any]]:
    return [msg[op_name] for msg in messages if op_name in msg]


async def test_text_only_and_delete_surface_when_mounted(tmp_path: Path) -> None:
    logger = BatchLogger(tmp_path / "batches.jsonl")
    pipeline = LockThenParallelPipeline(RuleStandIn(), logger)

    resp_unmounted = await pipeline.run_turn(
        TypeaheadRequest(text="What is the baggage fee?", surface_mounted=False),
        session_id="s1",
    )
    assert resp_unmounted.mode == "text_only"
    assert resp_unmounted.messages == []
    assert resp_unmounted.lock.locked_template is None
    assert resp_unmounted.lock.surface_mounted is False
    gate_row = next(r for r in resp_unmounted.trace.rows if r.technique == "Gate")
    assert gate_row.question_id == "gate:needs_ui"
    assert gate_row.label == "Need a screen?"
    assert gate_row.answer == "no"
    assert gate_row.prob == 0.92

    resp_mounted = await pipeline.run_turn(
        TypeaheadRequest(text="What is the baggage fee?", surface_mounted=True),
        session_id="s1",
    )
    assert resp_mounted.mode == "text_only"
    assert resp_mounted.messages == [
        {"version": "1.0", "deleteSurface": {"surfaceId": SURFACE_ID}}
    ]

    empty_resp = await pipeline.run_turn(
        TypeaheadRequest(text="   ", surface_mounted=True),
        session_id="s1",
    )
    assert empty_resp.mode == "empty"
    assert empty_resp.messages == [
        {"version": "1.0", "deleteSurface": {"surfaceId": SURFACE_ID}}
    ]

    rows = load_jsonl_rows(tmp_path / "batches.jsonl")
    assert [r["outcome"] for r in rows] == ["abstained", "abstained"]


async def test_unmatched_ui_intent_routes_to_pruned_fallback(tmp_path: Path) -> None:
    logger = BatchLogger(tmp_path / "batches.jsonl")
    pipeline = LockThenParallelPipeline(RuleStandIn(), logger)
    all_basic = set(get_basic_v1_catalog().components)

    resp = await pipeline.run_turn(
        TypeaheadRequest(
            text="Split the dinner bill with Sam",
            surface_mounted=True,
        ),
        session_id="s2",
    )
    assert resp.mode == "fallback"
    assert resp.messages == [
        {"version": "1.0", "deleteSurface": {"surfaceId": SURFACE_ID}}
    ]
    assert resp.trace.kept_components
    assert set(resp.trace.kept_components) < all_basic
    assert "Card" in resp.trace.kept_components
    assert "Video" not in resp.trace.kept_components

    pruning_row = next(r for r in resp.trace.rows if r.technique == "Pruning")
    assert pruning_row.label == "Which components to keep?"
    assert pruning_row.kept == resp.trace.kept_components
    assert pruning_row.prob is None

    logged = load_jsonl_rows(tmp_path / "batches.jsonl")
    assert len(logged) == 1
    assert logged[0]["outcome"] == "fallback"


async def test_tight_latency_budget_forces_text_only_on_unmatched_prompt(
    tmp_path: Path,
) -> None:
    logger = BatchLogger(tmp_path / "batches.jsonl")
    pipeline = LockThenParallelPipeline(RuleStandIn(), logger)

    resp = await pipeline.run_turn(
        TypeaheadRequest(
            text="Split the dinner bill with Sam",
            latency_budget_ms=350.0,
        ),
        session_id="s3",
    )
    assert resp.mode == "text_only"
    assert resp.trace.kept_components == []
    assert resp.lock.locked_template is None


async def test_template_lock_router_skip_and_backspace_unlock(tmp_path: Path) -> None:
    standin = RuleStandIn()
    model = ScriptedDecisionModel(standin)
    logger = BatchLogger(tmp_path / "batches.jsonl")
    pipeline = LockThenParallelPipeline(model, logger)

    turn1 = await pipeline.run_turn(
        TypeaheadRequest(text="Schedule a meeting with Priya"),
        session_id="s4",
    )
    assert turn1.mode == "card"
    assert turn1.lock.locked_template == "meeting"
    assert turn1.lock.locked_prefix == "Schedule a meeting with Priya"
    assert turn1.lock.surface_mounted is True
    assert turn1.lock.router_skipped is False
    assert turn1.trace.router_skipped is False
    assert any(r.question_id == "gate:needs_ui" for r in turn1.trace.rows)
    assert any(r.question_id == "route:template" for r in turn1.trace.rows)

    batches_after_t1 = len(model.seen_batches)
    turn2 = await pipeline.run_turn(
        TypeaheadRequest(
            text="Schedule a meeting with Priya Tuesday at 3pm",
            locked_template=turn1.lock.locked_template,
            locked_prefix=turn1.lock.locked_prefix,
            surface_mounted=turn1.lock.surface_mounted,
            video_visible=turn1.lock.video_visible,
        ),
        session_id="s4",
    )
    assert turn2.mode == "card"
    assert turn2.lock.router_skipped is True
    assert turn2.trace.router_skipped is True
    assert turn2.trace.question_count < turn1.trace.question_count
    turn2_qids = [
        q.id for b in model.seen_batches[batches_after_t1:] for q in b.questions
    ]
    assert "gate:needs_ui" not in turn2_qids
    assert "route:template" not in turn2_qids

    batches_after_t2 = len(model.seen_batches)
    turn3 = await pipeline.run_turn(
        TypeaheadRequest(
            text="What is the weather",
            locked_template=turn2.lock.locked_template,
            locked_prefix=turn2.lock.locked_prefix,
            surface_mounted=turn2.lock.surface_mounted,
            video_visible=turn2.lock.video_visible,
        ),
        session_id="s4",
    )
    assert turn3.mode == "text_only"
    assert turn3.lock.locked_template is None
    assert turn3.trace.router_skipped is False
    turn3_qids = [
        q.id for b in model.seen_batches[batches_after_t2:] for q in b.questions
    ]
    assert "gate:needs_ui" in turn3_qids


async def test_concurrent_binder_and_gated_isolation_and_rpc_schema_validation(
    tmp_path: Path,
) -> None:
    standin = RuleStandIn()
    in_flight = 0
    max_in_flight = 0

    async def delayed_handler(batch: DecisionBatch) -> tuple[DecisionAnswer, ...]:
        nonlocal in_flight, max_in_flight
        in_flight += 1
        max_in_flight = max(max_in_flight, in_flight)
        try:
            qids = {q.id for q in batch.questions}
            if any(qid.startswith("bind:") for qid in qids):
                await asyncio.sleep(0.03)
            elif any(qid == "gate:video_row" for qid in qids):
                await asyncio.sleep(0.01)
            return await standin(batch)
        finally:
            in_flight -= 1

    model = ScriptedDecisionModel(delayed_handler)
    logger = BatchLogger(tmp_path / "batches.jsonl")
    pipeline = LockThenParallelPipeline(model, logger)

    resp = await pipeline.run_turn(
        TypeaheadRequest(
            text="Schedule a meeting with Priya Tuesday at 3pm for 30 min on video",
            locked_template="meeting",
            locked_prefix="Schedule a meeting",
            surface_mounted=False,
        ),
        session_id="s5",
    )
    assert max_in_flight == 2
    assert resp.mode == "card"
    assert resp.lock.video_visible is True

    binding_rows = [r for r in resp.trace.rows if r.technique == "Binding"]
    gated_rows = [r for r in resp.trace.rows if r.technique == "Gated part"]
    assert len(binding_rows) == 5
    assert len(gated_rows) == 1
    assert {r.label: r.answer for r in binding_rows} == {
        "Who is it with?": "Priya",
        "Which day?": "Tue",
        "What time?": "3:00 PM",
        "How long?": "30 minutes",
        "What is it about?": "none",
    }
    assert gated_rows[0].question_id == "gate:video_row"
    assert gated_rows[0].answer == "yes"

    # Full v1.0 wire validation with Basic + RPC schema catalog succeeds.
    validate_payload(
        [get_basic_v1_catalog(), build_rpc_schema_catalog()],
        to_message_models(resp.messages),
    )
    comp_ids = {
        c["id"] for c in _find_op(resp.messages, "updateComponents")["components"]
    }
    assert "video_row" in comp_ids
    assert "agenda_input" in comp_ids
    assert "send_invite_btn" in comp_ids


async def test_empty_payload_skips_binder_and_evaluates_gated(tmp_path: Path) -> None:
    standin = RuleStandIn()
    model = ScriptedDecisionModel(standin)
    logger = BatchLogger(tmp_path / "batches.jsonl")
    pipeline = LockThenParallelPipeline(model, logger)

    resp = await pipeline.run_turn(
        TypeaheadRequest(text="Schedule a meeting"),
        session_id="s6",
    )
    assert resp.mode == "card"
    assert resp.lock.video_visible is False
    all_qids = [q.id for b in model.seen_batches for q in b.questions]
    assert not any(qid.startswith("bind:") for qid in all_qids)
    assert "gate:video_row" in all_qids

    data_op = _find_op(resp.messages, "updateDataModel")
    assert data_op == {
        "surfaceId": SURFACE_ID,
        "path": "/",
        "value": {
            "who": "",
            "day": "",
            "daySelected": [],
            "time": "",
            "length": "",
            "agenda": "",
            "agendaValid": False,
        },
    }


async def test_sub_threshold_abstention_and_declaration_order_tie_break(
    tmp_path: Path,
) -> None:
    def scripted(batch: DecisionBatch) -> tuple[DecisionAnswer, ...]:
        answers: list[DecisionAnswer] = []
        for q in batch.questions:
            if q.id.endswith(":who"):
                # Intentionally put /person_1 before /person_0 with equal probs.
                answers.append(
                    _choice_answer(
                        q,
                        {"/person_1": 0.85, "/person_0": 0.85, "none": 0.05},
                    )
                )
            elif q.id.endswith(":day"):
                # Sub-threshold (0.65 < 0.70): must abstain and not write /day.
                answers.append(_choice_answer(q, {"/day_0": 0.65, "none": 0.35}))
            elif q.id.endswith(":time"):
                answers.append(_choice_answer(q, {"/time_0": 0.91, "none": 0.09}))
            elif q.id.endswith(":length"):
                answers.append(_choice_answer(q, {"none": 0.92}))
            elif q.id.endswith(":agenda"):
                answers.append(_choice_answer(q, {"none": 0.92}))
            elif q.id == "gate:video_row":
                answers.append(_bool_answer(q, 0.10))
            else:
                answers.append(_bool_answer(q, 0.50))
        return tuple(answers)

    logger = BatchLogger(tmp_path / "batches.jsonl")
    pipeline = LockThenParallelPipeline(
        ScriptedDecisionModel(scripted),
        logger,
        threshold=DEFAULT_THRESHOLD,
    )

    resp = await pipeline.run_turn(
        TypeaheadRequest(
            text="Schedule a meeting with Priya or Alex Tuesday at 3pm",
            locked_template="meeting",
            locked_prefix="Schedule a meeting",
            surface_mounted=False,
        ),
        session_id="s7",
    )
    by_label = {r.label: r for r in resp.trace.rows if r.technique == "Binding"}
    assert by_label["Who is it with?"].answer == "Priya"
    assert by_label["Who is it with?"].prob == 0.85
    assert by_label["Who is it with?"].confident is True

    assert by_label["Which day?"].answer == "Tue"
    assert by_label["Which day?"].prob == 0.65
    assert by_label["Which day?"].confident is False

    data_val = _find_op(resp.messages, "updateDataModel")["value"]
    assert data_val["who"] == "Priya"
    assert data_val["day"] == ""
    assert data_val["daySelected"] == []
    assert data_val["time"] == "3:00 PM"

    # On a mounted surface, sub-threshold /day must not produce an updateDataModel op.
    resp_inc = await pipeline.run_turn(
        TypeaheadRequest(
            text="Schedule a meeting with Priya or Alex Tuesday at 3pm",
            locked_template="meeting",
            locked_prefix="Schedule a meeting",
            surface_mounted=True,
            video_visible=False,
        ),
        session_id="s7",
    )
    updated_paths = [
        op["path"] for op in _all_ops(resp_inc.messages, "updateDataModel")
    ]
    assert "/who" in updated_paths
    assert "/time" in updated_paths
    assert "/day" not in updated_paths
    assert "/daySelected" not in updated_paths


async def test_incremental_updates_preserve_agenda_and_gate_components_on_flip(
    tmp_path: Path,
) -> None:
    logger = BatchLogger(tmp_path / "batches.jsonl")
    pipeline = LockThenParallelPipeline(RuleStandIn(), logger)

    # Turn 2: mounted, video stays False -> no createSurface, no updateComponents, no /agenda.
    resp_no_flip = await pipeline.run_turn(
        TypeaheadRequest(
            text="Schedule a meeting with Priya Tuesday at 3pm",
            locked_template="meeting",
            locked_prefix="Schedule a meeting",
            surface_mounted=True,
            video_visible=False,
        ),
        session_id="s8",
    )
    assert _find_op(resp_no_flip.messages, "createSurface") is None
    assert _find_op(resp_no_flip.messages, "deleteSurface") is None
    assert _find_op(resp_no_flip.messages, "updateComponents") is None
    data_ops = {
        op["path"]: op["value"]
        for op in _all_ops(resp_no_flip.messages, "updateDataModel")
    }
    assert data_ops == {
        "/who": "Priya",
        "/day": "Tue",
        "/daySelected": ["Tue"],
        "/time": "3:00 PM",
    }
    assert "/agenda" not in data_ops
    assert "/agendaValid" not in data_ops

    # Turn 3: video flips False -> True -> emits updateComponents containing video_row.
    resp_flip_on = await pipeline.run_turn(
        TypeaheadRequest(
            text="Schedule a meeting with Priya Tuesday at 3pm on Zoom",
            locked_template="meeting",
            locked_prefix="Schedule a meeting",
            surface_mounted=True,
            video_visible=False,
        ),
        session_id="s8",
    )
    assert resp_flip_on.lock.video_visible is True
    assert _find_op(resp_flip_on.messages, "createSurface") is None
    comp_on = _find_op(resp_flip_on.messages, "updateComponents")
    assert comp_on is not None
    assert "video_row" in {c["id"] for c in comp_on["components"]}

    # Turn 4: video stays True -> omits updateComponents again.
    resp_stay_on = await pipeline.run_turn(
        TypeaheadRequest(
            text="Schedule a meeting with Priya Tuesday at 3pm for 45 min on Zoom",
            locked_template="meeting",
            locked_prefix="Schedule a meeting",
            surface_mounted=True,
            video_visible=True,
        ),
        session_id="s8",
    )
    assert resp_stay_on.lock.video_visible is True
    assert _find_op(resp_stay_on.messages, "updateComponents") is None

    # Turn 5: video flips True -> False -> emits updateComponents without video_row.
    resp_flip_off = await pipeline.run_turn(
        TypeaheadRequest(
            text="Schedule a meeting with Priya Tuesday at 3pm for 45 min",
            locked_template="meeting",
            locked_prefix="Schedule a meeting",
            surface_mounted=True,
            video_visible=True,
        ),
        session_id="s8",
    )
    assert resp_flip_off.lock.video_visible is False
    comp_off = _find_op(resp_flip_off.messages, "updateComponents")
    assert comp_off is not None
    assert "video_row" not in {c["id"] for c in comp_off["components"]}


async def test_decision_model_error_propagates_without_fallback_and_logs_error(
    tmp_path: Path,
) -> None:
    def failing_handler(batch: DecisionBatch) -> tuple[DecisionAnswer, ...]:
        del batch
        raise DecisionModelError("backend unavailable", code="DECISION_BACKEND_DOWN")

    logger = BatchLogger(tmp_path / "batches.jsonl")
    pipeline = LockThenParallelPipeline(ScriptedDecisionModel(failing_handler), logger)

    with pytest.raises(DecisionModelError, match="backend unavailable"):
        await pipeline.run_turn(
            TypeaheadRequest(text="Schedule a meeting with Priya"),
            session_id="s9",
        )

    with pytest.raises(DecisionModelError, match="backend unavailable"):
        await pipeline.run_turn(
            TypeaheadRequest(
                text="Schedule a meeting with Priya",
                locked_template="meeting",
                locked_prefix="Schedule a meeting",
                surface_mounted=True,
            ),
            session_id="s9",
        )

    logged = load_jsonl_rows(tmp_path / "batches.jsonl")
    assert len(logged) == 2
    assert [r["outcome"] for r in logged] == ["error", "error"]
    assert logged[0]["stage"] == "router"
    assert logged[1]["stage"] == "locked_parallel"


async def test_validation_service_valid_invalid_rate_limit_timeout_malformed_and_no_prompt_leak(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    logger = BatchLogger(tmp_path / "batches.jsonl")
    limiter = SessionRateLimiter(max_calls=3, window_seconds=60.0)
    svc = ValidationService(RuleStandIn(), logger, rate_limiter=limiter)

    # 1. Valid launch agenda (ok=True, real recorded prob 0.94).
    valid = await svc.handle_call(
        _make_rpc_envelope("Q3 product launch readiness", call_id="c-valid"),
        session_id="sess-val",
    )
    assert valid.trace.ok is True
    assert valid.trace.error_code is None
    assert valid.trace.message == ""
    assert valid.trace.row is not None
    assert valid.trace.row.technique == "Validation"
    assert valid.trace.row.question_id == "predicate:agenda_on_topic"
    assert valid.trace.row.label == "Is the agenda about the launch?"
    assert valid.trace.row.confident is True
    assert valid.trace.row.ok is True
    assert valid.trace.row.prob == 0.94
    assert valid.messages == [{
        "version": "1.0",
        "agentFunctionResponse": {"functionCallId": "c-valid", "value": True},
    }]

    # 2. Off-topic agenda (ok=False, real recorded prob 0.92 for "no").
    invalid = await svc.handle_call(
        _make_rpc_envelope("Office snack budget", call_id="c-invalid"),
        session_id="sess-val",
    )
    assert invalid.trace.ok is False
    assert invalid.trace.error_code is None
    assert invalid.trace.message == AGENDA_REJECT
    assert invalid.trace.row is not None
    assert invalid.trace.row.ok is False
    assert invalid.trace.row.confident is True
    assert invalid.trace.row.answer == "no"
    assert invalid.trace.row.prob == 0.92
    assert invalid.messages == [{
        "version": "1.0",
        "agentFunctionResponse": {"functionCallId": "c-invalid", "value": False},
    }]

    # 3. Third call consumes remaining quota; fourth triggers RATE_LIMITED.
    await svc.handle_call(
        _make_rpc_envelope("Launch review", call_id="c-3"),
        session_id="sess-val",
    )
    rate_limited = await svc.handle_call(
        _make_rpc_envelope("Launch review 2", call_id="c-4"),
        session_id="sess-val",
    )
    assert rate_limited.trace.ok is None
    assert rate_limited.trace.row is None
    assert rate_limited.trace.error_code == "RATE_LIMITED"
    assert (
        rate_limited.messages[0]["agentFunctionResponse"]["error"]["code"]
        == "RATE_LIMITED"
    )

    # 4. Malformed envelope triggers synthetic INVALID_ARGUMENTS.
    malformed = await svc.handle_call(
        {"version": "1.0", "unknownOp": {}},
        session_id="sess-val",
    )
    assert malformed.trace.ok is None
    assert malformed.trace.error_code == "INVALID_ARGUMENTS"
    assert (
        malformed.messages[0]["agentFunctionResponse"]["error"]["code"]
        == "INVALID_ARGUMENTS"
    )

    # 5. Timeout maps to scrubbed EXECUTION_ERROR without leaking prompt.
    fast_predicate = replace(AGENDA_PREDICATE, timeout_seconds=0.05)
    monkeypatch.setattr("server.rpc_validation.AGENDA_PREDICATE", fast_predicate)

    async def slow_model(batch: DecisionBatch) -> tuple[DecisionAnswer, ...]:
        del batch
        await asyncio.sleep(0.25)
        raise AssertionError("should have timed out")

    timeout_svc = ValidationService(
        ScriptedDecisionModel(slow_model),
        logger,
        rate_limiter=SessionRateLimiter(max_calls=10, window_seconds=60.0),
    )
    timed_out = await timeout_svc.handle_call(
        _make_rpc_envelope("Launch timeline", call_id="c-timeout"),
        session_id="sess-timeout",
    )
    assert timed_out.trace.ok is None
    assert timed_out.trace.row is None
    assert timed_out.trace.error_code == "EXECUTION_ERROR"
    assert (
        timed_out.messages[0]["agentFunctionResponse"]["error"]["code"]
        == "EXECUTION_ERROR"
    )

    # 6. Verify AGENDA_PREDICATE.question_prompt never leaks into any JSON response.
    for resp in (valid, invalid, rate_limited, malformed, timed_out):
        serialized = json.dumps(resp.model_dump(by_alias=True))
        assert AGENDA_PREDICATE.question_prompt not in serialized

    logged = load_jsonl_rows(tmp_path / "batches.jsonl")
    assert all(r["stage"] == "validation" for r in logged)


async def test_express_fallback_generator_missing_key_success_and_rate_limit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)

    unavailable = ExpressFallbackGenerator()
    assert unavailable.is_available is False
    with pytest.raises(FallbackUnavailableError):
        await unavailable.generate(
            FallbackRequest(
                text="Split the dinner bill with Sam",
                kept_components=["Card", "Column", "Row", "Text", "TextField"],
            ),
            session_id="s11",
        )

    captured_calls: list[dict[str, Any]] = []

    async def fake_generate_content(*, model: str, contents: str, config: Any) -> Any:
        captured_calls.append({"model": model, "contents": contents, "config": config})
        return SimpleNamespace(
            text=(
                "<a2ui>\n"
                f'surface("{SURFACE_ID}")\n'
                'root = Card(Column([Text("### Split Dinner Bill"), Text("With'
                ' Sam")]))\n'
                "</a2ui>"
            )
        )

    fake_client = SimpleNamespace(
        aio=SimpleNamespace(
            models=SimpleNamespace(generate_content=fake_generate_content)
        )
    )
    limiter = SessionRateLimiter(max_calls=1, window_seconds=60.0)
    gen = ExpressFallbackGenerator(
        rate_limiter=limiter,
        model_name="gemini-test-fallback",
        genai_client=fake_client,
    )
    assert gen.is_available is True

    result = await gen.generate(
        FallbackRequest(
            text="Split the dinner bill with Sam",
            kept_components=["Button", "NotARealComponent"],
            surface_id=SURFACE_ID,
        ),
        session_id="s11",
    )
    assert result.model == "gemini-test-fallback"
    assert result.llm_ms >= 0.0
    create_op = _find_op(result.messages, "createSurface")
    assert create_op is not None
    assert create_op["surfaceId"] == SURFACE_ID
    components = create_op.get("components") or (
        (_find_op(result.messages, "updateComponents") or {}).get("components")
    )
    assert components is not None
    assert any(
        c.get("id") == "root" and c.get("component") == "Card" for c in components
    )
    validate_payload([get_basic_v1_catalog()], to_message_models(result.messages))

    assert len(captured_calls) == 1
    sys_instruction = captured_calls[0]["config"].system_instruction
    assert "Card" in sys_instruction
    assert "Button" in sys_instruction
    assert "AudioPlayer" not in sys_instruction
    assert "NotARealComponent" not in sys_instruction
    assert (
        str(captured_calls[0]["config"].thinking_config.thinking_level)
        .lower()
        .endswith("low")
    )

    with pytest.raises(FallbackRateLimitedError):
        await gen.generate(
            FallbackRequest(text="Split lunch with Alex"),
            session_id="s11",
        )

    # Unparseable / empty LLM output raises FallbackGenerationError.
    bad_client = SimpleNamespace(
        aio=SimpleNamespace(
            models=SimpleNamespace(
                generate_content=lambda **_: asyncio.sleep(
                    0, result=SimpleNamespace(text="plain text without a2ui tags")
                )
            )
        )
    )
    bad_gen = ExpressFallbackGenerator(genai_client=bad_client)
    with pytest.raises(FallbackGenerationError):
        await bad_gen.generate(
            FallbackRequest(text="Split lunch"),
            session_id="s12",
        )


async def test_default_cascade_formatter_marks_live_typeahead_context(
    tmp_path: Path,
) -> None:
    seen_batches: list[DecisionBatch] = []

    def handler(batch: DecisionBatch) -> tuple[DecisionAnswer, ...]:
        seen_batches.append(batch)
        answers: list[DecisionAnswer] = []
        for q in batch.questions:
            if q.kind.value == "boolean":
                answers.append(_bool_answer(q, 0.1))
            else:
                cands = q.candidates()
                winner = "none" if "none" in cands else cands[0]
                rest = 0.1 / max(len(cands) - 1, 1)
                probs = {c: 0.9 if c == winner else rest for c in cands}
                answers.append(_choice_answer(q, probs))
        return tuple(answers)

    pipeline = LockThenParallelPipeline(
        ScriptedDecisionModel(handler),
        BatchLogger(tmp_path / "batches.jsonl"),
    )
    res = await pipeline.run_turn(TypeaheadRequest(text="Sched"), session_id="s-fmt")
    assert res.mode == "text_only"
    assert len(seen_batches) == 1
    batch = seen_batches[0]
    assert "live typing" in (batch.state or "")
    gate_q = next(q for q in batch.questions if q.id == "gate:needs_ui")
    assert "fragment" in gate_q.prompt.lower()
    assert "incomplete" in gate_q.context["no"].lower()


async def test_pipeline_binds_lowercase_person_and_about_topic_into_agenda(
    tmp_path: Path,
) -> None:
    pipeline = LockThenParallelPipeline(
        RuleStandIn(),
        BatchLogger(tmp_path / "batches.jsonl"),
    )
    res = await pipeline.run_turn(
        TypeaheadRequest(
            text=(
                "Schedule a meeting with joe next week at 2pm on wednesday"
                " about buying a house. Let's use Meet for the video"
            ),
            locked_template="meeting",
            locked_prefix="Schedule a meeting",
            surface_mounted=True,
        ),
        session_id="s-agenda-bind",
    )
    assert res.mode == "card"
    updates = {
        msg["updateDataModel"]["path"]: msg["updateDataModel"]["value"]
        for msg in res.messages
        if "updateDataModel" in msg
    }
    assert updates["/who"] == "Joe"
    assert updates["/day"] == "Wed"
    assert updates["/time"] == "2:00 PM"
    assert updates["/agenda"] == "buying a house"
    assert res.lock.video_visible is True


async def test_pipeline_threads_session_id_skips_empty_bind_and_logs_extractor(
    tmp_path: Path,
) -> None:
    seen_sessions: list[str] = []

    class RecordingExtractor:
        meta = ExtractorMeta(
            backend="gliner2",
            model_id="fastino/gliner2-base-v1",
            uses_llm=False,
        )

        def __init__(self, candidates: dict[str, str]) -> None:
            self._candidates = candidates

        async def extract(
            self,
            text: str,
            *,
            session_id: str = "default",
            max_per_group: int = 4,
        ) -> ExtractionResult:
            del text, max_per_group
            seen_sessions.append(session_id)
            return ExtractionResult(
                candidates=dict(self._candidates),
                meta=self.meta,
                latency_ms=42.25,
                cached=False,
            )

        async def warmup(self) -> None:
            return None

        async def aclose(self) -> None:
            return None

    log_path = tmp_path / "extractor_batches.jsonl"
    pipeline = LockThenParallelPipeline(
        RuleStandIn(),
        BatchLogger(log_path),
        extractor=RecordingExtractor({}),
    )
    res = await pipeline.run_turn(
        TypeaheadRequest(
            text="Schedule a meeting",
            locked_template="meeting",
            locked_prefix="Schedule a meeting",
            surface_mounted=True,
        ),
        session_id="sess-xyz-123",
    )
    assert seen_sessions == ["sess-xyz-123"]
    assert all(row.technique != "Binding" for row in res.trace.rows)
    assert res.trace.extractor is not None
    assert res.trace.extractor.backend == "gliner2"
    assert res.trace.extractor_ms == 42.25

    rows = load_jsonl_rows(log_path)
    assert len(rows) == 1
    assert rows[0]["extractor_backend"] == "gliner2"
    assert rows[0]["extractor_ms"] == 42.25


async def test_pipeline_logs_error_row_when_extractor_raises(tmp_path: Path) -> None:
    class ExplodingExtractor:
        meta = ExtractorMeta(
            backend="flash-lite",
            model_id="gemini-3.5-flash-lite",
            uses_llm=True,
        )

        async def extract(
            self,
            text: str,
            *,
            session_id: str = "default",
            max_per_group: int = 4,
        ) -> ExtractionResult:
            del text, session_id, max_per_group
            raise ExtractorError("EXTRACTOR_TIMEOUT", "timed out")

        async def warmup(self) -> None:
            return None

        async def aclose(self) -> None:
            return None

    log_path = tmp_path / "extractor_error.jsonl"
    pipeline = LockThenParallelPipeline(
        RuleStandIn(),
        BatchLogger(log_path),
        extractor=ExplodingExtractor(),
    )
    with pytest.raises(ExtractorError) as exc_info:
        await pipeline.run_turn(
            TypeaheadRequest(text="Schedule a meeting with Joe"),
            session_id="sess-err",
        )
    assert exc_info.value.code == "EXTRACTOR_TIMEOUT"
    rows = load_jsonl_rows(log_path)
    assert len(rows) == 1
    assert rows[0]["outcome"] == "error"
    assert rows[0]["extractor_backend"] == "flash-lite"
    assert "gate:needs_ui" in rows[0]["question_ids"]
