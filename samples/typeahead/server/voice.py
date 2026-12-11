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

"""WebSocket proxy streaming browser PCM audio to Gemini Live transcription."""

from __future__ import annotations

import asyncio
import json
import logging
import re
from collections.abc import Callable
from typing import Any

from fastapi import WebSocket, WebSocketDisconnect
from google import genai

logger = logging.getLogger(__name__)

DEFAULT_VOICE_MODEL = "gemini-3.8-live"
MAX_PCM_CHUNK_BYTES = 65536
IDLE_TIMEOUT_SECONDS = 60.0

_LOCAL_ORIGIN_RE = re.compile(r"^https?://(127\.0\.0\.1|localhost)(:\d+)?$")
_PCM_MIME_TYPE = "audio/pcm;rate=16000"
_CLOSE_NORMAL = 1000
_CLOSE_POLICY_VIOLATION = 1008
_CLOSE_MESSAGE_TOO_BIG = 1009
_CLOSE_INTERNAL_ERROR = 1011


def is_origin_allowed(
    origin: str | None,
    allowed_origins: set[str],
    *,
    allow_empty: bool = False,
) -> bool:
    """Returns True when the WebSocket Origin header is permitted.

    Empty origins are rejected unless explicitly allowed (either via
    ``allow_empty=True`` or by including ``""`` in ``allowed_origins``).
    """
    if not origin:
        return allow_empty or "" in allowed_origins
    normalized = origin.rstrip("/")
    if normalized in allowed_origins or origin in allowed_origins:
        return True
    return bool(_LOCAL_ORIGIN_RE.match(normalized))


def _build_live_config() -> dict[str, Any]:
    """Builds the Gemini Live session config for input audio transcription.

    gemini-3.8-live requires ``response_modalities=["AUDIO"]``; model audio
    output is discarded by ``_pump_live`` so only input transcription is
    forwarded to the browser.
    """
    return {
        "response_modalities": ["AUDIO"],
        "input_audio_transcription": {"language_codes": ["en-US"]},
    }


async def _safe_close(
    websocket: WebSocket,
    code: int = _CLOSE_NORMAL,
    reason: str = "",
) -> None:
    """Closes a WebSocket without raising if it is already closed."""
    try:
        await websocket.close(code=code, reason=reason)
    except Exception:  # noqa: BLE001
        pass


async def _safe_send_json(websocket: WebSocket, payload: dict[str, Any]) -> None:
    """Sends a JSON frame without raising if the peer already disconnected."""
    try:
        await websocket.send_json(payload)
    except Exception:  # noqa: BLE001
        pass


async def _handle_text_frame(raw_text: str, live: Any) -> bool:
    """Processes one JSON control frame. Returns False when the loop should stop."""
    try:
        payload = json.loads(raw_text)
    except json.JSONDecodeError:
        return True
    if not isinstance(payload, dict):
        return True
    kind = payload.get("type")
    if kind == "audio_end":
        await live.send_realtime_input(audio_stream_end=True)
    elif kind == "stop":
        return False
    return True


async def _handle_binary_frame(
    websocket: WebSocket,
    chunk: bytes,
    live: Any,
) -> bool:
    """Forwards a bounded PCM chunk. Returns False if the chunk was rejected."""
    if len(chunk) > MAX_PCM_CHUNK_BYTES:
        await websocket.send_json(
            {"type": "error", "message": "Audio chunk exceeds limit"}
        )
        await websocket.close(
            code=_CLOSE_MESSAGE_TOO_BIG,
            reason="Audio chunk exceeds limit",
        )
        return False
    if chunk:
        await live.send_realtime_input(
            audio={"data": chunk, "mime_type": _PCM_MIME_TYPE}
        )
    return True


async def _dispatch_client_message(
    websocket: WebSocket,
    message: dict[str, Any],
    live: Any,
) -> bool:
    """Dispatches one ASGI WebSocket message. Returns False when pump should stop."""
    if message.get("type") == "websocket.disconnect":
        return False
    chunk = message.get("bytes")
    if chunk is not None:
        return await _handle_binary_frame(websocket, chunk, live)
    raw_text = message.get("text")
    if raw_text is not None:
        return await _handle_text_frame(raw_text, live)
    return True


async def _pump_client(
    websocket: WebSocket,
    live: Any,
    *,
    idle_timeout_seconds: float,
) -> None:
    """Forwards browser PCM audio frames and control messages to Gemini Live."""
    while True:
        try:
            message = await asyncio.wait_for(
                websocket.receive(),
                timeout=idle_timeout_seconds,
            )
        except TimeoutError:
            await _safe_close(websocket, code=_CLOSE_NORMAL, reason="Idle timeout")
            return
        except WebSocketDisconnect:
            return
        if not await _dispatch_client_message(websocket, message, live):
            return


