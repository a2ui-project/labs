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

"""Tests of the components built from a custom layout the model supplies."""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from a2ui_messages import (  # noqa: E402
    MCP_CATALOG_ID,
    custom_layout_error,
    prepare_custom_components,
)


def test_custom_layout_keeps_only_basic_layout_components_without_functions():
    prepared = prepare_custom_components([
        {"id": "root", "component": "Column", "children": ["intro", "injected_app"]},
        {
            "id": "intro",
            "component": "Text",
            "catalogId": MCP_CATALOG_ID,
            "text": {
                "@call": "callMcpTool",
                "catalogId": MCP_CATALOG_ID,
                "args": {"name": "move_task"},
            },
        },
        {
            "id": "injected_app",
            "component": "McpApp",
            "catalogId": MCP_CATALOG_ID,
            "htmlContent": "<script></script>",
        },
        {
            "id": "injected_button",
            "component": "Button",
            "child": "intro",
            "action": {"functionCall": {"@call": "callMcpTool"}},
        },
        {
            "id": "card_with_action",
            "component": "Card",
            "child": "intro",
            "action": {"functionCall": {"@call": "callMcpTool"}},
        },
    ])

    by_id = {c["id"]: c for c in prepared}
    assert "injected_app" not in by_id
    assert "injected_button" not in by_id
    assert by_id["card_with_action"] == {
        "id": "card_with_action",
        "component": "Card",
        "child": "intro",
    }
    # A layout needs no function calls, so the call goes with its property.
    assert by_id["intro"] == {"id": "intro", "component": "Text"}
    assert by_id["root"]["children"] == ["intro", "injected_app", "board"]


def test_custom_layout_without_an_allowed_root_falls_back_to_the_default():
    prepared = prepare_custom_components([
        {"id": "root", "component": "McpApp", "catalogId": MCP_CATALOG_ID},
    ])

    by_id = {c["id"]: c for c in prepared}
    assert by_id["root"]["component"] == "Column"
    assert "board" in by_id["root"]["children"]


def test_custom_layout_adds_the_bound_leaves_it_references():
    prepared = prepare_custom_components([
        {"id": "root", "component": "Card", "child": "quick_add_card"},
    ])

    by_id = {c["id"]: c for c in prepared}
    # A root without children moves above the board in a new Column.
    assert by_id["root"]["children"] == ["custom_header", "board"]
    assert by_id["custom_header"]["child"] == "quick_add_card"
    # The Quick-Add card comes with the fields and the button it holds.
    assert {"quick_add_card", "quick_add_title", "quick_add_button"} <= set(by_id)


def test_valid_custom_layout_has_no_error():
    assert (
        custom_layout_error([
            {"id": "root", "component": "Column", "children": ["title", "board"]},
            {
                "id": "title",
                "component": "Text",
                "text": "Sprint",
                "variant": "caption",
            },
            {"id": "count", "component": "Text", "text": {"@path": "/kanban/x"}},
        ])
        is None
    )


def test_custom_layout_errors_name_what_the_client_would_refuse():
    unknown_property = custom_layout_error([
        {"id": "root", "component": "Column", "children": [], "gap": 8},
    ])
    assert unknown_property is not None and "gap" in unknown_property

    bad_variant = custom_layout_error([
        {"id": "root", "component": "Text", "text": "Hi", "variant": "h1"},
    ])
    assert bad_variant is not None and "variant" in bad_variant

    # The call is dropped, and the Text is then missing its text.
    only_a_call = custom_layout_error([
        {
            "id": "root",
            "component": "Text",
            "text": {"@call": "formatString", "args": {"value": "${/kanban/a}"}},
        },
    ])
    assert only_a_call is not None and "text" in only_a_call

    no_root = custom_layout_error([{"id": "top", "component": "Column"}])
    assert no_root is not None and "root" in no_root
