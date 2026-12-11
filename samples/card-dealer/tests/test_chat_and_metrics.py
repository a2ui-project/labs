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

"""Unit tests for PlainTextChatAgent, extractor config, metrics, and latency CLI."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from a2ui.experimental.decision.prose import (
    StructuredOutputExtractor,
    build_extraction_json_schema,
)
from google.genai import types

from scripts import report_latency
from server.chat_agent import (
    CHAT_SYSTEM_PROMPT,
    ChatAgentError,
    PlainTextChatAgent,
)
from server.extractors import (
    RegexFieldExtractor,
    build_field_extractor,
    resolve_thinking_level,
)
from server.metrics import BatchMetricsLogger
from server.schemas import MAX_HISTORY_TURNS, ChatTurn, DecisionCallItem
from server.templates import PROSE_TEMPLATES


class _FakeAsyncModels:

    def __init__(
        self,
        response_text: str = "Order ORD-8492 is Out for delivery.",
        *,
        delay_seconds: float = 0.0,
        error: Exception | None = None,
    ) -> None:
        self._response_text = response_text
        self._delay_seconds = delay_seconds
        self._error = error
        self.calls: list[dict[str, Any]] = []

    async def generate_content(
        self,
        *,
        model: str,
        contents: Any,
        config: Any,
    ) -> Any:
        self.calls.append({"model": model, "contents": contents, "config": config})
        if self._delay_seconds > 0:
            await asyncio.sleep(self._delay_seconds)
        if self._error is not None:
            raise self._error
        return SimpleNamespace(text=self._response_text)


def _make_fake_client(**kwargs: Any) -> tuple[Any, _FakeAsyncModels]:
    models = _FakeAsyncModels(**kwargs)
    client = SimpleNamespace(aio=SimpleNamespace(models=models))
    return client, models


def test_chat_system_prompt_has_zero_ui_terms_and_embeds_facts() -> None:
    lowered = CHAT_SYSTEM_PROMPT.lower()
    forbidden = (
        "a2ui",
        "json",
        "card",
        "schema",
        "widget",
        "component",
        "surface",
        "template",
    )
    for term in forbidden:
        assert term not in lowered, f"Forbidden UI term {term!r} found in prompt"

    for fact in ("ORD-8492", "prod-web-04", "Snowbird"):
        assert fact in CHAT_SYSTEM_PROMPT


def test_resolve_thinking_level_upgrades_minimal_on_non_lite_models() -> None:
    assert resolve_thinking_level("gemini-3.5-flash-lite", "minimal") == "minimal"
    assert resolve_thinking_level("gemini-3.5-flash", "minimal") == "low"
    assert resolve_thinking_level("gemini-4-hydrogen", "minimal") == "low"
    assert resolve_thinking_level("gemini-4-hydrogen", "low") == "low"
    assert resolve_thinking_level("gemini-4-hydrogen", "medium") == "medium"

    with pytest.raises(ValueError, match="Unsupported thinking level"):
        resolve_thinking_level("gemini-3.5-flash-lite", "ultra")


def test_generate_content_config_accepts_all_template_json_schemas() -> None:
    for template in PROSE_TEMPLATES:
        schema = build_extraction_json_schema(template.fields)
        config = types.GenerateContentConfig(
            response_mime_type="application/json",
            response_json_schema=schema,
            temperature=0.0,
            thinking_config=types.ThinkingConfig(
                thinking_level=types.ThinkingLevel.MINIMAL
            ),
        )
        assert config.response_mime_type == "application/json"
        assert config.response_json_schema == schema
        assert config.response_schema is None


async def test_build_field_extractor_wiring_for_standin_and_live(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    standin_ext, is_standin = build_field_extractor("standin", None)
    assert isinstance(standin_ext, RegexFieldExtractor)
    assert is_standin is True

    mock_ext, is_mock = build_field_extractor("mock", object())
    assert isinstance(mock_ext, RegexFieldExtractor)
    assert is_mock is True

    # Live lite model -> ThinkingLevel.MINIMAL + response_json_schema
    monkeypatch.setenv("PROSE_EXTRACTOR_MODEL", "gemini-3.5-flash-lite")
    payload = json.dumps({
        "fields": {
            "orderId": {
                "found": True,
                "value": "ORD-8492",
                "source_span": "ORD-8492",
                "confidence": 0.99,
                "p_null": 0.01,
            },
            "status": {
                "found": True,
                "value": "Out for delivery",
                "source_span": "Out for delivery",
                "confidence": 0.97,
                "p_null": 0.02,
            },
            "carrier": {
                "found": False,
                "value": None,
                "source_span": None,
                "confidence": 0.0,
                "p_null": 1.0,
            },
            "estimatedDelivery": {
                "found": False,
                "value": None,
                "source_span": None,
                "confidence": 0.0,
                "p_null": 1.0,
            },
            "totalUsd": {
                "found": False,
                "value": None,
                "source_span": None,
                "confidence": 0.0,
                "p_null": 1.0,
            },
        }
    })
    client, models = _make_fake_client(response_text=payload)
    live_ext, is_live_standin = build_field_extractor("gemini", client)
    assert isinstance(live_ext, StructuredOutputExtractor)
    assert is_live_standin is False
    assert live_ext.model_id == "gemini-3.5-flash-lite"

    order_template = PROSE_TEMPLATES[0]
    res = await live_ext.extract(
        "Order ORD-8492 is Out for delivery.", order_template.fields
    )
    assert res.fields["/orderId"].value == "ORD-8492"
    assert len(models.calls) == 1
    cfg = models.calls[0]["config"]
    assert cfg.response_mime_type == "application/json"
    assert cfg.response_json_schema is not None
    assert cfg.response_schema is None
    assert cfg.temperature == 0.0
    assert cfg.thinking_config.thinking_level == types.ThinkingLevel.MINIMAL

    # Non-lite override raises minimal -> LOW
    monkeypatch.setenv("PROSE_EXTRACTOR_MODEL", "gemini-3.5-flash")
    client2, models2 = _make_fake_client(response_text=payload)
    non_lite_ext, _ = build_field_extractor("gemini", client2)
    await non_lite_ext.extract(
        "Order ORD-8492 is Out for delivery.", order_template.fields
    )
    assert (
        models2.calls[0]["config"].thinking_config.thinking_level
        == types.ThinkingLevel.LOW
    )


async def test_plain_text_chat_agent_maps_history_and_thinking_low() -> None:
    client, models = _make_fake_client(
        response_text="Order ORD-8492 is Out for delivery via Courier Express."
    )
    agent = PlainTextChatAgent(client, model_name="gemini-4-hydrogen")
    long_history = [
        ChatTurn(role="user" if i % 2 == 0 else "model", text=f"turn {i}")
        for i in range(MAX_HISTORY_TURNS + 4)
    ]

    text, latency_ms = await agent.reply("Where is ORD-8492?", history=long_history)

    assert "ORD-8492" in text
    assert latency_ms >= 0.0
    assert len(models.calls) == 1
    call = models.calls[0]
    assert call["model"] == "gemini-4-hydrogen"
    # Bounded to MAX_HISTORY_TURNS + 1 new user message
    assert len(call["contents"]) == MAX_HISTORY_TURNS + 1
    assert call["contents"][0].parts[0].text == "turn 4"
    assert call["contents"][-1].role == "user"
    assert call["contents"][-1].parts[0].text == "Where is ORD-8492?"
    assert call["config"].system_instruction == CHAT_SYSTEM_PROMPT
    assert call["config"].thinking_config.thinking_level == types.ThinkingLevel.LOW


async def test_plain_text_chat_agent_timeout_and_empty_reply_raise() -> None:
    slow_client, _ = _make_fake_client(delay_seconds=0.2)
    agent = PlainTextChatAgent(slow_client, timeout_seconds=0.02)
    with pytest.raises(ChatAgentError, match="timed out") as exc_info:
        await agent.reply("Hello")
    assert exc_info.value.code == "CHAT_TIMEOUT"

    empty_client, _ = _make_fake_client(response_text="   ")
    empty_agent = PlainTextChatAgent(empty_client)
    with pytest.raises(ChatAgentError, match="empty reply") as empty_exc:
        await empty_agent.reply("Hello")
    assert empty_exc.value.code == "CHAT_EMPTY_REPLY"


def test_metrics_logger_and_report_latency_cli(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    log_path = tmp_path / "batches.jsonl"
    logger = BatchMetricsLogger(log_path)

    sample_calls = [
        DecisionCallItem(
            question_id="gate:has_structured_content",
            label="Has structured content",
            answer="yes",
            prob=0.93,
            confident=True,
        ),
        DecisionCallItem(
            question_id="select:template",
            label="Select card template",
            answer="order_details",
            prob=0.91,
            confident=True,
        ),
    ]

    # 1. Stand-in row (excluded by default)
    logger.log_batch(
        mode="prose",
        backend="standin",
        model_id="standin (keyword rules, not a model)",
        extractor_model="regex (offline stand-in)",
        is_standin=True,
        text_len=80,
        calls=sample_calls,
        decision_latency_ms=1.0,
        extraction_latency_ms=0.5,
        chat_latency_ms=None,
        template_id="order_details",
        abstained=False,
        abstain_reason="",
        abstain_category="none",
    )

    # 2. Hybrid row with regex extractor (also excluded by default)
    logger.log_batch(
        mode="prose",
        backend="gemini",
        model_id="gemini-decision",
        extractor_model="regex (offline stand-in)",
        is_standin=False,
        text_len=80,
        calls=sample_calls,
        decision_latency_ms=2.0,
        extraction_latency_ms=0.4,
        chat_latency_ms=None,
        template_id="order_details",
        abstained=False,
        abstain_reason="",
        abstain_category="none",
    )

    # 3. Four live gemini rows (3 upgraded, 1 abstained)
    for dec_ms, ext_ms, chat_ms, abstained, cat in (
        (100.0, 40.0, 200.0, False, "none"),
        (200.0, 60.0, 300.0, False, "none"),
        (300.0, 80.0, 400.0, False, "none"),
        (400.0, 0.0, None, True, "gate_below_threshold"),
    ):
        logger.log_batch(
            mode="chat" if chat_ms is not None else "prose",
            backend="gemini",
            model_id="gemini-decision",
            extractor_model="gemini-3.5-flash-lite",
            is_standin=False,
            text_len=100,
            calls=sample_calls,
            decision_latency_ms=dec_ms,
            extraction_latency_ms=ext_ms,
            chat_latency_ms=chat_ms,
            template_id=None if abstained else "order_details",
            abstained=abstained,
            abstain_reason="structured-content gate 0.1" if abstained else "",
            abstain_category=cat,
        )

    # Verify default CLI excludes standin and regex rows
    exit_code = report_latency.main(["--log", str(log_path), "--json"])
    assert exit_code == 0
    payload = json.loads(capsys.readouterr().out)
    assert payload["total_batches"] == 4
    assert list(payload["backends"].keys()) == ["gemini"]
    gem = payload["backends"]["gemini"]
    assert gem["batch_count"] == 4
    assert gem["upgraded_count"] == 3
    assert gem["abstained_count"] == 1
    assert gem["upgrade_share"] == 0.75
    assert gem["decision_latency_ms"]["p50"] == 250.0
    assert gem["decision_latency_ms"]["p95"] == 385.0
    assert gem["extraction_latency_ms"]["p50"] == 60.0
    assert gem["chat_latency_ms"]["p50"] == 300.0
    assert gem["abstain_breakdown"] == {"gate_below_threshold": 1}

    # Verify --include-standin restores standin and regex rows
    exit_code = report_latency.main(
        ["--log", str(log_path), "--include-standin", "--json"]
    )
    assert exit_code == 0
    all_payload = json.loads(capsys.readouterr().out)
    assert all_payload["total_batches"] == 6
    assert "standin" in all_payload["backends"]
    assert all_payload["backends"]["gemini"]["batch_count"] == 5

    # Verify human-readable table mode succeeds
    exit_code = report_latency.main(["--log", str(log_path)])
    assert exit_code == 0
    table_out = capsys.readouterr().out
    assert "gemini" in table_out
    assert "gate_below_threshold=1" in table_out

    # Verify percentile edge cases
    assert report_latency.percentile([], 50.0) is None
    assert report_latency.percentile([42.5], 95.0) == 42.5
