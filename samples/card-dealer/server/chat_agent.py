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

"""Unmodified plain-text chat agent for Card Dealer Live Chat mode."""

from __future__ import annotations

import asyncio
import os
import time
from collections.abc import Sequence
from typing import Any

from google.genai import types

from .extractors import resolve_thinking_level
from .schemas import MAX_HISTORY_TURNS, UPGRADE_TIMEOUT_SECONDS, ChatTurn

DEFAULT_CHAT_MODEL = "gemini-4-hydrogen"
DEFAULT_CHAT_THINKING_LEVEL = "low"

CHAT_SYSTEM_PROMPT = (
    "You are a helpful support and operations assistant. Reply in concise, "
    "natural plain English using the reference facts below when asked about "
    "these specific items, and give helpful general advice for other questions.\n\n"
    "Reference facts:\n"
    "- Order ORD-8492: total $148.50, status Out for delivery, carrier "
    "Courier Express, estimated delivery Today by 5:00 PM.\n"
    "- Host prod-web-04: status degraded, CPU 87% (+12%), uptime 412 hours.\n"
    "- Resort Snowbird: status Open, summit elevation 11,000 ft, snow depth "
    "114 in, open runs 85 / 140.\n\n"
    "State exact numbers, statuses, and names directly in your reply. "
    "Do not invent facts about orders, hosts, or resorts that are not listed above."
)


class ChatAgentError(RuntimeError):
    """Raised when the upstream plain-text chat model fails or times out."""

    def __init__(self, message: str, *, code: str = "CHAT_AGENT_ERROR") -> None:
        super().__init__(message)
        self.code = code


def get_chat_model_name() -> str:
    """Returns the configured chat model name from `CHAT_MODEL_NAME`."""
    raw = os.environ.get("CHAT_MODEL_NAME") or DEFAULT_CHAT_MODEL
    return raw.strip() or DEFAULT_CHAT_MODEL


def _build_contents(history: Sequence[ChatTurn], message: str) -> list[types.Content]:
    """Converts bounded prior chat turns plus the new user prompt to Gemini contents."""
    bounded = history[-MAX_HISTORY_TURNS:] if history else ()
    contents = [
        types.Content(
            role=turn.role,
            parts=[types.Part.from_text(text=turn.text)],
        )
        for turn in bounded
    ]
    contents.append(
        types.Content(
            role="user",
            parts=[types.Part.from_text(text=message)],
        )
    )
    return contents


class PlainTextChatAgent:
    """Thin plain-text Gemini chat agent unaware of A2UI or card rendering."""

    def __init__(
        self,
        client: Any,
        *,
        model_name: str | None = None,
        system_prompt: str = CHAT_SYSTEM_PROMPT,
        timeout_seconds: float = UPGRADE_TIMEOUT_SECONDS,
        thinking_level: str = DEFAULT_CHAT_THINKING_LEVEL,
    ) -> None:
        self._client = client
        self._model_name = (model_name or get_chat_model_name()).strip()
        self._system_prompt = system_prompt
        self._timeout_seconds = timeout_seconds
        resolved = resolve_thinking_level(self._model_name, thinking_level)
        self._thinking_level = types.ThinkingLevel[resolved.upper()]

    @property
    def model_id(self) -> str:
        return self._model_name

    @property
    def system_prompt(self) -> str:
        return self._system_prompt

    async def reply(
        self,
        message: str,
        history: Sequence[ChatTurn] = (),
    ) -> tuple[str, float]:
        """Generates a plain-text reply and returns `(text, latency_ms)`."""
        contents = _build_contents(history, message)
        config = types.GenerateContentConfig(
            system_instruction=self._system_prompt,
            thinking_config=types.ThinkingConfig(thinking_level=self._thinking_level),
        )
        start = time.perf_counter()
        try:
            coro = self._client.aio.models.generate_content(
                model=self._model_name,
                contents=contents,
                config=config,
            )
            response = await asyncio.wait_for(coro, timeout=self._timeout_seconds)
        except asyncio.CancelledError:
            raise
        except TimeoutError as exc:
            raise ChatAgentError(
                f"Chat model '{self._model_name}' timed out after"
                f" {self._timeout_seconds}s.",
                code="CHAT_TIMEOUT",
            ) from exc
        except Exception as exc:
            raise ChatAgentError(
                f"Chat model '{self._model_name}' failed: {exc}",
                code="CHAT_UPSTREAM_ERROR",
            ) from exc

        elapsed_ms = round((time.perf_counter() - start) * 1000.0, 3)
        text = (getattr(response, "text", None) or "").strip()
        if not text:
            raise ChatAgentError(
                f"Chat model '{self._model_name}' returned an empty reply.",
                code="CHAT_EMPTY_REPLY",
            )
        return text, elapsed_ms
