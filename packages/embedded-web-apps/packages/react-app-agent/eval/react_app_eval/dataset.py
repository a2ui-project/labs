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

"""Loads and validates ReactApp and Express multi-line YAML datasets as Inspect samples.

Each dataset item follows the A2UI evaluation dataset schema plus an `expect`
block read by this package's scorers:

```yaml
expect:
  paths: [/loan/rate]          # the ReactApp must read or write each path
  functions: [formatCurrency]  # the ReactApp must call each function
  literals: ["const re = ..."] # each string must appear verbatim in the payload
  multiline: true              # the payload must hold a multi-line value
  allow_color_literals: true   # the app may hard-code colors (a color picker)
```
"""

from __future__ import annotations

from collections.abc import Sequence
import json
from pathlib import Path
from typing import Any

from inspect_ai.dataset import MemoryDataset, Sample
from inspect_ai.model import (
    ChatMessage,
    ChatMessageAssistant,
    ChatMessageSystem,
    ChatMessageTool,
    ChatMessageUser,
)
from inspect_ai.tool import ToolCall
import jsonschema
import yaml

from .catalog import EVAL_ROOT

__all__ = [
    "DATASETS_DIR",
    "DEFAULT_ROLE_DESCRIPTION",
    "DEFAULT_WORKFLOW_DESCRIPTION",
    "EXPECT_KEY",
    "load_dataset",
]

DATASETS_DIR = EVAL_ROOT / "datasets"
EXPECT_KEY = "expect"

DEFAULT_CATALOG_PATH = "catalogs/basic/v1/catalog.json"
DEFAULT_ROLE_DESCRIPTION = (
    "You are an AI assistant. Based on the following request, generate a user"
    " interface."
)
DEFAULT_WORKFLOW_DESCRIPTION = """
Additional Rules:
1. Construct the user interface on surfaceId 'main'.
2. If components are defined, ensure there is one root component with id: 'root'.
3. Always wrap every A2UI block in both the literal opening <a2ui> tag and closing </a2ui> tag. Do NOT wrap the tags in backticks or replace the opening <a2ui> tag with a markdown code fence (such as ```a2ui).
"""

