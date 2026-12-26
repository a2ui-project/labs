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

"""Field extractors and recording proxy for Card Dealer."""

from __future__ import annotations

import asyncio
import json
import os
import re
import time
from collections.abc import Callable, Sequence
from typing import Any

from a2ui.experimental.decision.prose import (
    ExtractedField,
    ExtractionResult,
    FieldExtractionError,
    FieldExtractor,
    FieldType,
    StructuredOutputExtractor,
    TypedFieldSpec,
)
from google.genai import types

DEFAULT_EXTRACTOR_MODEL = "gemini-3.5-flash-lite"
DEFAULT_EXTRACTOR_THINKING_LEVEL = "minimal"
_VALID_THINKING_LEVELS = frozenset({"minimal", "low", "medium", "high"})
_STANDIN_KINDS = frozenset({"standin", "mock"})

_ORDER_ID_RE = re.compile(r"\b(ORD-\d{3,})\b")
_TOTAL_USD_RE = re.compile(r"(\$[0-9,]+(?:\.\d{2})?)")
_CARRIER_RE = re.compile(
    r"\b(?:via|carrier[:\s]+)\s*([A-Z][A-Za-z0-9&.\- ]{1,40}?)"
    r"(?=\s+(?:and|should|will|estimated|arriving|expected|on|at)\b|[.,;!?\n)]|$)"
)
_ESTIMATED_DELIVERY_RE = re.compile(
    r"\b(?:should arrive|arriving|arrives|estimated delivery(?:\s+is)?|"
    r"expected(?:\s+delivery)?(?:\s+is)?|delivery(?:\s+estimate)?[:\s]+)\s+"
    r"([^.,;!?\n]{2,50})",
    re.IGNORECASE,
)
_HOST_RE = re.compile(
    r"\b((?:prod|staging|dev|web|db|app|api|host)-[a-z0-9]+(?:-[a-z0-9]+)*)\b",
    re.IGNORECASE,
)
_CPU_RE = re.compile(
    r"(?:\b(\d+(?:\.\d+)?%)(?=\s*cpu\b)|\bcpu(?:\s+(?:utilization|usage|load))?[:\s]+(\d+(?:\.\d+)?%))",
    re.IGNORECASE,
)
_CPU_DELTA_RE = re.compile(r"([+-]\d+(?:\.\d+)?%)")
_UPTIME_HOURS_RE = re.compile(
    r"(?:\b(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:hours?|hrs?)\b(?:\s+of\s+uptime)?|"
    r"\buptime[:\s]+(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:hours?|hrs?)\b)",
    re.IGNORECASE,
)
_RESORT_NAME_RE = re.compile(
    r"\b(Snowbird|Alta|Vail|Whistler|Park City|Mammoth|Breckenridge|Aspen|Jackson"
    r" Hole)\b",
    re.IGNORECASE,
)
_RESORT_PREFIX_NAME_RE = re.compile(
    r"^([A-Z][A-Za-z0-9'\-"
    r" ]{1,30}?)\s+(?:is\s+(?:currently\s+)?(?:open|closed|partially open|on"
    r" hold)|has\s+a\s+summit)",
    re.IGNORECASE,
)
_ELEVATION_RE = re.compile(
    r"\b(\d{1,2},\d{3}\s*ft|\d{4,5}\s*(?:ft|feet|m))\b",
    re.IGNORECASE,
)
_SNOW_DEPTH_RE = re.compile(
    r"(?:\b(\d+(?:\.\d+)?\s*(?:in|inches|cm|ft))\s+(?:of\s+)?snow(?:\s+depth)?\b|"
    r"\bsnow\s+depth(?:\s+of)?[:\s]+(\d+(?:\.\d+)?\s*(?:in|inches|cm|ft))\b)",
    re.IGNORECASE,
)
_OPEN_RUNS_RE = re.compile(
    r"(?:\b(\d+\s*/\s*\d+)\s+(?:runs?|trails?)\s+open\b|"
    r"\bopen\s+runs?[:\s]+(\d+(?:\s*/\s*\d+)?)\b)",
    re.IGNORECASE,
)
_STATUS_PHRASE_RE = re.compile(
    r"\b(out for delivery|in transit|partially open|on hold|delivered|"
    r"processing|delayed|shipped|cancelled|pending|degraded|unhealthy|"
    r"healthy|critical|warning|online|offline|down|open|closed)\b",
    re.IGNORECASE,
)
_EXPLICIT_STATUS_RE = re.compile(
    r"\bstatus[:\s]+([A-Za-z][A-Za-z ]{1,24}?)(?=[.,;!?\n]|$)", re.IGNORECASE
)


