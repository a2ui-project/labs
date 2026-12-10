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

"""Deterministic candidate extractor emitting flat indexed scalar pointers.

`ToolPointerBinder` rejects JSON arrays for scalar `string` slots, so this
parser emits indexed scalar keys (`person_0`, `day_0`, `time_0`, `length_0`,
`topic_0`) in first-mention order. It only lists candidates; the decision
model chooses.
"""

from __future__ import annotations

import re

_DAYS: tuple[tuple[str, str], ...] = (
    ("monday", "Mon"),
    ("mon", "Mon"),
    ("tuesday", "Tue"),
    ("tue", "Tue"),
    ("tues", "Tue"),
    ("wednesday", "Wed"),
    ("wed", "Wed"),
    ("thursday", "Thu"),
    ("thu", "Thu"),
    ("thurs", "Thu"),
    ("friday", "Fri"),
    ("fri", "Fri"),
    ("saturday", "Sat"),
    ("sat", "Sat"),
    ("sunday", "Sun"),
    ("sun", "Sun"),
    ("today", "Today"),
    ("tomorrow", "Tomorrow"),
)

_DAY_WORDS_LOWER: frozenset[str] = frozenset(raw for raw, _ in _DAYS)
_STOP_WORDS_LOWER: frozenset[str] = (
    frozenset({
        "a",
        "about",
        "add",
        "afternoon",
        "agenda",
        "all",
        "also",
        "an",
        "and",
        "anybody",
        "anyone",
        "at",
        "audio",
        "bill",
        "book",
        "by",
        "calendar",
        "call",
        "can",
        "chat",
        "colleagues",
        "could",
        "create",
        "dinner",
        "email",
        "evening",
        "everyone",
        "folks",
        "for",
        "from",
        "get",
        "google",
        "have",
        "her",
        "here",
        "his",
        "house",
        "in",
        "invite",
        "just",
        "last",
        "launch",
        "let",
        "lets",
        "link",
        "make",
        "me",
        "meet",
        "meeting",
        "midnight",
        "month",
        "morning",
        "my",
        "need",
        "next",
        "night",
        "noon",
        "notes",
        "now",
        "of",
        "on",
        "online",
        "or",
        "our",
        "over",
        "people",
        "phone",
        "please",
        "remind",
        "remote",
        "room",
        "schedule",
        "send",
        "set",
        "should",
        "show",
        "someone",
        "split",
        "sync",
        "team",
        "that",
        "the",
        "their",
        "then",
        "there",
        "this",
        "to",
        "us",
        "use",
        "using",
        "via",
        "video",
        "want",
        "week",
        "what",
        "when",
        "where",
        "will",
        "with",
        "would",
        "year",
        "your",
        "zoom",
    })
    | _DAY_WORDS_LOWER
)

_CAP_PERSON_RE = re.compile(r"\b([A-Z][a-z]{2,})(?!['’])\b")
_CUE_PERSON_RE = re.compile(
    r"\b(?:with|invite|meet|call|ping|sync\s+with)\s+"
    r"([A-Za-z][a-z]{1,24}(?:\s*(?:,\s*(?:and\s+)?|\s+(?:and|or)\s+)[A-Za-z][a-z]{1,24})*)",
    re.IGNORECASE,
)
_WORD_TOKEN_RE = re.compile(r"\b([A-Za-z][a-z]{1,24})(?!['’])\b")
_DAY_RE = re.compile(
    r"\b(" + "|".join(re.escape(raw) for raw, _ in _DAYS) + r")\b",
    re.IGNORECASE,
)
_DAY_MAP: dict[str, str] = dict(_DAYS)
_TIME_RE = re.compile(r"\b(\d{1,2})(?::(\d\d))?\s?(am|pm)\b", re.IGNORECASE)
_LENGTH_RE = re.compile(
    r"\b(\d{1,3})\s?(min|mins|minute|minutes|hr|hrs|hour|hours|h)\b",
    re.IGNORECASE,
)
_TOPIC_RE = re.compile(
    r"\b(?:about|regarding|to\s+discuss|agenda\s*:|topic\s*:)\s+([^.!?\n;]+)",
    re.IGNORECASE,
)
_TOPIC_STOP_RE = re.compile(
    r"\s+\b(?:"
    r"at\s+\d"
    r"|for\s+\d"
    r"|on\s+(?:" + "|".join(re.escape(raw) for raw, _ in _DAYS) + r"|video|zoom|meet)"
    r"|with\s+[a-z]"
    r"|next\s+week|tomorrow|today"
    r"|(?:using|via|over)\s+(?:google\s+meet|meet|zoom|video)"
    r")\b",
    re.IGNORECASE,
)