_DATASET_SCHEMA: dict[str, Any] = {
    "type": "array",
    "items": {
        "type": "object",
        "properties": {
            "name": {"type": "string"},
            "dataset": {"type": "string"},
            "description": {"type": "string"},
            "catalog": {"type": "string"},
            "catalogs": {
                "type": "array",
                "minItems": 1,
                "items": {
                    "type": "object",
                    "properties": {
                        "path": {"type": "string"},
                        "catalog_id": {"type": "string"},
                        "allowed_components": {
                            "type": "array",
                            "items": {"type": "string"},
                        },
                        "allowed_functions": {
                            "type": "array",
                            "items": {"type": "string"},
                        },
                        "examples": {"type": "array", "items": {"type": "string"}},
                    },
                    "required": ["path"],
                    "additionalProperties": False,
                },
            },
            "examples": {"type": "array", "items": {"type": "string"}},
            "allowed_messages": {
                "type": "array",
                "items": {
                    "type": "string",
                    "enum": [
                        "createSurface",
                        "updateComponents",
                        "updateDataModel",
                        "deleteSurface",
                    ],
                },
            },
            "initial_state": {"type": "array", "items": {"type": "object"}},
            "stream_chunk_size": {"type": "integer", "minimum": 1},
            "tags": {"type": "array", "items": {"type": "string"}},
            "assertions": {
                "type": "object",
                "properties": {
                    "required_components": {
                        "type": "array",
                        "items": {"type": "string"},
                    },
                    "forbidden_components": {
                        "type": "array",
                        "items": {"type": "string"},
                    },
                    "required_bindings": {"type": "array", "items": {"type": "string"}},
                    "required_actions": {"type": "array", "items": {"type": "string"}},
                    "message_types": {
                        "type": "array",
                        "items": {
                            "type": "string",
                            "enum": [
                                "createSurface",
                                "updateComponents",
                                "updateDataModel",
                                "deleteSurface",
                            ],
                        },
                    },
                    "catalog_ids": {"type": "array", "items": {"type": "string"}},
                },
                "additionalProperties": False,
            },
            "expect": {
                "type": "object",
                "properties": {
                    "paths": {"type": "array", "items": {"type": "string"}},
                    "functions": {"type": "array", "items": {"type": "string"}},
                    "literals": {"type": "array", "items": {"type": "string"}},
                    "multiline": {"type": "boolean"},
                    "allow_color_literals": {"type": "boolean"},
                },
                "additionalProperties": False,
            },
            "messages": {
                "type": "array",
                "items": {
                    "oneOf": [
                        {
                            "type": "object",
                            "properties": {
                                "role": {"const": "user"},
                                "content": {"type": "string"},
                            },
                            "required": ["role", "content"],
                            "additionalProperties": False,
                        },
                        {
                            "type": "object",
                            "properties": {
                                "role": {"const": "assistant"},
                                "content": {"type": "string"},
                                "tool_calls": {
                                    "type": "array",
                                    "items": {
                                        "type": "object",
                                        "properties": {
                                            "id": {"type": "string"},
                                            "type": {"const": "function"},
                                            "function": {"type": "string"},
                                            "arguments": {"type": "object"},
                                        },
                                        "required": ["id", "function", "arguments"],
                                        "additionalProperties": False,
                                    },
                                },
                            },
                            "required": ["role"],
                            "additionalProperties": False,
                        },
                        {
                            "type": "object",
                            "properties": {
                                "role": {"const": "tool"},
                                "content": {"type": "string"},
                                "tool_call_id": {"type": "string"},
                                "function": {"type": "string"},
                            },
                            "required": ["role", "content", "tool_call_id"],
                            "additionalProperties": False,
                        },
                        {
                            "type": "object",
                            "properties": {
                                "role": {"const": "system"},
                                "content": {"type": "string"},
                            },
                            "required": ["role", "content"],
                            "additionalProperties": False,
                        },
                    ]
                },
            },
            "promptText": {"type": "string"},
            "target": {"type": "string"},
            "system_prompt": {"type": "string"},
            "protocol_role": {"type": "string"},
            "role_description": {"type": "string"},
            "generation_rules": {"type": "string"},
            "workflow_description": {"type": "string"},
            "allowed_surface_ids": {"type": "array", "items": {"type": "string"}},
        },
        "required": ["name", "description"],
        "allOf": [
            {"anyOf": [{"required": ["catalog"]}, {"required": ["catalogs"]}]},
            {"anyOf": [{"required": ["messages"]}, {"required": ["promptText"]}]},
        ],
        "additionalProperties": False,
    },
}


def _split_names(value: str | Sequence[str] | None) -> list[str] | None:
    if not value:
        return None
    if isinstance(value, str):
        return [v.strip() for v in value.split(",") if v.strip()]
    return list(value)


def _interpolate_version(path: str, version: str | None) -> str:
    if version:
        bare = version.lstrip("vV")
        return path.replace("{version}", "v" + bare.replace(".", "_"))
    return path


def _normalize_catalog_specs(
    item: dict[str, Any], version: str | None
) -> list[dict[str, Any]]:
    raw_specs = item.get("catalogs")
    if not raw_specs:
        raw_specs = [{
            "path": item.get("catalog") or DEFAULT_CATALOG_PATH,
            "examples": item.get("examples") or [],
        }]
    return [
        {
            "path": _interpolate_version(raw["path"], version),
            "catalog_id": raw.get("catalog_id"),
            "allowed_components": raw.get("allowed_components"),
            "allowed_functions": raw.get("allowed_functions"),
            "examples": [
                _interpolate_version(e, version) for e in raw.get("examples") or []
            ],
        }
        for raw in raw_specs
    ]


def _parse_tool_calls(
    raw_tool_calls: list[dict[str, Any]] | None,
) -> list[ToolCall] | None:
    if not raw_tool_calls:
        return None
    parsed: list[ToolCall] = []
    for tc in raw_tool_calls:
        func_name = str(tc.get("function") or "")
        func_args = tc.get("arguments", {})
        if isinstance(func_args, str):
            try:
                func_args = json.loads(func_args)
            except (json.JSONDecodeError, TypeError):
                pass
        parsed.append(
            ToolCall(
                id=str(tc.get("id", "")),
                function=func_name,
                arguments=func_args,
                type=tc.get("type", "function"),
            )
        )
    return parsed


