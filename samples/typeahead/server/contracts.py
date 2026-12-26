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

"""Shared HTTP/A2UI wire contracts, constants, and pipeline protocol."""

from __future__ import annotations

from typing import Any, Literal, Protocol

from pydantic import BaseModel, ConfigDict, Field

SURFACE_ID = "typeahead_card"
RPC_CATALOG_ID = "https://a2ui.org/samples/typeahead/rpc/v1"
AGENDA_REJECT = "Priya is only taking launch topics this week."
DEFAULT_THRESHOLD = 0.70
GATE_THRESHOLD = 0.50
PRUNE_THRESHOLD = 0.25
TIGHT_BUDGET_DEFAULT_MS = 350.0

Technique = Literal[
    "Gate", "Template", "Pruning", "Binding", "Gated part", "Validation"
]
TurnMode = Literal["empty", "text_only", "card", "fallback"]
BatchOutcome = Literal["applied", "abstained", "fallback", "error"]
ExtractorBackendKind = Literal["gliner2", "flash-lite", "regex"]
ExtractorErrorCode = Literal[
    "EXTRACTOR_UNAVAILABLE",
    "EXTRACTOR_TIMEOUT",
    "EXTRACTOR_RATE_LIMITED",
    "EXTRACTOR_FAILED",
]


def _to_camel(field_name: str) -> str:
    parts = field_name.split("_")
    return parts[0] + "".join(part.capitalize() for part in parts[1:])


class _ApiModel(BaseModel):
    """Base Pydantic model accepting both snake_case and camelCase keys."""

    model_config = ConfigDict(
        alias_generator=_to_camel,
        populate_by_name=True,
        extra="forbid",
    )


class TypeaheadRequest(_ApiModel):
    """Client turn payload for `POST /api/typeahead`."""

    text: str = Field(default="", max_length=2000)
    locked_template: Literal["meeting"] | None = None
    locked_prefix: str = Field(default="", max_length=2000)
    surface_mounted: bool = False
    video_visible: bool = False
    latency_budget_ms: float | None = Field(default=None, ge=50.0, le=30000.0)


class LockState(_ApiModel):
    """Client-tracked template lock and surface mount state."""

    locked_template: Literal["meeting"] | None = None
    locked_prefix: str = ""
    surface_mounted: bool = False
    video_visible: bool = False
    router_skipped: bool = False


class DecisionRow(_ApiModel):
    """Single row displayed in the right-hand DecisionTracePanel."""

    technique: Technique
    question_id: str
    label: str
    answer: str
    prob: float | None = None
    confident: bool
    ok: bool | None = None
    kept: list[str] | None = None


class ExtractorMeta(_ApiModel):
    """Metadata describing the active candidate extractor backend."""

    backend: ExtractorBackendKind
    model_id: str
    uses_llm: bool = False


class BatchTrace(_ApiModel):
    """Measured batch trace for one typeahead turn."""

    rows: list[DecisionRow] = Field(default_factory=list)
    question_count: int = 0
    latency_ms: float = 0.0
    router_skipped: bool = False
    threshold: float = DEFAULT_THRESHOLD
    kept_components: list[str] = Field(default_factory=list)
    extractor: ExtractorMeta | None = None
    extractor_ms: float = 0.0
    extractor_cached: bool = False


class ModelMeta(_ApiModel):
    """Metadata describing the active decision backend."""

    backend: str
    model_id: str
    is_standin: bool = False


class TypeaheadResponse(_ApiModel):
    """Response body for `POST /api/typeahead`."""

    messages: list[dict[str, Any]] = Field(default_factory=list)
    trace: BatchTrace
    lock: LockState
    mode: TurnMode
    model: ModelMeta


class FallbackRequest(_ApiModel):
    """Request body for `POST /api/fallback`."""

    text: str = Field(min_length=1, max_length=2000)
    kept_components: list[str] = Field(default_factory=list, max_length=32)
    surface_id: str = Field(
        default=SURFACE_ID,
        pattern=r"^[a-zA-Z0-9_-]{1,64}$",
    )


class FallbackResponse(_ApiModel):
    """Response body for `POST /api/fallback`."""

    messages: list[dict[str, Any]]
    llm_ms: float
    model: str


class ValidationTrace(_ApiModel):
    """Measured validation trace for `POST /api/a2ui/function`."""

    row: DecisionRow | None = None
    latency_ms: float = 0.0
    ok: bool | None = None
    error_code: str | None = None
    message: str = ""


class RpcFunctionResponse(_ApiModel):
    """Response body for `POST /api/a2ui/function`."""

    messages: list[dict[str, Any]]
    trace: ValidationTrace


class HealthResponse(_ApiModel):
    """Response body for `GET /api/health`."""

    status: Literal["ok"] = "ok"
    model: ModelMeta
    threshold: float
    gemini_live_available: bool
    fallback_available: bool
    extractor: ExtractorMeta | None = None


class TypeaheadPipeline(Protocol):
    """Turn execution protocol isolating M5 DecisionFormat + plan cache."""

    async def run_turn(
        self,
        req: TypeaheadRequest,
        *,
        session_id: str,
    ) -> TypeaheadResponse:
        """Executes one typeahead turn and returns A2UI messages plus trace."""
        ...
