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

"""FastAPI integration tests for Card Dealer HTTP endpoints and security controls."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from a2ui.experimental.decision import DecisionBatch, DecisionModelError
from a2ui.experimental.decision.prose import (
    DeterministicMockExtractor,
    FieldExtractionError,
)
from fastapi.testclient import TestClient

from server.app import SlidingWindowRateLimiter, create_app
from server.chat_agent import CHAT_SYSTEM_PROMPT, ChatAgentError
from server.extractors import RegexFieldExtractor
from server.schemas import MAX_HISTORY_TURNS, MAX_TEXT_CHARS
from server.standin import RuleStandIn
from server.templates import SAMPLE_FIXTURES


class _FailingDecisionModel:
    backend_kind = "gemini"
    model_id = "gemini-decision-1"

    async def __call__(self, batch: DecisionBatch) -> tuple[Any, ...]:
        del batch
        raise DecisionModelError("secret-token-should-not-leak")

    async def aclose(self) -> None:
        pass


class _FailingExtractor:
    model_id = "gemini-3.5-flash-lite"

    async def extract(
        self, text: str, fields: Any, *, timeout_seconds: float | None = None
    ) -> Any:
        del text, fields, timeout_seconds
        raise FieldExtractionError("internal extractor secret detail")


class _StubChatAgent:
    model_id = "gemini-4-hydrogen"
    system_prompt = CHAT_SYSTEM_PROMPT

    def __init__(
        self, reply_text: str | None = None, *, error: ChatAgentError | None = None
    ) -> None:
        self._reply_text = reply_text or ""
        self._error = error
        self.received: list[tuple[str, list[Any]]] = []

    async def reply(self, message: str, history: Any = ()) -> tuple[str, float]:
        self.received.append((message, list(history)))
        if self._error is not None:
            raise self._error
        return self._reply_text, 42.5


def _make_client(
    tmp_path: Path,
    *,
    decision_model: Any = None,
    is_standin_model: bool = True,
    extractor: Any = None,
    is_standin_extractor: bool = True,
    chat_agent: Any = None,
    rate_limit_rpm: int = 60,
) -> TestClient:
    app = create_app(
        decision_model=decision_model or RuleStandIn(),
        is_standin_model=is_standin_model,
        extractor=extractor or RegexFieldExtractor(),
        is_standin_extractor=is_standin_extractor,
        chat_agent=chat_agent,
        log_path=tmp_path / "batches.jsonl",
        rate_limit_rpm=rate_limit_rpm,
        dist_dir=None,
    )
    return TestClient(app)


def test_get_config_exposes_unmodified_prompt_and_security_headers(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_GENAI_USE_VERTEXAI", raising=False)

    with _make_client(tmp_path) as client:
        resp = client.get("/api/config")

    assert resp.status_code == 200
    assert resp.headers["x-content-type-options"] == "nosniff"
    assert resp.headers["x-frame-options"] == "DENY"
    assert resp.headers["cache-control"] == "no-store"
    assert "script-src 'self'" in resp.headers["content-security-policy"]
    assert "frame-ancestors 'none'" in resp.headers["content-security-policy"]
    assert "style-src-attr 'unsafe-inline'" in resp.headers["content-security-policy"]
    assert "camera=()" in resp.headers["permissions-policy"]

    data = resp.json()
    assert data["has_llm_key"] is False
    assert data["is_standin"] is True
    assert data["is_standin_extractor"] is True
    assert data["threshold"] == 0.70
    assert data["gate_threshold"] == 0.50
    assert data["system_prompt"] == CHAT_SYSTEM_PROMPT
    assert len(data["samples"]) == len(SAMPLE_FIXTURES)


def test_prose_upgrades_all_three_structured_fixtures_and_abstains_on_advice(
    tmp_path: Path,
) -> None:
    expected_templates = {
        "order": "order_details",
        "host": "host_health",
        "resort": "resort_status",
    }
    with _make_client(tmp_path) as client:
        for fixture in SAMPLE_FIXTURES:
            resp = client.post(
                "/api/prose",
                json={
                    "text": fixture.prose,
                    "user_query": fixture.prompt,
                    "surface_id": f"prose_preview_{fixture.id}",
                },
            )
            assert resp.status_code == 200
            body = resp.json()
            if fixture.category == "structured":
                assert body["abstained"] is False
                assert body["abstain_category"] == "none"
                assert body["template_id"] == expected_templates[fixture.id]
                assert body["surface_id"] == f"prose_preview_{fixture.id}"
                assert len(body["messages"]) == 2
                components = body["messages"][0]["createSurface"]["components"]
                assert all(c.get("component") != "Button" for c in components)
            else:
                assert body["abstained"] is True
                assert body["abstain_category"] == "gate_below_threshold"
                assert body["messages"] == []
                assert body["surface_id"] is None

    lines = (tmp_path / "batches.jsonl").read_text(encoding="utf-8").splitlines()
    assert len(lines) == len(SAMPLE_FIXTURES)
    first_row = json.loads(lines[0])
    assert first_row["demo"] == "card-dealer"
    assert first_row["mode"] == "prose"


def test_prose_validation_errors_return_422(tmp_path: Path) -> None:
    with _make_client(tmp_path) as client:
        too_long = client.post("/api/prose", json={"text": "a" * (MAX_TEXT_CHARS + 1)})
        assert too_long.status_code == 422

        bad_surface = client.post(
            "/api/prose", json={"text": "ok", "surface_id": "../escape"}
        )
        assert bad_surface.status_code == 422


def test_prose_real_backend_errors_return_502_without_fallback_or_secret_leak(
    tmp_path: Path,
) -> None:
    with _make_client(
        tmp_path,
        decision_model=_FailingDecisionModel(),
        is_standin_model=False,
    ) as client:
        resp = client.post("/api/prose", json={"text": SAMPLE_FIXTURES[0].prose})
        assert resp.status_code == 502
        body = resp.json()
        assert body["code"] == "DECISION_MODEL_ERROR"
        assert "secret-token-should-not-leak" not in body["error"]

    with _make_client(
        tmp_path,
        decision_model=RuleStandIn(),
        is_standin_model=False,
        extractor=_FailingExtractor(),
        is_standin_extractor=False,
    ) as client:
        resp = client.post("/api/prose", json={"text": SAMPLE_FIXTURES[0].prose})
        assert resp.status_code == 502
        body = resp.json()
        assert body["code"] == "FIELD_EXTRACTION_ERROR"
        assert "secret detail" not in body["error"]


def test_chat_returns_503_when_llm_key_missing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_GENAI_USE_VERTEXAI", raising=False)

    with _make_client(tmp_path) as client:
        resp = client.post("/api/chat", json={"message": "Check order ORD-8492"})
        assert resp.status_code == 503
        assert resp.json()["code"] == "LLM_KEY_MISSING"


def test_chat_upgrades_agent_reply_and_increments_turn_surface_ids(
    tmp_path: Path,
) -> None:
    stub_agent = _StubChatAgent(reply_text=SAMPLE_FIXTURES[0].prose)
    mock_ext = DeterministicMockExtractor(
        {
            "/orderId": "ORD-8492",
            "/status": "Out for delivery",
            "/carrier": "Courier Express",
            "/estimatedDelivery": "Today by 5:00 PM",
            "/totalUsd": "$148.50",
        },
        model_id="gemini-3.5-flash-lite",
    )
    with _make_client(
        tmp_path,
        decision_model=RuleStandIn(),
        is_standin_model=True,
        extractor=mock_ext,
        is_standin_extractor=False,
        chat_agent=stub_agent,
    ) as client:
        r1 = client.post(
            "/api/chat",
            json={
                "message": "Where is ORD-8492?",
                "history": [{"role": "user", "text": "Hi"}],
            },
        )
        r2 = client.post("/api/chat", json={"message": "Check it again"})

        too_many_turns = client.post(
            "/api/chat",
            json={
                "message": "Hello",
                "history": [
                    {"role": "user", "text": "turn"}
                    for _ in range(MAX_HISTORY_TURNS + 1)
                ],
            },
        )

    assert r1.status_code == 200
    b1 = r1.json()
    assert b1["surface_id"] == "card_turn_1"
    assert b1["timings"]["chat_ms"] == 42.5
    assert b1["abstained"] is False
    assert len(b1["messages"]) == 2
    assert r2.status_code == 200
    assert r2.json()["surface_id"] == "card_turn_2"
    assert too_many_turns.status_code == 422


def test_chat_agent_error_returns_502(tmp_path: Path) -> None:
    failing_agent = _StubChatAgent(
        error=ChatAgentError("upstream failure", code="CHAT_TIMEOUT")
    )
    with _make_client(tmp_path, chat_agent=failing_agent) as client:
        resp = client.post("/api/chat", json={"message": "Check ORD-8492"})
        assert resp.status_code == 502
        assert resp.json()["code"] == "CHAT_TIMEOUT"


def test_cors_allowlist_and_rate_limiting(tmp_path: Path) -> None:
    with _make_client(tmp_path, rate_limit_rpm=2) as client:
        allowed = client.get("/api/config", headers={"Origin": "http://127.0.0.1:5173"})
        assert (
            allowed.headers.get("access-control-allow-origin")
            == "http://127.0.0.1:5173"
        )

        blocked = client.get("/api/config", headers={"Origin": "https://evil.example"})
        assert "access-control-allow-origin" not in blocked.headers

        bad_host = client.get("/api/config", headers={"Host": "evil.example"})
        assert bad_host.status_code == 400

        assert client.post("/api/prose", json={"text": "Hello"}).status_code == 200
        assert client.post("/api/prose", json={"text": "Hello"}).status_code == 200
        limited = client.post("/api/prose", json={"text": "Hello"})
        assert limited.status_code == 429
        assert limited.json()["code"] == "RATE_LIMIT_EXCEEDED"


def test_allowed_hosts_env_configures_trusted_hosts(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("CARD_DEALER_ALLOWED_HOSTS", "demo.example.com, 127.0.0.1")
    with _make_client(tmp_path) as client:
        allowed = client.get("/api/config", headers={"Host": "demo.example.com"})
        assert allowed.status_code == 200

        blocked = client.get("/api/config", headers={"Host": "localhost"})
        assert blocked.status_code == 400


def test_sliding_window_rate_limiter_prunes_expired_buckets(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    now = 100.0
    monkeypatch.setattr("server.app.time.monotonic", lambda: now)
    limiter = SlidingWindowRateLimiter(
        max_requests=2,
        window_seconds=10.0,
        cleanup_interval=2,
    )

    assert limiter.allow("stale-client") is True
    assert "stale-client" in limiter._buckets

    now = 115.0
    assert limiter.allow("active-client") is True
    assert "stale-client" not in limiter._buckets
    assert "active-client" in limiter._buckets
