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
parser emits indexed scalar keys (`person_0`, `day_0`, `time_0`, `length_0`)
in first-mention order. It only lists candidates; the decision model chooses.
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

_DAY_WORDS: frozenset[str] = frozenset(raw.capitalize() for raw, _ in _DAYS)
_STOP_WORDS: frozenset[str] = (
    frozenset(
        {
            "Schedule",
            "Set",
            "Book",
            "Meet",
            "Meeting",
            "Call",
            "Sync",
            "Remind",
            "Split",
            "Agenda",
            "Launch",
            "Team",
            "Video",
            "Zoom",
            "Google",
            "Please",
            "With",
            "For",
            "The",
            "This",
            "That",
            "What",
            "When",
            "Where",
            "Show",
            "Add",
            "Create",
            "Send",
            "Invite",
            "Dinner",
            "Bill",
        }
    )
    | _DAY_WORDS
)

_PERSON_RE = re.compile(r"\b([A-Z][a-z]{2,})\b")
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


def _uniq_ordered(items: list[str], limit: int) -> list[str]:
    return list(dict.fromkeys(items))[:limit]


def _extract_people(text: str, limit: int) -> list[str]:
    raw = [
        match.group(1)
        for match in _PERSON_RE.finditer(text)
        if match.group(1) not in _STOP_WORDS
    ]
    return _uniq_ordered(raw, limit)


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


def parse_utterance(text: str, *, max_per_group: int = 4) -> dict[str, str]:
    """Extracts indexed flat scalar candidate pointers in first-mention order.

    Empty candidate groups are omitted so no empty pointers enter the batch.
    """
    if not text or not text.strip():
        return {}
    limit = max(1, max_per_group)
    groups = (
        ("person", _extract_people(text, limit)),
        ("day", _extract_days(text, limit)),
        ("time", _extract_times(text, limit)),
        ("length", _extract_lengths(text, limit)),
    )
    payload: dict[str, str] = {}
    for prefix, values in groups:
        for idx, value in enumerate(values):
            payload[f"{prefix}_{idx}"] = value
    return payload
