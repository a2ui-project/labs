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

"""A2UI v1.0 catalog helpers, `@macro` MeetingCard, gated template, and RPC predicate."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from a2ui.builder.v1_0 import Card, Column, DynamicString, Row, Text
from a2ui.core import AgentFunction, Catalog
from a2ui.core.basic_catalog import BasicCatalog
from a2ui.experimental.decision import MockDecisionModel
from a2ui.experimental.decision.gated import GATE_EXTENSION_KEY, GatedTemplateSpec
from a2ui.experimental.decision.rpc import (
    NamedPredicateSpec,
    SessionRateLimiter,
    build_predicate_agent_functions,
)
from a2ui.transformers.macros import macro

from .contracts import AGENDA_REJECT, DEFAULT_THRESHOLD, RPC_CATALOG_ID

WEEKDAY_CHOICES: tuple[str, ...] = ("Mon", "Tue", "Wed", "Thu", "Fri")

MEETING_DEFAULT_DATA: dict[str, Any] = {
    "who": "",
    "day": "",
    "daySelected": [],
    "time": "",
    "length": "",
    "agenda": "",
    "agendaValid": False,
}


def get_basic_v1_catalog() -> Catalog:
    """Returns the standard A2UI v1.0 Basic catalog."""
    return BasicCatalog("v1.0")


@macro()
def MeetingCard(
    who: DynamicString | None = None,
    day: DynamicString | None = None,
    time: DynamicString | None = None,
    length: DynamicString | None = None,
    agenda: DynamicString | None = None,
) -> Card:
    """Meeting invitation card with optional attendee, day, start time, duration, and agenda.

    Args:
        who: Attendee person name.
        day: Day of week for the meeting.
        time: Meeting start time.
        length: Meeting duration.
        agenda: Meeting topic or agenda description.
    """
    return Card(
        child=Column(
            children=[
                Row(
                    children=[
                        Text(text="With", variant="caption"),
                        Text(text=who or ""),
                    ],
                    justify="spaceBetween",
                ),
                Row(
                    children=[
                        Text(text="Day", variant="caption"),
                        Text(text=day or ""),
                    ],
                    justify="spaceBetween",
                ),
                Row(
                    children=[
                        Text(text="Time", variant="caption"),
                        Text(text=time or ""),
                    ],
                    justify="spaceBetween",
                ),
                Row(
                    children=[
                        Text(text="Length", variant="caption"),
                        Text(text=length or ""),
                    ],
                    justify="spaceBetween",
                ),
                Row(
                    children=[
                        Text(text="Agenda", variant="caption"),
                        Text(text=agenda or ""),
                    ],
                    justify="spaceBetween",
                ),
            ]
        )
    )


AGENDA_PREDICATE = NamedPredicateSpec(
    name="agenda_on_topic",
    question_prompt="Is this meeting agenda about the product launch?",
    max_input_length=500,
    timeout_seconds=5.0,
)


def _allow_data_binding_args(fn: AgentFunction) -> AgentFunction:
    """Extends a predicate schema so component `@checks` may pass `{"@path": ...}`."""
    dynamic_value_schema: dict[str, Any] = {
        "type": "object",
        "properties": {
            "value": {
                "anyOf": [
                    {
                        "type": "string",
                        "maxLength": AGENDA_PREDICATE.max_input_length,
                    },
                    {
                        "type": "object",
                        "properties": {"@path": {"type": "string"}},
                        "required": ["@path"],
                        "additionalProperties": False,
                    },
                ]
            }
        },
        "required": ["value"],
        "additionalProperties": False,
    }
    return AgentFunction(
        fn.name,
        handler=fn.handler,
        return_type=fn.return_type,
        schema=dynamic_value_schema,
        requires_user_activation=fn.requires_user_activation,
        description=fn.description,
    )


def build_rpc_schema_catalog() -> Catalog:
    """Builds the schema-only RPC catalog declaring `agenda_on_topic` for validation."""
    raw_fns = build_predicate_agent_functions(
        MockDecisionModel(),
        (AGENDA_PREDICATE,),
        session_id="schema",
        rate_limiter=SessionRateLimiter(),
    )
    agent_fns = [_allow_data_binding_args(fn) for fn in raw_fns]
    return Catalog(RPC_CATALOG_ID, "1.0").copy_with(agent_functions=agent_fns)


def build_meeting_card_template(
    threshold: float = DEFAULT_THRESHOLD,
) -> GatedTemplateSpec:
    """Builds the canonical gated v1.0 template for `SURFACE_ID` (`typeahead_card`)."""
    basic_catalog_id = get_basic_v1_catalog().catalog_id
    day_options = [{"label": day, "value": day} for day in WEEKDAY_CHOICES]
    components: tuple[dict[str, Any], ...] = (
        {"id": "root", "component": "Card", "child": "card_col"},
        {
            "id": "card_col",
            "component": "Column",
            "children": [
                "card_title",
                "who_row",
                "day_picker",
                "time_row",
                "length_row",
                "video_row",
                "agenda_input",
                "send_invite_btn",
            ],
        },
        {"id": "card_title", "component": "Text", "text": "### Schedule meeting"},
        {
            "id": "who_row",
            "component": "Row",
            "justify": "spaceBetween",
            "children": ["who_label", "who_value"],
        },
        {"id": "who_label", "component": "Text", "text": "With", "variant": "caption"},
        {"id": "who_value", "component": "Text", "text": {"@path": "/who"}},
        {
            "id": "day_picker",
            "component": "ChoicePicker",
            "label": "Day",
            "displayStyle": "chips",
            "variant": "mutuallyExclusive",
            "options": day_options,
            "value": {"@path": "/daySelected"},
        },
        {
            "id": "time_row",
            "component": "Row",
            "justify": "spaceBetween",
            "children": ["time_label", "time_value"],
        },
        {"id": "time_label", "component": "Text", "text": "Time", "variant": "caption"},
        {"id": "time_value", "component": "Text", "text": {"@path": "/time"}},
        {
            "id": "length_row",
            "component": "Row",
            "justify": "spaceBetween",
            "children": ["length_label", "length_value"],
        },
        {
            "id": "length_label",
            "component": "Text",
            "text": "Length",
            "variant": "caption",
        },
        {"id": "length_value", "component": "Text", "text": {"@path": "/length"}},
        {
            "id": "video_row",
            "component": "Row",
            "justify": "spaceBetween",
            "children": ["video_label", "video_value"],
            "@metadata": {
                "extensions": {
                    GATE_EXTENSION_KEY: {
                        "condition": (
                            "Does the user ask for a video call, video link, Zoom,"
                            " online, or remote meeting?"
                        ),
                        "threshold": threshold,
                    }
                }
            },
        },
        {
            "id": "video_label",
            "component": "Text",
            "text": "Video",
            "variant": "caption",
        },
        {"id": "video_value", "component": "Text", "text": "Link added"},
        {
            "id": "agenda_input",
            "component": "TextField",
            "label": "Agenda",
            "placeholder": "What is it about?",
            "value": {"@path": "/agenda"},
            "@checks": [{
                "condition": {
                    "@call": AGENDA_PREDICATE.name,
                    "catalogId": RPC_CATALOG_ID,
                    "args": {"value": {"@path": "/agenda"}},
                },
                "message": AGENDA_REJECT,
            }],
        },
        {
            "id": "send_invite_btn",
            "component": "Button",
            "variant": "primary",
            "child": "send_invite_label",
            "action": {"event": {"name": "send_invite"}},
            "@checks": [{
                "condition": {"@path": "/agendaValid"},
                "message": AGENDA_REJECT,
            }],
        },
        {"id": "send_invite_label", "component": "Text", "text": "Send invite"},
    )
    return GatedTemplateSpec(
        id="meeting_card",
        description=(
            "Schedule a meeting or call with attendee, day chips, time, length,"
            " optional video link, and launch-topic agenda validation."
        ),
        catalog_id=basic_catalog_id,
        required_paths=(),
        components=components,
        default_data=dict(MEETING_DEFAULT_DATA),
    )


MEETING_CARD_GATED_TEMPLATE: GatedTemplateSpec = build_meeting_card_template()


@dataclass(frozen=True)
class RouterTemplateSpec:
    """`SurfaceTemplateSpec` implementation registered with `DecisionCascadeRouter`."""

    id: str
    description: str
    catalog_id: str | None = None


ROUTER_TEMPLATES: tuple[RouterTemplateSpec, ...] = (
    RouterTemplateSpec(
        id="meeting",
        description="Schedule a meeting or call with people at a day and time.",
        catalog_id=get_basic_v1_catalog().catalog_id,
    ),
)
