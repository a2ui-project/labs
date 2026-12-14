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

"""Catalog function schemas as TypeScript and generated `a2ui:bindings` declarations."""

from __future__ import annotations

from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass
import json
import re
from typing import Any

from a2ui.core import A2uiCatalogError, CatalogApi

__all__ = [
    "BINDINGS_MODULE",
    "RETURN_TYPES",
    "ReactAppBindings",
    "args_schema",
    "callable_by_default",
    "function_definitions",
    "is_binding_name",
    "react_app_bindings",
    "select_functions",
    "ts_object",
    "ts_type",
]

BINDINGS_MODULE = "a2ui:bindings"

_DYNAMIC_TYPES = {
    "DynamicString": "string",
    "DynamicNumber": "number",
    "DynamicBoolean": "boolean",
    "DynamicStringList": "string[]",
    "DynamicValue": "JsonValue",
}
RETURN_TYPES = {
    "string": "string",
    "number": "number",
    "boolean": "boolean",
    "array": "JsonValue[]",
    "object": "{ [key: string]: JsonValue }",
    "void": "void",
}
_IDENTIFIER_RE = re.compile(r"[A-Za-z_$][A-Za-z0-9_$]*", re.ASCII)
# JavaScript strict-mode reserved words plus eval/arguments, matching app-bridge.
_RESERVED_WORDS = frozenset({
    "arguments",
    "await",
    "break",
    "case",
    "catch",
    "class",
    "const",
    "continue",
    "debugger",
    "default",
    "delete",
    "do",
    "else",
    "enum",
    "eval",
    "export",
    "extends",
    "false",
    "finally",
    "for",
    "function",
    "if",
    "implements",
    "import",
    "in",
    "instanceof",
    "interface",
    "let",
    "new",
    "null",
    "package",
    "private",
    "protected",
    "public",
    "return",
    "static",
    "super",
    "switch",
    "this",
    "throw",
    "true",
    "try",
    "typeof",
    "var",
    "void",
    "while",
    "with",
    "yield",
})


def ts_type(schema: Any) -> str:
    """Writes a JSON schema as a TypeScript type for a function signature."""
    if not isinstance(schema, Mapping):
        return "JsonValue"
    ref = schema.get("$ref")
    if isinstance(ref, str):
        return _DYNAMIC_TYPES.get(ref.rsplit("/", 1)[-1], "JsonValue")
    if "const" in schema:
        return json.dumps(schema["const"])
    if isinstance(schema.get("enum"), list):
        return " | ".join(json.dumps(v) for v in schema["enum"])
    for key in ("oneOf", "anyOf"):
        if isinstance(schema.get(key), list):
            return " | ".join(dict.fromkeys(ts_type(s) for s in schema[key]))
    schema_type = schema.get("type")
    if isinstance(schema_type, list):
        return " | ".join(ts_type({**schema, "type": t}) for t in schema_type)
    if schema_type == "string":
        return "string"
    if schema_type in ("number", "integer"):
        return "number"
    if schema_type == "boolean":
        return "boolean"
    if schema_type == "null":
        return "null"
    if schema_type == "array":
        item = ts_type(schema.get("items"))
        return f"({item})[]" if " " in item else f"{item}[]"
    if schema_type == "object" and isinstance(schema.get("properties"), Mapping):
        return ts_object(schema)
    if schema_type == "object":
        return "{ [key: string]: JsonValue }"
    return "JsonValue"


def ts_object(schema: Mapping[str, Any]) -> str:
    """Writes an object schema with `properties` as a TypeScript object type."""
    properties: Mapping[str, Any] = schema.get("properties") or {}
    required = set(schema.get("required") or [])
    fields = [
        f"{name}{'' if name in required else '?'}: {ts_type(prop)}"
        for name, prop in properties.items()
    ]
    return "{ " + "; ".join(fields) + " }" if fields else "{}"


def args_schema(definition: Mapping[str, Any]) -> Mapping[str, Any] | None:
    """Returns the `args` schema of a catalog function definition, if present."""
    candidates = [definition]
    if isinstance(definition.get("allOf"), list):
        candidates += [s for s in definition["allOf"] if isinstance(s, Mapping)]
    for candidate in candidates:
        props = candidate.get("properties")
        if isinstance(props, Mapping) and isinstance(props.get("args"), Mapping):
            args: Mapping[str, Any] = props["args"]
            return args
    return None


