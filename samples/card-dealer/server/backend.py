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

"""Decision backend configuration and factory bridge for Card Dealer."""

from __future__ import annotations

import math
import os

from a2ui.experimental.decision import DecisionModel

from .adapters import create_playground_model
from .schemas import DEFAULT_DECISION_THRESHOLD
from .standin import RuleStandIn

_STANDIN_KINDS = frozenset({"standin", "mock"})


def get_decision_threshold() -> float:
    """Reads and validates `DECISION_THRESHOLD` (default 0.70)."""
    raw = os.environ.get("DECISION_THRESHOLD")
    if raw is None or not raw.strip():
        return DEFAULT_DECISION_THRESHOLD
    try:
        value = float(raw.strip())
    except ValueError as exc:
        raise ValueError(
            f"DECISION_THRESHOLD must be a float in (0, 1], got {raw!r}."
        ) from exc
    if not math.isfinite(value) or value <= 0.0 or value > 1.0:
        raise ValueError(f"DECISION_THRESHOLD must be in (0, 1], got {value!r}.")
    return value


def resolve_backend_kind() -> str:
    """Resolves the configured backend kind from env vars (default `standin`)."""
    raw = (
        os.environ.get("DECISION_BACKEND")
        or os.environ.get("A2UI_DECISION_BACKEND")
        or "standin"
    )
    return raw.strip().lower() or "standin"


def _resolve_backend_overrides(
    kind: str,
) -> tuple[str | None, str | None, str | None]:
    """Extracts explicit URL, model, and auth overrides for `kind`.

    `adapters.create_playground_model` ignores generic `A2UI_DECISION_*` vars
    when an explicit `kind` is passed and `A2UI_DECISION_BACKEND` is unset.
    Forwarding them here lets `DECISION_BACKEND=<kind>` work cleanly with
    both generic and vendor-specific env vars.
    """
    generic_url = os.environ.get("A2UI_DECISION_URL") or None
    generic_model = os.environ.get("A2UI_DECISION_MODEL") or None
    generic_auth = (
        os.environ.get("A2UI_DECISION_AUTH")
        or os.environ.get("A2UI_DECISION_TOKEN")
        or None
    )
    if kind == "gemini":
        url = os.environ.get("GEMINI_DECISION_URL") or generic_url
        model = os.environ.get("GEMINI_DECISION_MODEL") or generic_model
        return url, model, generic_auth
    if kind in ("jev", "systemone"):
        url = os.environ.get("JEV_URL") or generic_url
        model = os.environ.get("JEV_MODEL") or generic_model
        return url, model, generic_auth
    return generic_url, generic_model, generic_auth


def describe_decision_model(
    model: DecisionModel, fallback_kind: str
) -> tuple[str, str]:
    """Returns `(backend_kind, model_id)` for any `DecisionModel` instance."""
    backend_kind = str(getattr(model, "backend_kind", "") or fallback_kind)
    model_id = str(
        getattr(model, "model_id", "")
        or getattr(model, "name", "")
        or type(model).__name__
    )
    return backend_kind, model_id


def load_decision_model() -> tuple[DecisionModel, bool]:
    """Loads the active `DecisionModel` and returns `(model, is_standin)`.

    Never falls back silently to `RuleStandIn` when a non-standin backend is
    configured and fails validation or misses required credentials.
    """
    kind = resolve_backend_kind()
    if kind == "standin":
        return RuleStandIn(), True

    url, model_name, auth = _resolve_backend_overrides(kind)
    decision_model = create_playground_model(
        kind=kind,
        endpoint_url=url,
        model=model_name,
        auth=auth,
    )
    return decision_model, kind in _STANDIN_KINDS