def resolve_thinking_level(model_name: str, requested: str) -> str:
    """Normalizes a thinking level, raising `minimal` to `low` on non-lite models."""
    level = requested.strip().lower()
    if level not in _VALID_THINKING_LEVELS:
        raise ValueError(
            f"Unsupported thinking level {requested!r}; expected one of"
            f" {sorted(_VALID_THINKING_LEVELS)}."
        )
    if level == "minimal" and "lite" not in model_name.lower():
        return "low"
    return level


def _first_group(match: re.Match[str] | None) -> str | None:
    """Returns the first non-None capture group from `match`, stripped."""
    if match is None:
        return None
    for group in match.groups():
        if group is not None:
            return group.strip()
    return None


def _match_text(pattern: re.Pattern[str], text: str) -> tuple[str, str] | None:
    """Returns `(value, source_span)` for the first regex capture match."""
    match = pattern.search(text)
    captured = _first_group(match)
    if captured is None or match is None:
        return None
    return captured, captured


def _match_number(
    pattern: re.Pattern[str], text: str
) -> tuple[int | float, str] | None:
    """Returns `(numeric_value, source_span)` for a regex number match."""
    match = pattern.search(text)
    captured = _first_group(match)
    if captured is None or match is None:
        return None
    cleaned = captured.replace(",", "")
    parsed = float(cleaned)
    value: int | float = int(parsed) if parsed.is_integer() else parsed
    return value, match.group(0).strip()


def _match_status(text: str) -> tuple[str, str] | None:
    """Extracts a verbatim status phrase from `text`."""
    found = _match_text(_STATUS_PHRASE_RE, text)
    if found is not None:
        return found
    return _match_text(_EXPLICIT_STATUS_RE, text)


def _match_resort_name(text: str) -> tuple[str, str] | None:
    """Extracts a resort name from known names or leading status clauses."""
    found = _match_text(_RESORT_NAME_RE, text)
    if found is not None:
        return found
    return _match_text(_RESORT_PREFIX_NAME_RE, text)


_PATH_MATCHERS: dict[str, Callable[[str], tuple[Any, str] | None]] = {
    "/orderId": lambda text: _match_text(_ORDER_ID_RE, text),
    "/totalUsd": lambda text: _match_text(_TOTAL_USD_RE, text),
    "/carrier": lambda text: _match_text(_CARRIER_RE, text),
    "/estimatedDelivery": lambda text: _match_text(_ESTIMATED_DELIVERY_RE, text),
    "/host": lambda text: _match_text(_HOST_RE, text),
    "/cpu": lambda text: _match_text(_CPU_RE, text),
    "/cpuDelta": lambda text: _match_text(_CPU_DELTA_RE, text),
    "/uptimeHours": lambda text: _match_number(_UPTIME_HOURS_RE, text),
    "/name": _match_resort_name,
    "/elevation": lambda text: _match_text(_ELEVATION_RE, text),
    "/snowDepth": lambda text: _match_text(_SNOW_DEPTH_RE, text),
    "/openRuns": lambda text: _match_text(_OPEN_RUNS_RE, text),
    "/status": _match_status,
}


def _missing_field(spec: TypedFieldSpec) -> ExtractedField:
    """Builds a standard not-found `ExtractedField` for `spec`."""
    return ExtractedField(
        path=spec.path,
        value=None,
        found=False,
        confidence=0.0,
        p_null=1.0,
        source_span=None,
    )


def _coerce_for_spec(spec: TypedFieldSpec, value: Any) -> Any:
    """Coerces matched regex values to match `spec.field_type`."""
    if spec.field_type is FieldType.NUMBER and isinstance(value, str):
        parsed = float(value.replace(",", ""))
        return int(parsed) if parsed.is_integer() else parsed
    return value


