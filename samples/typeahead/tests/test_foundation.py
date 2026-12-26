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

"""Unit tests for Wave 1 foundation modules."""

from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import patch

import pytest
from a2ui.experimental.decision import (
    DecisionBatch,
    DecisionQuestion,
    QuestionKind,
)
from pydantic import ValidationError

from scripts.report_latency import format_markdown_table
from scripts.report_latency import main as report_main
from server.backend import describe_model, load_decision_model, load_threshold
from server.contracts import (
    BatchTrace,
    ExtractorMeta,
    HealthResponse,
    ModelMeta,
    TypeaheadRequest,
)
from server.metrics import BatchLogger, compute_latency_summary, load_jsonl_rows
from server.parse import normalize_extracted_candidates, parse_utterance
from server.recording import RecordingDecisionBackend, flatten_recorded_calls
from server.standin import RuleStandIn


def test_parse_utterance_emits_indexed_scalar_keys_in_order() -> None:
    payload = parse_utterance(
        "Schedule a meeting with Priya or Alex Tuesday at 3pm for 30 min"
    )
    assert payload == {
        "person_0": "Priya",
        "person_1": "Alex",
        "day_0": "Tue",
        "time_0": "3:00 PM",
        "length_0": "30 minutes",
    }
    assert all(isinstance(v, str) for v in payload.values())


def test_parse_utterance_omits_empty_groups_and_caps_at_four() -> None:
    assert parse_utterance("Schedule a meeting") == {}
    assert parse_utterance("Sched") == {}
    assert parse_utterance("How much is the baggage fee?") == {}
    payload = parse_utterance(
        "Meet Priya, Alex, Jordan, Sam, Maya, and Taylor at 9am or 10:30am for 1 hour"
    )
    assert payload == {
        "person_0": "Priya",
        "person_1": "Alex",
        "person_2": "Jordan",
        "person_3": "Sam",
        "time_0": "9:00 AM",
        "time_1": "10:30 AM",
        "length_0": "1 hour",
    }
    assert "person_4" not in payload
    assert "day_0" not in payload


def test_parse_utterance_handles_lowercase_cue_names_contractions_and_topics() -> None:
    payload = parse_utterance(
        "Schedule a meeting with joe next week at 2pm on wednesday about buying a"
        " house. Let's use Meet for the video"
    )
    assert payload == {
        "person_0": "Joe",
        "day_0": "Wed",
        "time_0": "2:00 PM",
        "topic_0": "buying a house",
    }

    multi = parse_utterance(
        "Schedule a meeting with joe and sarah about launch checklist review on Tuesday"
        " at 3pm"
    )
    assert multi == {
        "person_0": "Joe",
        "person_1": "Sarah",
        "day_0": "Tue",
        "time_0": "3:00 PM",
        "topic_0": "launch checklist review",
    }


async def test_rule_standin_answers_all_sdk_question_ids() -> None:
    standin = RuleStandIn()
    recorder = RecordingDecisionBackend(standin)
    batch = DecisionBatch(
        state="Schedule a meeting with Priya Tuesday at 3pm for 30 min on video",
        questions=(
            DecisionQuestion(
                id="gate:needs_ui",
                kind=QuestionKind.BOOLEAN,
                prompt="Need UI?",
            ),
            DecisionQuestion(
                id="route:template",
                kind=QuestionKind.CHOICE,
                prompt="Template?",
                options=("meeting",),
                allow_none=True,
            ),
            DecisionQuestion(
                id="prune:0:Card",
                kind=QuestionKind.BOOLEAN,
                prompt="Keep Card?",
            ),
            DecisionQuestion(
                id="prune:0:Video",
                kind=QuestionKind.BOOLEAN,
                prompt="Keep Video?",
            ),
            DecisionQuestion(
                id="bind:basic:MeetingCard:who",
                kind=QuestionKind.CHOICE,
                prompt="Who?",
                options=("/person_0", "/day_0"),
                allow_none=True,
            ),
            DecisionQuestion(
                id="gate:video_row",
                kind=QuestionKind.BOOLEAN,
                prompt="Video row?",
            ),
            DecisionQuestion(
                id="predicate:agenda_on_topic",
                kind=QuestionKind.BOOLEAN,
                prompt="On topic?",
            ),
        ),
    )
    answers = await recorder(batch)
    by_id = {ans.question_id: ans for ans in answers}
    assert by_id["gate:needs_ui"].yes > 0.85
    assert by_id["route:template"].top()[0] == "meeting"
    assert by_id["prune:0:Card"].yes > 0.8
    assert by_id["prune:0:Video"].yes < 0.2
    assert by_id["bind:basic:MeetingCard:who"].top()[0] == "/person_0"
    assert by_id["gate:video_row"].yes > 0.8
    assert by_id["predicate:agenda_on_topic"].yes < 0.2

    qs, recorded_ans, total_ms = flatten_recorded_calls(recorder.calls)
    assert len(qs) == 7
    assert len(recorded_ans) == 7
    assert total_ms >= 0.0


