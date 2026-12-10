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

"""Clearly labelled rule-based stand-in for keyless local runs.

This is NOT a decision model: it applies keyword rules behind the
`DecisionModel` callable signature so the demo runs locally with zero keys.
Never publish latency or accuracy numbers collected from `RuleStandIn`.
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

_UI_CUES_RE = re.compile(
    r"\b(schedule|meet|meeting|call|sync|remind|reminder|split|bill|expense|book)\b",
    re.IGNORECASE,
)
_MEETING_CUES_RE = re.compile(r"\b(meet|meeting|call|sync)\b", re.IGNORECASE)
_VIDEO_CUES_RE = re.compile(
    r"\b(video|zoom|meet link|remote|online|google meet)\b",
    re.IGNORECASE,
)
_KEEP_COMPONENTS: frozenset[str] = frozenset({
    "card",
    "column",
    "row",
    "text",
    "textfield",
    "button",
    "choicepicker",
    "datetimeinput",
})
_SLOT_POINTER_PREFIXES: dict[str, str] = {
    "who": "/person_",
    "day": "/day_",
    "time": "/time_",
    "length": "/length_",
    "agenda": "/topic_",
}


def _bool_distribution(yes_prob: float) -> DecisionDistribution:
    p_yes = max(0.01, min(0.99, yes_prob))
    return DecisionDistribution(
        probabilities={"yes": round(p_yes, 4), "no": round(1.0 - p_yes, 4)},
        calibrated=False,
    )


def _choice_distribution(
    question: DecisionQuestion,
    winner: str | None,
    win_prob: float = 0.91,
) -> DecisionDistribution:
    candidates = list(question.candidates())
    if not candidates:
        return DecisionDistribution(probabilities={}, calibrated=False)
    if len(candidates) == 1:
        return DecisionDistribution(
            probabilities={candidates[0]: 1.0}, calibrated=False
        )
    if winner not in candidates:
        winner = "none" if "none" in candidates else candidates[0]
    rest = (1.0 - win_prob) / max(len(candidates) - 1, 1)
    probs = {c: round(win_prob if c == winner else rest, 4) for c in candidates}
    return DecisionDistribution(probabilities=probs, calibrated=False)


def _score_boolean(qid: str, state: str) -> float:
    text = state.lower()
    if qid == "gate:needs_ui":
        return 0.92 if _UI_CUES_RE.search(text) else 0.08
    if qid.startswith("prune:"):
        comp = qid.rsplit(":", 1)[-1].lower()
        return 0.89 if comp in _KEEP_COMPONENTS else 0.07
    if qid == "gate:video_row" or qid.startswith("gate:"):
        return 0.89 if _VIDEO_CUES_RE.search(text) else 0.11
    if qid == "predicate:agenda_on_topic" or qid.startswith("predicate:"):
        return 0.94 if "launch" in text else 0.08
    return 0.50


def _pick_bind_candidate(qid: str, candidates: tuple[str, ...]) -> str | None:
    slot_name = qid.rsplit(":", 1)[-1]
    prefix = _SLOT_POINTER_PREFIXES.get(slot_name)
    if not prefix:
        return None
    for cand in candidates:
        if cand.startswith(prefix):
            return cand
    return None


def _score_choice(question: DecisionQuestion, state: str) -> DecisionDistribution:
    candidates = question.candidates()
    if question.id == "route:template":
        winner = (
            "meeting"
            if ("meeting" in candidates and _MEETING_CUES_RE.search(state))
            else "none"
        )
        return _choice_distribution(question, winner, win_prob=0.90)
    if question.id.startswith("bind:"):
        winner = _pick_bind_candidate(question.id, candidates)
        return _choice_distribution(question, winner or "none", win_prob=0.93)
    return _choice_distribution(
        question, "none" if "none" in candidates else None, win_prob=0.80
    )


class RuleStandIn:
    """Keyword-rule stand-in implementing the `DecisionModel` callable contract."""

    backend_kind = "standin"
    model_id = "standin (keyword rules, not a model)"

    async def __call__(self, batch: DecisionBatch) -> tuple[DecisionAnswer, ...]:
        raw_state = batch.state or ""
        answers: list[DecisionAnswer] = []
        for question in batch.questions:
            if question.kind is QuestionKind.BOOLEAN:
                dist = _bool_distribution(_score_boolean(question.id, raw_state))
            else:
                dist = _score_choice(question, raw_state)
            answers.append(answer_from_distribution(question, dist))
        return tuple(answers)

    async def aclose(self) -> None:
        return None
