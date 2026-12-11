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
from collections.abc import Callable, Mapping, Sequence

DEFAULT_MAX_SPAN_CHARS = 120
_CANONICAL_GROUPS: tuple[str, ...] = ("person", "day", "time", "length", "topic")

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
_TIME_24H_RE = re.compile(r"\b([01]?\d|2[0-3]):([0-5]\d)\b")
_NOON_RE = re.compile(r"\b(?:12\s+)?noon\b", re.IGNORECASE)
_MIDNIGHT_RE = re.compile(r"\b(?:12\s+)?midnight\b", re.IGNORECASE)
_LENGTH_RE = re.compile(
    r"\b(\d{1,3})\s?(min|mins|minute|minutes|hr|hrs|hour|hours|h)\b",
    re.IGNORECASE,
)
_HALF_HOUR_RE = re.compile(r"\bhalf\s+(?:an\s+)?hour\b", re.IGNORECASE)
_AN_HOUR_RE = re.compile(r"\ban\s+hour\b", re.IGNORECASE)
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


def _truncate_span(raw: str, max_span_chars: int) -> str:
    collapsed = " ".join(raw.split())
    if max_span_chars > 0 and len(collapsed) > max_span_chars:
        return collapsed[:max_span_chars].strip()
    return collapsed


def _is_sentence_start(text: str, pos: int) -> bool:
    idx = pos - 1
    while idx >= 0 and text[idx].isspace():
        idx -= 1
    return idx < 0 or text[idx] in ".!?\n"


def _capitalize_name_token(token: str) -> str:
    if not token or not token.islower():
        return token
    return token[0].upper() + token[1:]


def _normalize_person_name(
    raw: str, *, max_span_chars: int = DEFAULT_MAX_SPAN_CHARS
) -> str:
    cleaned = _truncate_span(raw.strip(" ,;:.!?\"'()[]"), max_span_chars)
    if not cleaned:
        return ""
    return " ".join(_capitalize_name_token(tok) for tok in cleaned.split())


def _normalize_day(raw: str, *, max_span_chars: int = DEFAULT_MAX_SPAN_CHARS) -> str:
    cleaned = _truncate_span(raw.strip(" ,;:.!?\"'()[]"), max_span_chars)
    if not cleaned:
        return ""
    direct = _DAY_MAP.get(cleaned.lower())
    if direct is not None:
        return direct
    match = _DAY_RE.search(cleaned)
    if match is not None:
        return _DAY_MAP[match.group(1).lower()]
    return cleaned


def _format_12h_time(hour: int, minute: int, meridiem: str) -> str:
    if 1 <= hour <= 12 and 0 <= minute <= 59:
        return f"{hour}:{minute:02d} {meridiem.upper()}"
    return ""


def _format_24h_time(hour: int, minute: int) -> str:
    meridiem = "AM" if hour < 12 else "PM"
    hour_12 = hour % 12 or 12
    return f"{hour_12}:{minute:02d} {meridiem}"


def _normalize_time(raw: str, *, max_span_chars: int = DEFAULT_MAX_SPAN_CHARS) -> str:
    cleaned = _truncate_span(raw.strip(" ,;:.!?\"'()[]"), max_span_chars)
    if not cleaned:
        return ""
    if _NOON_RE.search(cleaned):
        return "12:00 PM"
    if _MIDNIGHT_RE.search(cleaned):
        return "12:00 AM"
    match = _TIME_RE.search(cleaned)
    if match is not None:
        hour = int(match.group(1))
        minute = int(match.group(2)) if match.group(2) else 0
        formatted = _format_12h_time(hour, minute, match.group(3))
        if formatted:
            return formatted
    match_24h = _TIME_24H_RE.search(cleaned)
    if match_24h is not None:
        return _format_24h_time(int(match_24h.group(1)), int(match_24h.group(2)))
    return cleaned


def _format_duration(count: int, unit: str) -> str:
    if count <= 0:
        return ""
    base = "minute" if unit.lower().startswith("m") else "hour"
    suffix = "" if count == 1 else "s"
    return f"{count} {base}{suffix}"


def _normalize_length(raw: str, *, max_span_chars: int = DEFAULT_MAX_SPAN_CHARS) -> str:
    cleaned = _truncate_span(raw.strip(" ,;:.!?\"'()[]"), max_span_chars)
    if not cleaned:
        return ""
    if _HALF_HOUR_RE.search(cleaned):
        return "30 minutes"
    if _AN_HOUR_RE.search(cleaned):
        return "1 hour"
    match = _LENGTH_RE.search(cleaned)
    if match is None:
        return cleaned
    formatted = _format_duration(int(match.group(1)), match.group(2))
    return formatted or cleaned


_GENERIC_TOPIC_WORDS: frozenset[str] = frozenset({
    "appointment",
    "call",
    "chat",
    "event",
    "invite",
    "meet",
    "meeting",
    "meetings",
    "sync",
    "video",
    "zoom",
})