def test_backend_bridge_reads_decision_backend_and_forwards_generic_env(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("DECISION_BACKEND", raising=False)
    monkeypatch.delenv("A2UI_DECISION_BACKEND", raising=False)
    model = load_decision_model()
    meta = describe_model(model)
    assert meta.backend == "standin"
    assert meta.is_standin is True

    monkeypatch.setenv("DECISION_BACKEND", "step0")
    monkeypatch.setenv("A2UI_DECISION_URL", "http://127.0.0.1:8080/v1/completions")
    monkeypatch.setenv("A2UI_DECISION_MODEL", "local-step0")
    monkeypatch.setenv("A2UI_DECISION_AUTH", "test-token")
    sentinel = object()
    with patch(
        "server.backend.adapters.create_playground_model", return_value=sentinel
    ) as mock_create:
        loaded = load_decision_model()
    assert loaded is sentinel
    mock_create.assert_called_once_with(
        kind="step0",
        endpoint_url="http://127.0.0.1:8080/v1/completions",
        model="local-step0",
        auth="test-token",
    )


def test_threshold_validation(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("DECISION_THRESHOLD", raising=False)
    assert load_threshold() == 0.70
    monkeypatch.setenv("DECISION_THRESHOLD", "0.85")
    assert load_threshold() == 0.85
    monkeypatch.setenv("DECISION_THRESHOLD", "1.5")
    with pytest.raises(ValueError, match="DECISION_THRESHOLD"):
        load_threshold()


def test_typeahead_request_rejects_unknown_fields_and_invalid_template() -> None:
    req = TypeaheadRequest.model_validate({
        "text": "Schedule a meeting",
        "lockedTemplate": "meeting",
        "lockedPrefix": "Schedule a meeting",
        "surfaceMounted": True,
        "latencyBudgetMs": 350,
    })
    assert req.locked_template == "meeting"
    assert req.surface_mounted is True
    assert req.latency_budget_ms == 350.0
    with pytest.raises(ValidationError):
        TypeaheadRequest.model_validate({"text": "hi", "sessionId": "forged"})
    with pytest.raises(ValidationError):
        TypeaheadRequest.model_validate(
            {"text": "hi", "lockedTemplate": "expense_split"}
        )


async def test_metrics_logger_and_latency_report_exclude_standin_by_default(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    log_path = tmp_path / "batches.jsonl"
    logger = BatchLogger(log_path)
    await logger.append(
        logger.make_entry(
            backend="standin",
            model_id="standin (keyword rules, not a model)",
            stage="router",
            text_len=18,
            question_ids=["gate:needs_ui", "route:template"],
            answers=[{"id": "gate:needs_ui", "answer": "yes", "prob": 0.92}],
            latency_ms=1.2,
            router_skipped=False,
            outcome="applied",
        )
    )
    await logger.append(
        logger.make_entry(
            backend="gemini",
            model_id="gemini-decision-1",
            stage="router",
            text_len=18,
            question_ids=["gate:needs_ui", "route:template", "prune:0:Card"],
            answers=[{"id": "gate:needs_ui", "answer": "yes", "prob": 0.91}],
            latency_ms=180.0,
            router_skipped=False,
            outcome="fallback",
        )
    )
    await logger.append(
        logger.make_entry(
            backend="gemini",
            model_id="gemini-decision-1",
            stage="locked_parallel",
            text_len=40,
            question_ids=["bind:who", "gate:video_row"],
            answers=[{"id": "bind:who", "answer": "/person_0", "prob": 0.62}],
            latency_ms=120.0,
            router_skipped=True,
            outcome="abstained",
            below_threshold_count=1,
        )
    )

    rows = load_jsonl_rows(log_path)
    assert len(rows) == 3

    real_only = compute_latency_summary(rows, include_standin=False)
    assert list(real_only.keys()) == ["gemini (gemini-decision-1)"]
    stats = real_only["gemini (gemini-decision-1)"]
    assert stats["batches"] == 2
    assert stats["p50_ms"] == 150.0
    assert stats["p95_ms"] == 177.0
    assert stats["fallback_share"] == 0.5
    assert stats["below_threshold_share"] == 0.5
    assert stats["router_skip_count"] == 1
    assert stats["router_skip_saved_questions"] == 1.0

    with_standin = compute_latency_summary(rows, include_standin=True)
    assert len(with_standin) == 2
    assert "| Backend |" in format_markdown_table(real_only)

    exit_code = report_main(["--log", str(log_path), "--json"])
    assert exit_code == 0
    parsed = json.loads(capsys.readouterr().out)
    assert "gemini (gemini-decision-1)" in parsed
    assert all("standin" not in k for k in parsed)


def test_normalize_extracted_candidates_handles_all_groups_and_limits() -> None:
    long_topic = "buying a house " * 15
    payload = normalize_extracted_candidates({
        "person": [
            "joe",
            "priya patel",
            "McDonald",
            "JOE",
            "alex",
            "maya",
        ],
        "day": ["next wednesday", "saturday", "today", "Wed", "tomorrow"],
        "time": ["2pm", "noon", "midnight", "14:30", "2:00 pm"],
        "length": ["half an hour", "an hour", "45 mins", "30 minutes"],
        "topic": [f"  {long_topic}!!! ", "meeting", "call", "x", "Q4 roadmap."],
    })
    assert payload["person_0"] == "Joe"
    assert payload["person_1"] == "Priya Patel"
    assert payload["person_2"] == "McDonald"
    assert payload["person_3"] == "Alex"
    assert "person_4" not in payload

    assert payload["day_0"] == "Wed"
    assert payload["day_1"] == "Sat"
    assert payload["day_2"] == "Today"
    assert payload["day_3"] == "Tomorrow"

    assert payload["time_0"] == "2:00 PM"
    assert payload["time_1"] == "12:00 PM"
    assert payload["time_2"] == "12:00 AM"
    assert payload["time_3"] == "2:30 PM"

    assert payload["length_0"] == "30 minutes"
    assert payload["length_1"] == "1 hour"
    assert payload["length_2"] == "45 minutes"
    assert "length_3" not in payload

    assert len(payload["topic_0"]) <= 120
    assert payload["topic_0"].startswith("buying a house")
    assert payload["topic_1"] == "Q4 roadmap"
    assert "topic_2" not in payload


def test_extractor_wire_contracts_serialize_camelcase_and_keep_defaults() -> None:
    meta = ExtractorMeta(
        backend="flash-lite",
        model_id="gemini-3.5-flash-lite",
        uses_llm=True,
    )
    trace = BatchTrace(
        extractor=meta,
        extractor_ms=42.5,
        extractor_cached=True,
    )
    dumped_trace = trace.model_dump(by_alias=True)
    assert dumped_trace["extractor"] == {
        "backend": "flash-lite",
        "modelId": "gemini-3.5-flash-lite",
        "usesLlm": True,
    }
    assert dumped_trace["extractorMs"] == 42.5
    assert dumped_trace["extractorCached"] is True

    legacy_health = HealthResponse(
        model=ModelMeta(backend="standin", model_id="standin", is_standin=True),
        threshold=0.7,
        gemini_live_available=False,
        fallback_available=False,
    )
    assert legacy_health.extractor is None


async def test_compute_latency_summary_separates_extractors_and_keeps_legacy_rows(
    tmp_path: Path,
) -> None:
    log_path = tmp_path / "mixed.jsonl"
    logger = BatchLogger(log_path)
    await logger.append(
        logger.make_entry(
            backend="jev",
            model_id="jev-1.14.0",
            stage="locked_parallel",
            text_len=40,
            question_ids=["bind:who"],
            answers=[],
            latency_ms=110.0,
            router_skipped=True,
            outcome="applied",
        )
    )
    await logger.append(
        logger.make_entry(
            backend="jev",
            model_id="jev-1.14.0",
            stage="locked_parallel",
            text_len=40,
            question_ids=["bind:who"],
            answers=[],
            latency_ms=120.0,
            router_skipped=True,
            outcome="applied",
            extractor_backend="gliner2",
            extractor_ms=45.0,
        )
    )
    await logger.append(
        logger.make_entry(
            backend="jev",
            model_id="jev-1.14.0",
            stage="locked_parallel",
            text_len=40,
            question_ids=["bind:who"],
            answers=[],
            latency_ms=130.0,
            router_skipped=True,
            outcome="applied",
            extractor_backend="gliner2",
            extractor_ms=85.0,
        )
    )
    await logger.append(
        logger.make_entry(
            backend="jev",
            model_id="jev-1.14.0",
            stage="locked_parallel",
            text_len=40,
            question_ids=["bind:who"],
            answers=[],
            latency_ms=125.0,
            router_skipped=True,
            outcome="applied",
            extractor_backend="gliner2",
            extractor_ms=0.0,
            extractor_cached=True,
        )
    )
    await logger.append(
        logger.make_entry(
            backend="jev",
            model_id="jev-1.14.0",
            stage="locked_parallel",
            text_len=40,
            question_ids=["bind:who"],
            answers=[],
            latency_ms=140.0,
            router_skipped=True,
            outcome="applied",
            extractor_backend="flash-lite",
            extractor_ms=210.0,
        )
    )

    summary = compute_latency_summary(load_jsonl_rows(log_path))
    assert set(summary.keys()) == {
        "jev (jev-1.14.0)",
        "jev (jev-1.14.0) [gliner2]",
        "jev (jev-1.14.0) [flash-lite]",
    }
    assert summary["jev (jev-1.14.0)"]["extractor_p50_ms"] == 0.0
    assert summary["jev (jev-1.14.0) [gliner2]"]["extractor_p50_ms"] == 65.0
    assert summary["jev (jev-1.14.0) [gliner2]"]["extractor_p95_ms"] == 83.0
    assert summary["jev (jev-1.14.0) [flash-lite]"]["extractor_p50_ms"] == 210.0

    table = format_markdown_table(summary)
    assert "Extractor p50/p95 (ms)" in table
    assert "65.0/83.0" in table
