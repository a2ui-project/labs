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

"""Unit tests for the Gemini Live WebSocket voice proxy."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi import FastAPI, WebSocket
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from server.voice import (
    DEFAULT_VOICE_MODEL,
    MAX_PCM_CHUNK_BYTES,
    handle_voice_websocket,
    is_origin_allowed,
)

LOCAL_HEADERS = {"Origin": "http://localhost:5173"}


def _make_app(
    *,
    api_key: str | None = None,
    voice_model: str = DEFAULT_VOICE_MODEL,
    allowed_origins: set[str] | None = None,
    live_client_factory: Any = None,
) -> FastAPI:
    app = FastAPI()

    @app.websocket("/ws/voice")
    async def voice_endpoint(websocket: WebSocket) -> None:
        await handle_voice_websocket(
            websocket,
            api_key=api_key,
            voice_model=voice_model,
            allowed_origins=allowed_origins,
            live_client_factory=live_client_factory,
        )

    return app


class _FakeLiveSession:
    """In-memory stand-in for a `google-genai` AsyncSession."""

    def __init__(
        self,
        turns: list[list[Any]],
        *,
        wait_for_audio_end: bool = False,
        fail_on_receive: Exception | None = None,
    ) -> None:
        self._turns = list(turns)
        self._wait_for_audio_end = wait_for_audio_end
        self._fail_on_receive = fail_on_receive
        self._audio_end_event = asyncio.Event()
        self.realtime_inputs: list[dict[str, Any]] = []

    async def send_realtime_input(self, **kwargs: Any) -> None:
        self.realtime_inputs.append(kwargs)
        if kwargs.get("audio_stream_end"):
            self._audio_end_event.set()

    async def receive(self) -> AsyncIterator[Any]:
        if self._wait_for_audio_end:
            await self._audio_end_event.wait()
            self._wait_for_audio_end = False
        if self._fail_on_receive is not None:
            raise self._fail_on_receive
        if not self._turns:
            return
        frames = self._turns.pop(0)
        for frame in frames:
            yield frame


class _FakeLiveClient:
    """In-memory stand-in for `genai.Client` exposing `aio.live.connect`."""

    def __init__(self, session: _FakeLiveSession) -> None:
        self.session = session
        self.connect_calls: list[dict[str, Any]] = []
        self.aio = SimpleNamespace(live=SimpleNamespace(connect=self._connect))

    @asynccontextmanager
    async def _connect(
        self,
        *,
        model: str,
        config: dict[str, Any],
    ) -> AsyncIterator[_FakeLiveSession]:
        self.connect_calls.append({"model": model, "config": config})
        yield self.session


def _frame(
    *,
    input_text: str | None = None,
    turn_complete: bool = False,
    audio_bytes: bytes | None = None,
) -> Any:
    model_turn = None
    if audio_bytes is not None:
        part = SimpleNamespace(inline_data=SimpleNamespace(data=audio_bytes))
        model_turn = SimpleNamespace(parts=[part])
    input_transcription = (
        SimpleNamespace(text=input_text) if input_text is not None else None
    )
    server_content = SimpleNamespace(
        model_turn=model_turn,
        input_transcription=input_transcription,
        turn_complete=turn_complete,
    )
    return SimpleNamespace(server_content=server_content)


def test_is_origin_allowed_rules() -> None:
    assert is_origin_allowed("http://localhost:5173", set())
    assert is_origin_allowed("http://127.0.0.1:8010", set())
    assert is_origin_allowed("https://localhost", set())
    assert is_origin_allowed("https://demo.example.com", {"https://demo.example.com"})
    assert not is_origin_allowed("https://evil.example", set())
    assert not is_origin_allowed("http://localhost.evil.example", set())
    assert not is_origin_allowed(None, set())
    assert not is_origin_allowed("", set())
    assert is_origin_allowed(None, {""})
    assert is_origin_allowed("", set(), allow_empty=True)


def test_missing_api_key_closes_with_1008() -> None:
    app = _make_app(api_key=None)
    client = TestClient(app)

    with client.websocket_connect("/ws/voice", headers=LOCAL_HEADERS) as ws:
        with pytest.raises(WebSocketDisconnect) as exc_info:
            ws.receive_text()

    assert exc_info.value.code == 1008
    assert "GEMINI_API_KEY" in (exc_info.value.reason or "")


def test_disallowed_origin_closes_with_1008() -> None:
    app = _make_app(api_key="test-key")
    client = TestClient(app)

    with pytest.raises(WebSocketDisconnect) as exc_info:
        with client.websocket_connect(
            "/ws/voice",
            headers={"Origin": "https://evil.example"},
        ):
            pass

    assert exc_info.value.code == 1008


def test_oversized_binary_chunk_returns_error_and_closes_1009() -> None:
    session = _FakeLiveSession(turns=[], wait_for_audio_end=True)
    fake_client = _FakeLiveClient(session)
    app = _make_app(
        api_key="test-key",
        live_client_factory=lambda _key: fake_client,
    )
    client = TestClient(app)

    with client.websocket_connect("/ws/voice", headers=LOCAL_HEADERS) as ws:
        ws.send_bytes(b"\x00" * (MAX_PCM_CHUNK_BYTES + 1))
        payload = ws.receive_json()
        assert payload == {
            "type": "error",
            "message": "Audio chunk exceeds limit",
        }
        with pytest.raises(WebSocketDisconnect) as exc_info:
            ws.receive_text()

    assert exc_info.value.code == 1009
    assert session.realtime_inputs == []


def test_mocked_gemini_live_session_forwards_pcm_and_input_transcription() -> None:
    turns = [[
        _frame(audio_bytes=b"\x01\x02\x03\x04"),
        _frame(input_text="Schedule a meeting ", turn_complete=False),
        _frame(
            input_text="with Priya",
            audio_bytes=b"\x05\x06\x07\x08",
            turn_complete=True,
        ),
    ]]
    session = _FakeLiveSession(turns=turns, wait_for_audio_end=True)
    fake_client = _FakeLiveClient(session)
    app = _make_app(
        api_key="secret-api-key",
        live_client_factory=lambda _key: fake_client,
    )
    client = TestClient(app)
    pcm_chunk = b"\x00\x10\xff\x7f" * 16

    with client.websocket_connect("/ws/voice", headers=LOCAL_HEADERS) as ws:
        ws.send_bytes(pcm_chunk)
        ws.send_json({"type": "audio_end"})
        first = ws.receive_json()
        second = ws.receive_json()

    assert fake_client.connect_calls == [{
        "model": DEFAULT_VOICE_MODEL,
        "config": {
            "response_modalities": ["AUDIO"],
            "input_audio_transcription": {"language_codes": ["en-US"]},
        },
    }]
    assert first == {
        "type": "transcript",
        "text": "Schedule a meeting",
        "is_final": False,
    }
    assert second == {
        "type": "transcript",
        "text": "Schedule a meeting with Priya",
        "is_final": True,
    }
    assert session.realtime_inputs == [
        {"audio": {"data": pcm_chunk, "mime_type": "audio/pcm;rate=16000"}},
        {"audio_stream_end": True},
    ]


def test_upstream_error_returns_sanitized_error_message() -> None:
    session = _FakeLiveSession(
        turns=[],
        fail_on_receive=RuntimeError("upstream boom with AIzaSecretKey123"),
    )
    fake_client = _FakeLiveClient(session)
    app = _make_app(
        api_key="AIzaSecretKey123",
        live_client_factory=lambda _key: fake_client,
    )
    client = TestClient(app)

    with client.websocket_connect("/ws/voice", headers=LOCAL_HEADERS) as ws:
        payload = ws.receive_json()

    assert payload == {
        "type": "error",
        "message": "Voice transcription failed",
    }
    assert "AIzaSecretKey123" not in payload["message"]
