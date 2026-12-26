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

"""Pruned-catalog ExpressFormat LLM fallback generator."""

from __future__ import annotations

import os
import time
from collections.abc import Sequence
from typing import Any

from a2ui.catalog_transformers import ComponentPruningTransformer
from a2ui.experimental.decision.rpc import SessionRateLimiter
from a2ui.inference_formats import ExpressFormat, to_message_dicts
from a2ui.parser import A2uiPart
from google import genai
from google.genai import types

from .contracts import FallbackRequest, FallbackResponse
from .surfaces import get_basic_v1_catalog

LAYOUT_FLOOR: tuple[str, ...] = ("Card", "Column", "Row", "Text")
DEFAULT_FALLBACK_MODEL = "gemini-4-hydrogen"


class FallbackUnavailableError(RuntimeError):
    """Raised when no GenAI API key or client is configured for fallback generation."""


class FallbackRateLimitedError(RuntimeError):
    """Raised when a session exceeds the per-session fallback generation quota."""


class FallbackGenerationError(RuntimeError):
    """Raised when the fallback LLM call fails or emits no valid A2UI messages."""


class ExpressFallbackGenerator:
    """Generates A2UI v1.0 surfaces from a pruned Basic catalog using ExpressFormat."""

    def __init__(
        self,
        rate_limiter: SessionRateLimiter | None = None,
        *,
        api_key: str | None = None,
        model_name: str | None = None,
        genai_client: Any = None,
    ) -> None:
        self._rate_limiter = (
            rate_limiter
            if rate_limiter is not None
            else SessionRateLimiter(max_calls=10, window_seconds=60.0)
        )
        self._api_key = (
            api_key
            if api_key is not None
            else (
                os.environ.get("GEMINI_API_KEY")
                or os.environ.get("GOOGLE_API_KEY")
                or None
            )
        )
        self._model_name = (
            model_name
            or os.environ.get("FALLBACK_MODEL_NAME")
            or DEFAULT_FALLBACK_MODEL
        )
        self._genai_client = genai_client
        self._basic_catalog = get_basic_v1_catalog()

    @property
    def is_available(self) -> bool:
        """Returns whether fallback generation has an API key or injected client."""
        return self._genai_client is not None or bool(self._api_key)

    @property
    def model_name(self) -> str:
        """Returns the configured fallback LLM model identifier."""
        return self._model_name

    def _resolve_allowed_components(self, requested: Sequence[str]) -> list[str]:
        catalog_components = self._basic_catalog.components
        selected = {name for name in requested if name in catalog_components}
        selected.update(name for name in LAYOUT_FLOOR if name in catalog_components)
        return [name for name in catalog_components if name in selected]

    def _get_client(self) -> Any:
        if self._genai_client is not None:
            return self._genai_client
        if not self._api_key:
            raise FallbackUnavailableError(
                "Fallback generation requires GEMINI_API_KEY or GOOGLE_API_KEY."
            )
        self._genai_client = genai.Client(api_key=self._api_key)
        return self._genai_client

    async def generate(
        self,
        req: FallbackRequest,
        *,
        session_id: str,
    ) -> FallbackResponse:
        """Generates validated A2UI v1.0 messages using the pruned Basic v1 catalog."""
        client = self._get_client()
        if not self._rate_limiter.try_acquire(session_id):
            raise FallbackRateLimitedError(
                "Fallback generation rate limit exceeded for this session."
            )

        allowed = self._resolve_allowed_components(req.kept_components)
        pruned_catalog = ComponentPruningTransformer(allowed).transform(
            self._basic_catalog
        )
        fmt = ExpressFormat([pruned_catalog], surface_id=req.surface_id)
        system_instruction = fmt.prompt_generator.generate()

        start = time.perf_counter()
        try:
            response = await client.aio.models.generate_content(
                model=self._model_name,
                contents=f"Render surface '{req.surface_id}' for: {req.text}",
                config=types.GenerateContentConfig(
                    system_instruction=system_instruction,
                    thinking_config=types.ThinkingConfig(thinking_level="low"),
                ),
            )
        except Exception as exc:
            raise FallbackGenerationError(
                f"Fallback LLM generation failed: {exc}"
            ) from exc
        llm_ms = round((time.perf_counter() - start) * 1000.0, 2)

        reply_text = getattr(response, "text", None) or ""
        try:
            parts = fmt.create_parser().parse_response(reply_text)
            parsed = [
                msg for part in parts if isinstance(part, A2uiPart) for msg in part.a2ui
            ]
        except Exception as exc:
            raise FallbackGenerationError(
                f"Fallback Express parse failed: {exc}"
            ) from exc

        if not parsed:
            raise FallbackGenerationError(
                "Fallback LLM response contained no valid A2UI messages."
            )

        messages = list(to_message_dicts(parsed))
        return FallbackResponse(
            messages=messages,
            llm_ms=llm_ms,
            model=self._model_name,
        )