def function_definitions(
    catalogs: Sequence[CatalogApi],
) -> Iterator[tuple[str, Mapping[str, Any]]]:
    """Yields every declared function across `catalogs` with its JSON definition."""
    for catalog in catalogs:
        functions = catalog.to_json().get("functions") or {}
        if isinstance(functions, Mapping):
            entries = list(functions.items())
        else:
            entries = [(f.get("name"), f) for f in functions if isinstance(f, Mapping)]
        for name, definition in entries:
            if isinstance(name, str) and isinstance(definition, Mapping):
                yield name, definition


def callable_by_default(definition: Mapping[str, Any]) -> bool:
    """Whether an app can call a function without special caller or activation rules."""
    return (
        definition.get("allowedCallers") != "agentOnly"
        and not definition.get("requiresUserActivation")
        and definition.get("returnType") != "validationResult"
    )


def select_functions(
    catalogs: Sequence[CatalogApi], functions: Sequence[str] | None
) -> tuple[dict[str, Mapping[str, Any]], list[str]]:
    """Collects declared function definitions and returns the selected sorted names."""
    definitions: dict[str, Mapping[str, Any]] = {}
    for name, definition in function_definitions(catalogs):
        definitions.setdefault(name, definition)
    if functions is None:
        names = [n for n, d in definitions.items() if callable_by_default(d)]
    else:
        unknown = [n for n in functions if n not in definitions]
        if unknown:
            raise A2uiCatalogError(
                f"No catalog declares the functions {unknown}. Declared functions:"
                f" {sorted(definitions)}."
            )
        names = list(functions)
    return definitions, sorted(set(names))


def is_binding_name(name: str) -> bool:
    """Whether `name` can be exported from `a2ui:bindings`."""
    return _IDENTIFIER_RE.fullmatch(name) is not None and name not in _RESERVED_WORDS


@dataclass(frozen=True)
class ReactAppBindings:
    """Generated `a2ui:bindings` module names and TypeScript declarations."""

    names: tuple[str, ...]
    declarations: str


def _jsdoc(definition: Mapping[str, Any]) -> list[str]:
    lines: list[str] = []
    description = definition.get("description")
    if isinstance(description, str) and description.strip():
        lines += description.strip().splitlines()
    args = args_schema(definition)
    properties = args.get("properties") if args is not None else None
    if isinstance(properties, Mapping):
        for arg_name, schema in properties.items():
            text = schema.get("description") if isinstance(schema, Mapping) else None
            if isinstance(text, str) and text.strip():
                lines.append(f"@param args.{arg_name} {text.strip().splitlines()[0]}")
    if not lines:
        return []
    return ["  /**", *(f"   * {line}".rstrip() for line in lines), "   */"]


def react_app_bindings(
    catalogs: Sequence[CatalogApi],
    functions: Sequence[str] | None = None,
) -> ReactAppBindings:
    """Generates `declare module 'a2ui:bindings'` TypeScript declarations for `catalogs`."""
    definitions, selected = select_functions(catalogs, functions)
    names = [n for n in selected if is_binding_name(n)]
    body: list[str] = [
        f"declare module '{BINDINGS_MODULE}' {{",
        "  import type { CallFunctionOptions, JsonValue } from 'a2ui';",
    ]
    for name in names:
        definition = definitions[name]
        args = args_schema(definition)
        has_properties = (
            args is not None
            and isinstance(args.get("properties"), Mapping)
            and bool(args["properties"])
        )
        args_type = ts_object(args) if has_properties and args is not None else "{}"
        required = args.get("required") if args is not None else None
        optional = "" if isinstance(required, list) and required else "?"
        return_type = RETURN_TYPES.get(str(definition.get("returnType")), "JsonValue")
        body += [
            "",
            *_jsdoc(definition),
            (
                f"  export function {name}(args{optional}: {args_type}, options?:"
                f" CallFunctionOptions): Promise<{return_type}>;"
            ),
        ]
    body.append("}")
    return ReactAppBindings(names=tuple(names), declarations="\n".join(body) + "\n")
