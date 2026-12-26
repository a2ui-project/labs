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

"""Shared HTTP request/response schemas and constants for Card Dealer."""

from __future__ import annotations

import re
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

MAX_TEXT_CHARS = 8000
MAX_HISTORY_TURNS = 20
UPGRADE_TIMEOUT_SECONDS = 15.0
DEFAULT_GATE_THRESHOLD = 0.50
DEFAULT_DECISION_THRESHOLD = 0.70

_SURFACE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,128}$")

AbstainCategory = Literal[
    "none",
    "empty_input",
    "gate_below_threshold",
    "template_none",
    "template_below_threshold",
    "missing_required_field",
    "ungrounded_field",
    "low_field_confidence",
    "type_mismatch",
    "redacted_field",
    "other",
]


def _validate_optional_surface_id(value: str | None) -> str | None:
    """Validates an optional surface identifier against a safe allowlist."""
    if value is None:
        return None
    stripped = value.strip()
    if not stripped or not _SURFACE_ID_RE.match(stripped):
        raise ValueError("surface_id must match ^[A-Za-z0-9_-]{1,128}$ when provided.")
    return stripped


class ProseRequest(BaseModel):
    """Input payload for Direct Prose upgrade."""

    model_config = ConfigDict(frozen=True)

    text: str = Field(..., max_length=MAX_TEXT_CHARS)
    user_query: str = Field(default="", max_length=MAX_TEXT_CHARS)
    surface_id: str | None = Field(default=None, max_length=128)

    @field_validator("surface_id")
    @classmethod
    def _check_surface_id(cls, value: str | None) -> str | None:
        return _validate_optional_surface_id(value)


class ChatTurn(BaseModel):
    """One prior conversation turn supplied to Live Chat."""

    model_config = ConfigDict(frozen=True)

    role: Literal["user", "model"]
    text: str = Field(..., min_length=1, max_length=MAX_TEXT_CHARS)


class ChatRequest(BaseModel):
    """Input payload for Live Chat mode."""

    model_config = ConfigDict(frozen=True)

    message: str = Field(..., min_length=1, max_length=MAX_TEXT_CHARS)
    history: list[ChatTurn] = Field(default_factory=list, max_length=MAX_HISTORY_TURNS)
    surface_id: str | None = Field(default=None, max_length=128)

    @field_validator("message")
    @classmethod
    def _check_non_blank_message(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("message must not be blank.")
        return value

    @field_validator("surface_id")
    @classmethod
    def _check_surface_id(cls, value: str | None) -> str | None:
        return _validate_optional_surface_id(value)


class DecisionCallItem(BaseModel):
    """One decision question and top answer captured from a batch."""

    model_config = ConfigDict(frozen=True)

    technique: Literal["Prose"] = "Prose"
    question_id: str
    label: str
    answer: str
    prob: float
    confident: bool


class ExtractedFieldDiagnostic(BaseModel):
    """Captured extractor output for one field, including grounding span."""

    model_config = ConfigDict(frozen=True)

    path: str
    value: Any = None
    found: bool = False
    confidence: float = 0.0
    p_null: float = 1.0
    source_span: str | None = None


class ProseTrace(BaseModel):
    """Decision and extraction trace displayed in the right-hand panel."""

    model_config = ConfigDict(frozen=True)

    calls: list[DecisionCallItem] = Field(default_factory=list)
    extractor_model: str
    grounded: bool
    extracted_fields: dict[str, ExtractedFieldDiagnostic] = Field(default_factory=dict)
    abstain_reason: str = ""


class TimingBreakdown(BaseModel):
    """Separated latencies (milliseconds) for chat, decision, and extraction."""

    model_config = ConfigDict(frozen=True)

    chat_ms: float | None = None
    decision_ms: float = 0.0
    extraction_ms: float = 0.0


class ModelMeta(BaseModel):
    """Active backend metadata reported on every upgrade response."""

    model_config = ConfigDict(frozen=True)

    backend: str
    decision_model: str
    extractor_model: str
    chat_model: str
    is_standin: bool
    is_standin_extractor: bool


class SampleFixture(BaseModel):
    """Built-in sample reply for Direct Prose buttons and Live Chat prompts."""

    model_config = ConfigDict(frozen=True)

    id: str
    label: str
    category: Literal["structured", "unstructured"]
    prompt: str
    prose: str


class UpgradeResponse(BaseModel):
    """Unified response returned by `/api/prose` and `/api/chat`."""

    model_config = ConfigDict(frozen=True)

    prose: str
    surface_id: str | None = None
    template_id: str | None = None
    messages: list[dict[str, Any]] = Field(default_factory=list)
    trace: ProseTrace
    timings: TimingBreakdown
    abstained: bool
    reason: str = ""
    abstain_category: AbstainCategory = "none"
    model: ModelMeta


class ConfigResponse(BaseModel):
    """Runtime configuration returned by `GET /api/config`."""

    model_config = ConfigDict(frozen=True)

    decision_backend: str
    decision_model: str
    extractor_model: str
    chat_model: str
    threshold: float
    gate_threshold: float
    is_standin: bool
    is_standin_extractor: bool
    has_llm_key: bool
    system_prompt: str
    samples: list[SampleFixture]


class ErrorResponse(BaseModel):
    """Structured error payload for 502/503/429 responses."""

    model_config = ConfigDict(frozen=True)

    error: str
    code: str
