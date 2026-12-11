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

"""End-to-end FastAPI integration tests for the Typeahead demo server."""

from __future__ import annotations

from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, patch

from a2ui.experimental.decision import (
    DecisionBatch,
    DecisionModelError,
)
from a2ui.experimental.decision.rpc import SessionRateLimiter
from fastapi.testclient import TestClient

from server.app import CONTENT_SECURITY_POLICY, SESSION_COOKIE_NAME, create_app
from server.contracts import RPC_CATALOG_ID, SURFACE_ID, ExtractorMeta
from server.extractors import (
    CandidateExtractor,
    ExtractionResult,
    ExtractorError,
    RegexExtractor,
)
from server.metrics import BatchLogger
from server.rpc_validation import ValidationService
from server.standin import RuleStandIn
from server.surfaces import AGENDA_PREDICATE


def _rpc_envelope(
    call_id: str, value: str, *, surface_id: str = SURFACE_ID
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


def _build_client(
    tmp_path: Path,
    *,
    model: Any = None,
    extractor: CandidateExtractor | None = None,
    gemini_api_key: str = "",
    validation_service: ValidationService | None = None,
) -> TestClient:
    app = create_app(
        model=model if model is not None else RuleStandIn(),
        extractor=extractor if extractor is not None else RegexExtractor(),
        batch_logger=BatchLogger(tmp_path / "batches.jsonl"),
        gemini_api_key=gemini_api_key,
        validation_service=validation_service,
        dist_dir=tmp_path / "nonexistent_dist",
    )
    return TestClient(app)


def test_health_and_security_headers(tmp_path: Path) -> None:
    with _build_client(tmp_path) as client:
        resp = client.get("/api/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["model"]["backend"] == "standin"
    assert body["model"]["isStandin"] is True
    assert body["threshold"] == 0.7
    assert body["geminiLiveAvailable"] is False
    assert body["fallbackAvailable"] is False
    assert body["extractor"] == {
        "backend": "regex",
        "modelId": "regex-rules",
        "usesLlm": False,
    }

    assert resp.headers["x-content-type-options"] == "nosniff"
    assert resp.headers["x-frame-options"] == "DENY"
    assert resp.headers["referrer-policy"] == "no-referrer"
    assert resp.headers["cache-control"] == "no-store"
    assert resp.headers["content-security-policy"] == CONTENT_SECURITY_POLICY
    assert "httponly" in resp.headers["set-cookie"].lower()
    assert SESSION_COOKIE_NAME in resp.headers["set-cookie"]


def test_full_example_sentence_progression_and_lock_skip(tmp_path: Path) -> None:
    with _build_client(tmp_path) as client:
        r0 = client.post("/api/typeahead", json={"text": "Sched"}).json()
        assert r0["mode"] == "text_only"
        assert r0["lock"]["lockedTemplate"] is None
        assert r0["trace"]["rows"][0]["technique"] == "Gate"

        r1 = client.post("/api/typeahead", json={"text": "Schedule a meeting"}).json()
        assert r1["mode"] == "card"
        assert r1["lock"]["lockedTemplate"] == "meeting"
        assert r1["lock"]["surfaceMounted"] is True
        assert r1["lock"]["routerSkipped"] is False
        assert any("createSurface" in msg for msg in r1["messages"])

        r2 = client.post(
            "/api/typeahead",
            json={
                "text": (
                    "Schedule a meeting with Priya Tuesday at 3pm for 30 min on video"
                ),
                "lockedTemplate": r1["lock"]["lockedTemplate"],
                "lockedPrefix": r1["lock"]["lockedPrefix"],
                "surfaceMounted": r1["lock"]["surfaceMounted"],
                "videoVisible": r1["lock"]["videoVisible"],
            },
        ).json()
        assert r2["mode"] == "card"
        assert r2["lock"]["routerSkipped"] is True
        assert r2["lock"]["videoVisible"] is True
        assert all("createSurface" not in msg for msg in r2["messages"])
        assert any("updateComponents" in msg for msg in r2["messages"])
        data_updates = {
            msg["updateDataModel"]["path"]: msg["updateDataModel"]["value"]
            for msg in r2["messages"]
            if "updateDataModel" in msg
        }
        assert data_updates["/who"] == "Priya"
        assert data_updates["/day"] == "Tue"
        assert data_updates["/daySelected"] == ["Tue"]
        assert data_updates["/time"] == "3:00 PM"
        assert data_updates["/length"] == "30 minutes"
        assert "/agenda" not in data_updates


def test_plain_question_and_unmatched_fallback_routes(tmp_path: Path) -> None:
    with _build_client(tmp_path) as client:
        plain = client.post(
            "/api/typeahead",
            json={"text": "What is the baggage fee?"},
        ).json()
        assert plain["mode"] == "text_only"
        assert plain["messages"] == []

        fallback = client.post(
            "/api/typeahead",
            json={"text": "Split the dinner bill with Sam"},
        ).json()
        assert fallback["mode"] == "fallback"
        assert len(fallback["trace"]["keptComponents"]) > 0
        pruning_rows = [
            row for row in fallback["trace"]["rows"] if row["technique"] == "Pruning"
        ]
        assert len(pruning_rows) == 1
        assert pruning_rows[0]["kept"] == fallback["trace"]["keptComponents"]


def test_cookie_only_session_binding_and_rubric_privacy(tmp_path: Path) -> None:
    limiter = SessionRateLimiter(max_calls=2, window_seconds=60.0)
    logger = BatchLogger(tmp_path / "batches.jsonl")
    validation = ValidationService(RuleStandIn(), logger, rate_limiter=limiter)

    with _build_client(tmp_path, validation_service=validation) as client:
        r1 = client.post(
            "/api/a2ui/function",
            json=_rpc_envelope("c1", "Team offsite ideas", surface_id="surface_a"),
        )
        assert r1.status_code == 200
        body1 = r1.json()
        assert body1["trace"]["ok"] is False
        assert body1["messages"][0]["agentFunctionResponse"]["value"] is False
        assert AGENDA_PREDICATE.question_prompt not in r1.text

        # Changing surfaceId in body must NOT bypass per-cookie rate limiting.
        r2 = client.post(
            "/api/a2ui/function",
            json=_rpc_envelope("c2", "Launch checklist review", surface_id="surface_b"),
        )
        assert r2.status_code == 200
        assert r2.json()["trace"]["ok"] is True

        r3 = client.post(
            "/api/a2ui/function",
            json=_rpc_envelope("c3", "Launch checklist review", surface_id="surface_c"),
        )
        assert r3.status_code == 200
        assert r3.json()["trace"]["errorCode"] == "RATE_LIMITED"
        assert (
            r3.json()["messages"][0]["agentFunctionResponse"]["error"]["code"]
            == "RATE_LIMITED"
        )


def test_decision_model_error_returns_502_without_standin_fallback(
    tmp_path: Path,
) -> None:
    class FailingModel:
        backend_kind = "gemini"
        model_id = "gemini-decision-1"

        async def __call__(self, batch: DecisionBatch) -> tuple[Any, ...]:
            del batch
            raise DecisionModelError(
                "upstream 503",
                code="unavailable",
            )

    with _build_client(tmp_path, model=FailingModel()) as client:
        resp = client.post("/api/typeahead", json={"text": "Schedule a meeting"})
    assert resp.status_code == 502
    assert resp.json()["code"] == "unavailable"
    assert "standin" not in resp.text.lower()


def test_fallback_returns_503_without_gemini_key(tmp_path: Path) -> None:
    with _build_client(tmp_path, gemini_api_key="") as client:
        resp = client.post(
            "/api/fallback",
            json={
                "text": "Split the dinner bill with Sam",
                "keptComponents": ["Card", "Column", "Row", "Text"],
                "surfaceId": SURFACE_ID,
            },
        )
    assert resp.status_code == 503
    assert resp.json()["code"] == "FALLBACK_UNAVAILABLE"


def test_disallowed_origin_rejected_with_403(tmp_path: Path) -> None:
    with _build_client(tmp_path) as client:
        resp = client.post(
            "/api/typeahead",
            json={"text": "Schedule a meeting"},
            headers={"Origin": "https://evil.example"},
        )
    assert resp.status_code == 403
    assert resp.json()["code"] == "FORBIDDEN_ORIGIN"


def test_typeahead_trace_exposes_extractor_metadata_and_timing(tmp_path: Path) -> None:
    class StubGlinerExtractor:
        meta = ExtractorMeta(
            backend="gliner2",
            model_id="fastino/gliner2-base-v1",
            uses_llm=False,
        )

        async def extract(
            self,
            text: str,
            *,
            session_id: str = "default",
            max_per_group: int = 4,
        ) -> ExtractionResult:
            del text, session_id, max_per_group
            return ExtractionResult(
                candidates={"person_0": "Joe", "topic_0": "buying a house"},
                meta=self.meta,
                latency_ms=37.4,
                cached=True,
            )

        async def warmup(self) -> None:
            return None

        async def aclose(self) -> None:
            return None

    with _build_client(tmp_path, extractor=StubGlinerExtractor()) as client:
        health = client.get("/api/health").json()
        assert health["extractor"] == {
            "backend": "gliner2",
            "modelId": "fastino/gliner2-base-v1",
            "usesLlm": False,
        }
        res = client.post(
            "/api/typeahead",
            json={
                "text": "Schedule a meeting with joe about buying a house",
                "lockedTemplate": "meeting",
                "lockedPrefix": "Schedule a meeting",
                "surfaceMounted": True,
            },
        )
    assert res.status_code == 200
    trace = res.json()["trace"]
    assert trace["extractor"] == health["extractor"]
    assert trace["extractorMs"] == 37.4
    assert trace["extractorCached"] is True


def test_extractor_errors_map_to_fixed_messages_and_status_codes(
    tmp_path: Path,
) -> None:
    class FailingExtractor:
        meta = ExtractorMeta(
            backend="flash-lite",
            model_id="gemini-3.5-flash-lite",
            uses_llm=True,
        )

        def __init__(self, exc: ExtractorError) -> None:
            self._exc = exc

        async def extract(
            self,
            text: str,
            *,
            session_id: str = "default",
            max_per_group: int = 4,
        ) -> ExtractionResult:
            del text, session_id, max_per_group
            raise self._exc

        async def warmup(self) -> None:
            return None

        async def aclose(self) -> None:
            return None

    secret = "internal-secret-stacktrace-detail"
    cases = [
        (ExtractorError("EXTRACTOR_RATE_LIMITED", secret), 429),
        (ExtractorError("EXTRACTOR_TIMEOUT", secret), 502),
    ]
    for exc, expected_status in cases:
        with _build_client(tmp_path, extractor=FailingExtractor(exc)) as client:
            resp = client.post(
                "/api/typeahead",
                json={
                    "text": "Schedule a meeting with Joe",
                    "lockedTemplate": "meeting",
                    "lockedPrefix": "Schedule a meeting",
                    "surfaceMounted": True,
                },
            )
        assert resp.status_code == expected_status
        body = resp.json()
        assert body["code"] == exc.code
        assert secret not in body["error"]


def test_lifespan_closes_owned_extractor_on_shutdown(tmp_path: Path) -> None:
    closed = False

    class OwnedExtractor:
        meta = ExtractorMeta(
            backend="regex",
            model_id="owned-stub",
            uses_llm=False,
        )

        async def extract(
            self,
            text: str,
            *,
            session_id: str = "default",
            max_per_group: int = 4,
        ) -> ExtractionResult:
            del text, session_id, max_per_group
            return ExtractionResult(candidates={}, meta=self.meta, latency_ms=0.0)

        async def warmup(self) -> None:
            return None

        async def aclose(self) -> None:
            nonlocal closed
            closed = True

    owned = OwnedExtractor()
    with patch(
        "server.app.resolve_and_warmup_extractor",
        new=AsyncMock(return_value=owned),
    ):
        app = create_app(
            model=RuleStandIn(),
            batch_logger=BatchLogger(tmp_path / "batches.jsonl"),
            gemini_api_key="",
            dist_dir=tmp_path / "nonexistent_dist",
        )
        with TestClient(app) as client:
            assert (
                client.get("/api/health").json()["extractor"]["modelId"] == "owned-stub"
            )
    assert closed is True