def _normalize_topic(raw: str, *, max_span_chars: int = DEFAULT_MAX_SPAN_CHARS) -> str:
    cleaned = _truncate_span(raw.strip(" ,;:-.!?\"'"), max_span_chars)
    if len(cleaned) < 2 or cleaned.lower() in _GENERIC_TOPIC_WORDS:
        return ""
    return cleaned


_GROUP_NORMALIZERS: dict[str, Callable[..., str]] = {
    "person": _normalize_person_name,
    "day": _normalize_day,
    "time": _normalize_time,
    "length": _normalize_length,
    "topic": _normalize_topic,
}


def _dedup_normalized(
    raw_values: Sequence[str],
    normalizer: Callable[..., str],
    *,
    limit: int,
    max_span_chars: int,
) -> list[str]:
    seen_lower: set[str] = set()
    ordered: list[str] = []
    for raw in raw_values:
        if not isinstance(raw, str):
            continue
        value = normalizer(raw, max_span_chars=max_span_chars)
        if not value:
            continue
        key = value.lower()
        if key not in seen_lower:
            seen_lower.add(key)
            ordered.append(value)
            if len(ordered) >= limit:
                break
    return ordered


def normalize_extracted_candidates(
    raw_groups: Mapping[str, Sequence[str]],
    *,
    max_per_group: int = 4,
    max_span_chars: int = DEFAULT_MAX_SPAN_CHARS,
) -> dict[str, str]:
    """Normalizes raw extracted spans into flat indexed scalar candidate pointers.

    Accepts canonical singular group keys (`person`, `day`, `time`, `length`,
    `topic`), deduplicates each group case-insensitively in mention order,
    truncates spans to `max_span_chars`, and caps each group at `max_per_group`.
    """
    limit = max(1, max_per_group)
    payload: dict[str, str] = {}
    for prefix in _CANONICAL_GROUPS:
        raw_values = raw_groups.get(prefix)
        if not raw_values:
            continue
        values = _dedup_normalized(
            raw_values,
            _GROUP_NORMALIZERS[prefix],
            limit=limit,
            max_span_chars=max_span_chars,
        )
        for idx, value in enumerate(values):
            payload[f"{prefix}_{idx}"] = value
    return payload


def _collect_cue_people(text: str) -> list[tuple[int, str]]:
    found: list[tuple[int, str]] = []
    for cue_match in _CUE_PERSON_RE.finditer(text):
        span = cue_match.group(1)
        base = cue_match.start(1)
        for tok in _WORD_TOKEN_RE.finditer(span):
            word = tok.group(1)
            if word.lower() in _STOP_WORDS_LOWER:
                continue
            found.append((base + tok.start(1), word))
    return found


def _extract_people(text: str) -> list[str]:
    positioned = _collect_cue_people(text)
    for match in _CAP_PERSON_RE.finditer(text):
        word = match.group(1)
        if word.lower() in _STOP_WORDS_LOWER or _is_sentence_start(text, match.start()):
            continue
        positioned.append((match.start(), word))
    positioned.sort(key=lambda item: item[0])
    return [name for _, name in positioned]


def _extract_days(text: str) -> list[str]:
    return [match.group(1) for match in _DAY_RE.finditer(text)]


def _extract_times(text: str) -> list[str]:
    found: list[str] = []
    for match in _TIME_RE.finditer(text):
        hour = int(match.group(1))
        minute = int(match.group(2)) if match.group(2) else 0
        formatted = _format_12h_time(hour, minute, match.group(3))
        if formatted:
            found.append(formatted)
    if _NOON_RE.search(text):
        found.append("noon")
    if _MIDNIGHT_RE.search(text):
        found.append("midnight")
    return found


def _extract_lengths(text: str) -> list[str]:
    found: list[str] = []
    for match in _LENGTH_RE.finditer(text):
        if int(match.group(1)) > 0:
            found.append(match.group(0))
    return found


def _extract_topics(text: str) -> list[str]:
    found: list[str] = []
    for match in _TOPIC_RE.finditer(text):
        clause = match.group(1)
        stop = _TOPIC_STOP_RE.search(clause)
        if stop is not None:
            clause = clause[: stop.start()]
        found.append(clause)
    return found


def parse_utterance(text: str, *, max_per_group: int = 4) -> dict[str, str]:
    """Extracts indexed flat scalar candidate pointers in first-mention order.

    Empty candidate groups are omitted so no empty pointers enter the batch.
    """
    stripped = text.strip() if text else ""
    if not stripped:
        return {}
    return normalize_extracted_candidates(
        {
            "person": _extract_people(stripped),
            "day": _extract_days(stripped),
            "time": _extract_times(stripped),
            "length": _extract_lengths(stripped),
            "topic": _extract_topics(stripped),
        },
        max_per_group=max_per_group,
    )
