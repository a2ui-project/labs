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

"""Unit tests for Wave 1 foundation: schemas, RuleStandIn, and backend factory."""

from __future__ import annotations

import pytest
from a2ui.experimental.decision import (
    DecisionBatch,
    DecisionQuestion,
    MockDecisionModel,
    QuestionKind,
)
from pydantic import ValidationError

from server.backend import (
    describe_decision_model,
    get_decision_threshold,
    load_decision_model,
)
from server.schemas import (
    MAX_HISTORY_TURNS,
    MAX_TEXT_CHARS,
    ChatRequest,
    ChatTurn,
    ProseRequest,
)
from server.standin import RuleStandIn


def _make_prose_batch(state: str) -> DecisionBatch:
    return DecisionBatch(
        state=state,
        questions=(
            DecisionQuestion(
                id="gate:has_structured_content",
                kind=QuestionKind.BOOLEAN,
                prompt="Contains concrete structured record?",
            ),
            DecisionQuestion(
                id="select:template",
                kind=QuestionKind.CHOICE,
                prompt="Select template.",
                options=("order_details", "host_health", "resort_status"),
                allow_none=True,
            ),
        ),
    )


async def test_standin_matches_all_three_record_domains() -> None:
    model = RuleStandIn()

    order_ans = {
        a.question_id: a
        for a in await model(
            _make_prose_batch(
                "Your order ORD-8492 ($148.50) is out for delivery via Courier Express."
            )
        )
    }
    assert order_ans["gate:has_structured_content"].yes > 0.85
    assert order_ans["select:template"].top()[0] == "order_details"
    assert order_ans["select:template"].distribution.calibrated is False

    host_ans = {
        a.question_id: a
        for a in await model(
            _make_prose_batch(
                "Production server prod-web-04 is degraded at 87% CPU after 412 hours"
                " of uptime."
            )
        )
    }
    assert host_ans["gate:has_structured_content"].yes > 0.85
    assert host_ans["select:template"].top()[0] == "host_health"

    resort_ans = {
        a.question_id: a
        for a in await model(
            _make_prose_batch(
                "Snowbird is Open with summit elevation of 11,000 ft, 114 in snow"
                " depth, and 85 / 140 runs open."
            )
        )
    }
    assert resort_ans["gate:has_structured_content"].yes > 0.85
    assert resort_ans["select:template"].top()[0] == "resort_status"


async def test_standin_abstains_on_general_advice_and_ignores_user_query_prefix() -> (
    None
):
    model = RuleStandIn()
    state = (
        "User Query: Check order ORD-8492 for me\nResponse:\n"
        "When debugging high CPU on Linux servers, start with top or perf."
    )
    answers = {a.question_id: a for a in await model(_make_prose_batch(state))}
    assert answers["gate:has_structured_content"].yes < 0.30
    assert answers["select:template"].top()[0] == "none"


def test_load_decision_model_defaults_to_standin(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("DECISION_BACKEND", raising=False)
    monkeypatch.delenv("A2UI_DECISION_BACKEND", raising=False)

    model, is_standin = load_decision_model()
    assert isinstance(model, RuleStandIn)
    assert is_standin is True


def test_load_decision_model_marks_mock_as_standin(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("DECISION_BACKEND", "mock")
    monkeypatch.delenv("A2UI_DECISION_BACKEND", raising=False)

    model, is_standin = load_decision_model()
    assert is_standin is True
    assert isinstance(model, MockDecisionModel)
    assert describe_decision_model(model, "mock") == ("mock", "mock")


def test_load_decision_model_forwards_generic_env_overrides(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("DECISION_BACKEND", "gemini")
    monkeypatch.delenv("A2UI_DECISION_BACKEND", raising=False)
    monkeypatch.setenv("A2UI_DECISION_URL", "https://example.test/v1beta/decisions")
    monkeypatch.setenv("A2UI_DECISION_MODEL", "custom-decision-model")
    monkeypatch.setenv("A2UI_DECISION_AUTH", "test-api-key")
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)

    captured: dict[str, object] = {}

    def _fake_create(**kwargs: object) -> object:
        captured.update(kwargs)
        return object()

    monkeypatch.setattr("server.backend.create_playground_model", _fake_create)
    _, is_standin = load_decision_model()

    assert is_standin is False
    assert captured == {
        "kind": "gemini",
        "endpoint_url": "https://example.test/v1beta/decisions",
        "model": "custom-decision-model",
        "auth": "test-api-key",
    }


def test_load_decision_model_raises_on_unknown_backend(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("DECISION_BACKEND", "nonexistent")
    with pytest.raises(ValueError, match="Unknown decision backend"):
        load_decision_model()


def test_get_decision_threshold_validation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("DECISION_THRESHOLD", raising=False)
    assert get_decision_threshold() == 0.70

    monkeypatch.setenv("DECISION_THRESHOLD", "0.82")
    assert get_decision_threshold() == 0.82

    for bad in ("0", "-0.1", "1.5", "nan", "abc"):
        monkeypatch.setenv("DECISION_THRESHOLD", bad)
        with pytest.raises(ValueError, match="DECISION_THRESHOLD"):
            get_decision_threshold()


def test_request_schema_bounds() -> None:
    with pytest.raises(ValidationError):
        ProseRequest(text="x" * (MAX_TEXT_CHARS + 1))

    with pytest.raises(ValidationError):
        ProseRequest(text="ok", surface_id="../bad/path")

    with pytest.raises(ValidationError):
        ChatRequest(message="   ")

    too_many_turns = [
        ChatTurn(role="user", text="hi") for _ in range(MAX_HISTORY_TURNS + 1)
    ]
    with pytest.raises(ValidationError):
        ChatRequest(message="hello", history=too_many_turns)

    valid = ChatRequest(
        message="Check ORD-8492",
        history=[ChatTurn(role="user", text="hi")],
        surface_id="card_turn_1",
    )
    assert valid.surface_id == "card_turn_1"