class _TranscriptAccumulator:
    """Accumulates incremental Gemini Live input transcription across turns."""

    def __init__(self) -> None:
        self._text = ""
        self._turn_ended = False
        self._emitted_final_for_turn = False

    def ingest(
        self, fragment: str | None, *, turn_complete: bool
    ) -> dict[str, Any] | None:
        """Incorporates one server_content frame and returns a client event if due."""
        changed = False
        if fragment:
            if (
                self._turn_ended
                and self._text
                and not self._text[-1].isspace()
                and not fragment[0].isspace()
            ):
                self._text += " "
            self._text += fragment
            self._turn_ended = False
            self._emitted_final_for_turn = False
            changed = True

        if turn_complete:
            self._turn_ended = True
            text = self._text.strip()
            if text and not self._emitted_final_for_turn:
                self._emitted_final_for_turn = True
                return {"type": "transcript", "text": text, "is_final": True}
            return None

        if changed:
            text = self._text.strip()
            if text:
                return {"type": "transcript", "text": text, "is_final": False}
        return None


async def _pump_live_turn(
    websocket: WebSocket,
    live: Any,
    accumulator: _TranscriptAccumulator,
) -> bool:
    """Reads one turn from Gemini Live, discarding model audio output."""
    yielded = False
    async for frame in live.receive():
        yielded = True
        content = getattr(frame, "server_content", None)
        if content is None:
            continue
        # Model audio parts on `content.model_turn` are intentionally discarded;
        # only `input_transcription.text` is forwarded to the browser.
        transcription = getattr(content, "input_transcription", None)
        fragment = getattr(transcription, "text", None)
        turn_complete = bool(getattr(content, "turn_complete", False))
        event = accumulator.ingest(fragment, turn_complete=turn_complete)
        if event is not None:
            await websocket.send_json(event)
    return yielded


async def _pump_live(websocket: WebSocket, live: Any) -> None:
    """Continuously forwards input transcriptions across turns until closed."""
    accumulator = _TranscriptAccumulator()
    while await _pump_live_turn(websocket, live, accumulator):
        pass


async def _run_bridge(
    websocket: WebSocket,
    live: Any,
    *,
    idle_timeout_seconds: float,
) -> None:
    """Runs client-to-live and live-to-client pumps until either ends."""
    client_task = asyncio.create_task(
        _pump_client(websocket, live, idle_timeout_seconds=idle_timeout_seconds)
    )
    live_task = asyncio.create_task(_pump_live(websocket, live))
    try:
        done, pending = await asyncio.wait(
            {client_task, live_task},
            return_when=asyncio.FIRST_COMPLETED,
        )
        for task in pending:
            task.cancel()
        if pending:
            await asyncio.gather(*pending, return_exceptions=True)
        for task in done:
            exc = task.exception()
            if exc is not None and not isinstance(exc, WebSocketDisconnect):
                raise exc
    finally:
        for task in (client_task, live_task):
            if not task.done():
                task.cancel()
        await asyncio.gather(client_task, live_task, return_exceptions=True)


async def handle_voice_websocket(
    websocket: WebSocket,
    *,
    api_key: str | None,
    voice_model: str = DEFAULT_VOICE_MODEL,
    allowed_origins: set[str] | None = None,
    live_client_factory: Callable[[str], Any] | None = None,
    allow_empty_origin: bool = False,
    idle_timeout_seconds: float = IDLE_TIMEOUT_SECONDS,
) -> None:
    """Handles a `/ws/voice` WebSocket session backed by Gemini Live."""
    origins = allowed_origins if allowed_origins is not None else set()
    origin = websocket.headers.get("origin")
    if not is_origin_allowed(origin, origins, allow_empty=allow_empty_origin):
        await _safe_close(
            websocket,
            code=_CLOSE_POLICY_VIOLATION,
            reason="Disallowed origin",
        )
        return

    await websocket.accept()
    if not (api_key and api_key.strip()) and live_client_factory is None:
        await _safe_close(
            websocket,
            code=_CLOSE_POLICY_VIOLATION,
            reason="GEMINI_API_KEY not configured",
        )
        return

    client = (
        live_client_factory(api_key or "")
        if live_client_factory is not None
        else genai.Client(api_key=api_key)
    )
    try:
        async with client.aio.live.connect(
            model=voice_model,
            config=_build_live_config(),
        ) as live:
            await _run_bridge(
                websocket,
                live,
                idle_timeout_seconds=idle_timeout_seconds,
            )
    except WebSocketDisconnect:
        return
    except Exception:  # noqa: BLE001
        logger.warning("Gemini Live voice session failed", exc_info=True)
        await _safe_send_json(
            websocket,
            {"type": "error", "message": "Voice transcription failed"},
        )
        await _safe_close(
            websocket,
            code=_CLOSE_INTERNAL_ERROR,
            reason="Voice transcription failed",
        )
    else:
        await _safe_close(websocket, code=_CLOSE_NORMAL)