def _uniq_ordered(items: list[str], limit: int) -> list[str]:
    return list(dict.fromkeys(items))[:limit]


def _is_sentence_start(text: str, pos: int) -> bool:
    idx = pos - 1
    while idx >= 0 and text[idx].isspace():
        idx -= 1
    return idx < 0 or text[idx] in ".!?\n"


def _normalize_person_name(raw: str) -> str:
    return raw.capitalize() if raw.islower() else raw


def _collect_cue_people(text: str) -> list[tuple[int, str]]:
    found: list[tuple[int, str]] = []
    for cue_match in _CUE_PERSON_RE.finditer(text):
        span = cue_match.group(1)
        base = cue_match.start(1)
        for tok in _WORD_TOKEN_RE.finditer(span):
            word = tok.group(1)
            if word.lower() in _STOP_WORDS_LOWER:
                continue
            found.append((base + tok.start(1), _normalize_person_name(word)))
    return found


def _extract_people(text: str, limit: int) -> list[str]:
    positioned = _collect_cue_people(text)
    for match in _CAP_PERSON_RE.finditer(text):
        word = match.group(1)
        if word.lower() in _STOP_WORDS_LOWER or _is_sentence_start(text, match.start()):
            continue
        positioned.append((match.start(), word))
    positioned.sort(key=lambda item: item[0])
    seen_lower: set[str] = set()
    ordered: list[str] = []
    for _, name in positioned:
        key = name.lower()
        if key not in seen_lower:
            seen_lower.add(key)
            ordered.append(name)
    return ordered[:limit]


def _extract_days(text: str, limit: int) -> list[str]:
    raw = [_DAY_MAP[match.group(1).lower()] for match in _DAY_RE.finditer(text)]
    return _uniq_ordered(raw, limit)


def _extract_times(text: str, limit: int) -> list[str]:
    found: list[str] = []
    for hour_s, minute_s, meridiem in _TIME_RE.findall(text):
        hour = int(hour_s)
        minute = int(minute_s) if minute_s else 0
        if 1 <= hour <= 12 and 0 <= minute <= 59:
            found.append(f"{hour}:{minute:02d} {meridiem.upper()}")
    return _uniq_ordered(found, limit)


def _extract_lengths(text: str, limit: int) -> list[str]:
    found: list[str] = []
    for count_s, unit in _LENGTH_RE.findall(text):
        count = int(count_s)
        if count <= 0:
            continue
        if unit.lower().startswith("m"):
            label = "minute" if count == 1 else "minutes"
        else:
            label = "hour" if count == 1 else "hours"
        found.append(f"{count} {label}")
    return _uniq_ordered(found, limit)


def _extract_topics(text: str, limit: int) -> list[str]:
    found: list[str] = []
    for match in _TOPIC_RE.finditer(text):
        clause = match.group(1)
        stop = _TOPIC_STOP_RE.search(clause)
        if stop is not None:
            clause = clause[: stop.start()]
        cleaned = clause.strip(" ,;:-")
        if len(cleaned) >= 2:
            found.append(cleaned)
    return _uniq_ordered(found, limit)


def parse_utterance(text: str, *, max_per_group: int = 4) -> dict[str, str]:
    """Extracts indexed flat scalar candidate pointers in first-mention order.

    Empty candidate groups are omitted so no empty pointers enter the batch.
    """
    stripped = text.strip() if text else ""
    if not stripped:
        return {}
    limit = max(1, max_per_group)
    groups = (
        ("person", _extract_people(stripped, limit)),
        ("day", _extract_days(stripped, limit)),
        ("time", _extract_times(stripped, limit)),
        ("length", _extract_lengths(stripped, limit)),
        ("topic", _extract_topics(stripped, limit)),
    )
    payload: dict[str, str] = {}
    for prefix, values in groups:
        for idx, value in enumerate(values):
            payload[f"{prefix}_{idx}"] = value
    return payload