class RegexFieldExtractor:
    """Offline regex `FieldExtractor` stand-in for zero-key Card Dealer runs."""

    @property
    def model_id(self) -> str:
        return "regex (offline stand-in)"

    async def extract(
        self,
        text: str,
        fields: Sequence[TypedFieldSpec],
        *,
        timeout_seconds: float | None = None,
    ) -> ExtractionResult:
        del timeout_seconds
        start = time.perf_counter()
        extracted: dict[str, ExtractedField] = {}
        for spec in fields:
            matcher = _PATH_MATCHERS.get(spec.path)
            matched = matcher(text) if matcher is not None else None
            if matched is None:
                extracted[spec.path] = _missing_field(spec)
                continue
            raw_val, span = matched
            extracted[spec.path] = ExtractedField(
                path=spec.path,
                value=_coerce_for_spec(spec, raw_val),
                found=True,
                confidence=0.95,
                p_null=0.02,
                source_span=span,
            )
        elapsed_ms = (time.perf_counter() - start) * 1000.0
        return ExtractionResult(
            fields=extracted,
            latency_ms=elapsed_ms,
            model_id=self.model_id,
        )


class RecordingFieldExtractor:
    """Per-request `FieldExtractor` wrapper that preserves `last_result`."""

    def __init__(self, inner: FieldExtractor) -> None:
        self._inner = inner
        self.last_result: ExtractionResult | None = None

    @property
    def model_id(self) -> str:
        return self._inner.model_id

    async def extract(
        self,
        text: str,
        fields: Sequence[TypedFieldSpec],
        *,
        timeout_seconds: float | None = None,
    ) -> ExtractionResult:
        result = await self._inner.extract(
            text, fields, timeout_seconds=timeout_seconds
        )
        self.last_result = result
        return result


def _parse_json_response(raw_text: str, model_name: str) -> dict[str, Any]:
    """Parses a structured JSON response string into a dictionary."""
    cleaned = raw_text.strip()
    if not cleaned:
        raise FieldExtractionError(
            f"Extractor model '{model_name}' returned an empty response."
        )
    try:
        parsed = json.loads(cleaned)
    except json.JSONDecodeError as exc:
        raise FieldExtractionError(
            f"Extractor model '{model_name}' returned invalid JSON."
        ) from exc
    if not isinstance(parsed, dict):
        raise FieldExtractionError(
            f"Extractor model '{model_name}' must return a JSON object."
        )
    return parsed


def build_field_extractor(
    backend_kind: str, genai_client: Any | None
) -> tuple[FieldExtractor, bool]:
    """Builds the active `FieldExtractor` and returns `(extractor, is_standin)`."""
    normalized_kind = backend_kind.strip().lower()
    if normalized_kind in _STANDIN_KINDS or genai_client is None:
        return RegexFieldExtractor(), True

    model_name = (
        os.environ.get("PROSE_EXTRACTOR_MODEL") or DEFAULT_EXTRACTOR_MODEL
    ).strip() or DEFAULT_EXTRACTOR_MODEL
    requested_level = (
        os.environ.get("PROSE_EXTRACTOR_THINKING_LEVEL")
        or DEFAULT_EXTRACTOR_THINKING_LEVEL
    ).strip() or DEFAULT_EXTRACTOR_THINKING_LEVEL
    resolved_level = resolve_thinking_level(model_name, requested_level)
    thinking_enum = types.ThinkingLevel[resolved_level.upper()]

    async def _call_flash(
        prompt: str,
        schema: dict[str, Any],
        timeout_seconds: float | None,
    ) -> dict[str, Any]:
        # Pass `response_json_schema` (raw JSON Schema) rather than
        # `response_schema`, which rejects nullable JSON Schema type arrays
        # such as `["string", "null"]` emitted by `build_extraction_json_schema`.
        config = types.GenerateContentConfig(
            response_mime_type="application/json",
            response_json_schema=schema,
            temperature=0.0,
            thinking_config=types.ThinkingConfig(thinking_level=thinking_enum),
        )
        coro = genai_client.aio.models.generate_content(
            model=model_name,
            contents=prompt,
            config=config,
        )
        response = (
            await asyncio.wait_for(coro, timeout=timeout_seconds)
            if timeout_seconds is not None
            else await coro
        )
        return _parse_json_response(getattr(response, "text", "") or "", model_name)

    return StructuredOutputExtractor(_call_flash, model_id=model_name), False
