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

"""Bridges `DECISION_BACKEND` to `RuleStandIn` or copied `adapters.py`."""

from __future__ import annotations

import os

from a2ui.experimental.decision import DecisionModel

from . import adapters
from .contracts import DEFAULT_THRESHOLD, ModelMeta
from .standin import RuleStandIn


def load_threshold() -> float:
    """Reads `DECISION_THRESHOLD` from the environment, bounded to `(0, 1)`."""
    raw = os.environ.get("DECISION_THRESHOLD")
    if not raw:
        return DEFAULT_THRESHOLD
    try:
        value = float(raw)
    except ValueError as exc:
        raise ValueError(f"Invalid DECISION_THRESHOLD value: {raw!r}") from exc
    if not 0.0 < value < 1.0:
        raise ValueError(f"DECISION_THRESHOLD must be in (0, 1), got {value}")
    return value


def resolve_backend_kind(kind: str | None = None) -> str:
    """Resolves backend kind from arg, `DECISION_BACKEND`, or `A2UI_DECISION_BACKEND`."""
    raw = (
        kind
        or os.environ.get("DECISION_BACKEND")
        or os.environ.get("A2UI_DECISION_BACKEND")
        or "standin"
    )
    return raw.strip().lower()


def load_decision_model(kind: str | None = None) -> DecisionModel:
    """Loads the configured `DecisionModel` backend.

    When `DECISION_BACKEND=standin` (default), returns `RuleStandIn`.
    Otherwise delegates to `adapters.create_playground_model(kind=...)` while
    explicitly forwarding `A2UI_DECISION_URL`, `A2UI_DECISION_MODEL`, and
    `A2UI_DECISION_AUTH` / `A2UI_DECISION_TOKEN` overrides so custom endpoints
    and `step0` work even when `A2UI_DECISION_BACKEND` is unset.
    """
    resolved = resolve_backend_kind(kind)
    if resolved == "standin":
        return RuleStandIn()
    return adapters.create_playground_model(
        kind=resolved,
        endpoint_url=os.environ.get("A2UI_DECISION_URL") or None,
        model=os.environ.get("A2UI_DECISION_MODEL") or None,
        auth=(
            os.environ.get("A2UI_DECISION_AUTH")
            or os.environ.get("A2UI_DECISION_TOKEN")
            or None
        ),
    )


def describe_model(model: DecisionModel) -> ModelMeta:
    """Builds `ModelMeta` for UI headers and JSONL metrics."""
    backend = str(getattr(model, "backend_kind", "custom"))
    model_id = str(getattr(model, "model_id", backend))
    return ModelMeta(
        backend=backend,
        model_id=model_id,
        is_standin=(backend == "standin"),
    )
