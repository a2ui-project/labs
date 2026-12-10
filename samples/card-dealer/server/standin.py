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

"""Rule-based stand-in `DecisionModel` for zero-key offline Card Dealer runs.

This is NOT a trained decision model: it implements keyword rules shaped like
one so the full `ProseSurfaceUpgrader` pipeline runs locally with no API key.
"""

from __future__ import annotations

import re

from a2ui.experimental.decision import (
    DecisionAnswer,
    DecisionBatch,
    DecisionDistribution,
    DecisionQuestion,
    QuestionKind,
    answer_from_distribution,
)

_ORDER_ID_RE = re.compile(r"\bORD-\d{3,}\b")
_HOST_NAME_RE = re.compile(
    r"\b(?:prod|staging|dev|web|db|app|api|host)-[a-z0-9]+(?:-[a-z0-9]+)*\b",
    re.IGNORECASE,
)
_CPU_PCT_RE = re.compile(r"\b\d+(?:\.\d+)?%\s*cpu\b", re.IGNORECASE)
_ELEVATION_RE = re.compile(r"\b\d{1,2},\d{3}\s*ft\b", re.IGNORECASE)
_RESORT_CUE_RE = re.compile(
    r"\b(?:snowbird|alta|vail|whistler|park city|ski resort|summit elevation|"
    r"snow depth|runs?\s+open)\b",
    re.IGNORECASE,
)


def _extract_response_body(state: str | None) -> str:
    """Extracts the reply body when `ProseSurfaceUpgrader` prepends `User Query:`."""
    raw = state or ""
    marker = "\nResponse:\n"
    if marker in raw:
        return raw.split(marker, 1)[1]
    return raw


def _detect_template(text: str) -> str | None:
    """Returns the matching template ID for concrete record cues, or None."""
    if _ORDER_ID_RE.search(text):
        return "order_details"
    if _HOST_NAME_RE.search(text) and (
        _CPU_PCT_RE.search(text) or "uptime" in text.lower()
    ):
        return "host_health"
    if _RESORT_CUE_RE.search(text) and (
        _ELEVATION_RE.search(text)
        or "snow depth" in text.lower()
        or "runs open" in text.lower()
    ):
        return "resort_status"
    return None


def _pick_distribution(
    question: DecisionQuestion, winner: str | None, top_prob: float = 0.90
) -> dict[str, float]:
    """Builds a normalized probability distribution over `question.candidates()`."""
    candidates = question.candidates()
    if not candidates:
        return {}
    if len(candidates) == 1:
        return {candidates[0]: 1.0}
    chosen = (
        winner
        if winner in candidates
        else ("none" if "none" in candidates else candidates[0])
    )
    rest = (1.0 - top_prob) / (len(candidates) - 1)
    return {cand: top_prob if cand == chosen else round(rest, 6) for cand in candidates}


class RuleStandIn:
    """Keyword-rule stand-in implementing the async `DecisionModel` protocol."""

    backend_kind = "standin"
    model_id = "standin (keyword rules, not a model)"

    async def __call__(self, batch: DecisionBatch) -> tuple[DecisionAnswer, ...]:
        reply = _extract_response_body(batch.state)
        matched = _detect_template(reply)
        answers: list[DecisionAnswer] = []
        for question in batch.questions:
            if question.kind is QuestionKind.BOOLEAN:
                p_yes = 0.91 if matched is not None else 0.12
                probs = {"yes": p_yes, "no": round(1.0 - p_yes, 6)}
            else:
                winner = matched if matched in question.options else "none"
                top_prob = 0.90 if matched is not None else 0.88
                probs = _pick_distribution(question, winner, top_prob=top_prob)
            dist = DecisionDistribution(probabilities=probs, calibrated=False)
            answers.append(answer_from_distribution(question, dist))
        return tuple(answers)

    async def aclose(self) -> None:
        """No-op lifecycle hook matching remote `DecisionModel` adapters."""