def _parse_messages(item: dict[str, Any]) -> list[ChatMessage]:
    messages_raw = item.get("messages")
    if not messages_raw:
        if "promptText" in item:
            return [ChatMessageUser(content=item["promptText"])]
        raise ValueError(
            f"Sample {item.get('name')} must specify 'messages' or 'promptText'."
        )
    parsed: list[ChatMessage] = []
    call_id_to_func: dict[str, str] = {}
    for message in messages_raw:
        role = message.get("role", "user")
        content = message.get("content", "")
        if role == "user":
            parsed.append(ChatMessageUser(content=content))
        elif role == "assistant":
            tool_calls = _parse_tool_calls(message.get("tool_calls"))
            for tc in tool_calls or ():
                if tc.id and tc.function:
                    call_id_to_func[tc.id] = tc.function
            parsed.append(ChatMessageAssistant(content=content, tool_calls=tool_calls))
        elif role == "tool":
            call_id = message.get("tool_call_id", "")
            func_name = (
                message.get("function")
                or message.get("name")
                or call_id_to_func.get(call_id, "tool_response")
            )
            parsed.append(
                ChatMessageTool(
                    content=content,
                    tool_call_id=call_id,
                    function=func_name,
                )
            )
        elif role == "system":
            parsed.append(ChatMessageSystem(content=content))
        else:
            parsed.append(ChatMessageUser(content=content))
    return parsed


def load_dataset(
    name: str,
    *,
    version: str = "1.0",
    format_name: str = "express",
    tags: str | Sequence[str] | None = None,
    datasets_dir: Path = DATASETS_DIR,
) -> MemoryDataset:
    """Loads `<datasets_dir>/<name>.yaml` and validates each item into Inspect samples."""
    del format_name  # Retained for caller compatibility; this suite targets Express.
    path = datasets_dir / f"{name}.yaml"
    if not path.is_file():
        raise FileNotFoundError(f"Dataset file not found: {path}")
    items: list[dict[str, Any]] = yaml.safe_load(path.read_text(encoding="utf-8")) or []
    jsonschema.validate(instance=items, schema=_DATASET_SCHEMA)

    filter_tags = _split_names(tags)
    samples: list[Sample] = []
    for item in items:
        item_tags = list(item.get("tags") or [])
        if filter_tags and not (set(item_tags) & set(filter_tags)):
            continue
        dataset_name = item.get("dataset") or path.stem
        catalog_specs = _normalize_catalog_specs(item, version)
        protocol_role = (
            item.get("protocol_role")
            or item.get("role_description")
            or DEFAULT_ROLE_DESCRIPTION
        )
        generation_rules = (
            item.get("generation_rules")
            or item.get("workflow_description")
            or DEFAULT_WORKFLOW_DESCRIPTION
        )
        sample_id = (
            f"{dataset_name}_{item['name']}" if item.get("name") else str(len(samples))
        )
        samples.append(
            Sample(
                id=sample_id,
                input=_parse_messages(item),
                target=item.get("target") or item["description"],
                metadata={
                    "name": item.get("name"),
                    "dataset": dataset_name,
                    "description": item["description"],
                    "catalog": catalog_specs[0]["path"],
                    "catalog_specs": catalog_specs,
                    "system_prompt": item.get("system_prompt", ""),
                    "protocol_role": protocol_role,
                    "generation_rules": generation_rules,
                    "role_description": protocol_role,
                    "workflow_description": generation_rules,
                    "allowed_surface_ids": item.get("allowed_surface_ids") or ["main"],
                    "version": version,
                    "allowed_messages": item.get("allowed_messages"),
                    "initial_state": item.get("initial_state"),
                    "stream_chunk_size": item.get("stream_chunk_size"),
                    "tags": item_tags,
                    "assertions": item.get("assertions") or {},
                    EXPECT_KEY: item.get(EXPECT_KEY) or {},
                },
            )
        )
    return MemoryDataset(samples=samples)
