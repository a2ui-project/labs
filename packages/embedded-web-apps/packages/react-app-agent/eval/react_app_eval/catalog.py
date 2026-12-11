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

"""Loads the ReactApp catalog, bundled assets, and sample catalogs from PyPI SDKs."""

from __future__ import annotations

import ast
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
import functools
import json
from pathlib import Path
import re
from typing import Any

from a2ui.catalog_transformers import (
    CatalogTransformer,
    ComponentPruningTransformer,
    FunctionPruningTransformer,
)
from a2ui.core import Catalog, CatalogApi, to_protocol_version
from a2ui.core.basic_catalog import BasicCatalog
from a2ui.core.schema import AgentToRendererMessage
from a2ui.inference_formats import to_message_models
from a2ui.parser import normalize_prompt_example_messages
from a2ui.processor import CatalogConfig

__all__ = [
    "AGENT_PACKAGE_ROOT",
    "ASSETS_DIR",
    "CatalogSpec",
    "EVAL_ROOT",
    "REACT_APP_CATALOG_ID",
    "REACT_APP_COMPONENT",
    "canonical_version",
    "component_catalog_id",
    "example_documents",
    "load_catalog",
    "load_sample_catalogs",
    "react_app_catalog",
    "react_app_examples",
    "read_typings",
]

EVAL_ROOT = Path(__file__).resolve().parent.parent
AGENT_PACKAGE_ROOT = EVAL_ROOT.parent
ASSETS_DIR = AGENT_PACKAGE_ROOT / "src" / "assets"

REACT_APP_CATALOG_ID = "https://a2ui.org/labs/embedded_web_app/v1/catalog.json"
REACT_APP_COMPONENT = "EmbeddedWebApp"

_PROTOCOL_VERSION = "1.0"
_TYPINGS_ARRAY_RE = re.compile(
    r"export\s+const\s+A2UI_TYPINGS\s*:\s*string\s*=\s*(\[[\s\S]*?\])\s*\.join\("
)
_BASIC_CATALOG_ALIASES = frozenset({
    "basic",
    "basic:1.0",
    "catalogs/basic/v1/catalog.json",
    "specification/v1_0/catalogs/basic/catalog.json",
})


@dataclass(frozen=True)
class CatalogSpec:
    """One catalog entry from a dataset sample, with optional pruning and examples."""

    path: str
    catalog_id: str | None = None
    allowed_components: tuple[str, ...] | None = None
    allowed_functions: tuple[str, ...] | None = None
    examples: tuple[str, ...] = ()

    @classmethod
    def from_mapping(cls, data: Mapping[str, Any]) -> CatalogSpec:
        raw_components = data.get("allowed_components")
        raw_functions = data.get("allowed_functions")
        return cls(
            path=str(data["path"]),
            catalog_id=data.get("catalog_id"),
            allowed_components=(
                None
                if raw_components is None
                else tuple(str(v) for v in raw_components)
            ),
            allowed_functions=(
                None if raw_functions is None else tuple(str(v) for v in raw_functions)
            ),
            examples=tuple(str(e) for e in data.get("examples") or ()),
        )


@functools.cache
def read_typings() -> str:
    """Extracts the bundled `a2ui` module declarations from `../src/assets/a2ui_typings.ts`."""
    typings_path = ASSETS_DIR / "a2ui_typings.ts"
    text = typings_path.read_text(encoding="utf-8")
    match = _TYPINGS_ARRAY_RE.search(text)
    if match is None:
        raise ValueError(
            f"Could not find A2UI_TYPINGS array literal in {typings_path}."
        )
    lines = ast.literal_eval(match.group(1))
    if not isinstance(lines, list) or not all(isinstance(line, str) for line in lines):
        raise ValueError(
            f"A2UI_TYPINGS in {typings_path} must be an array of string literals."
        )
    return "\n".join(lines) + "\n"


def react_app_catalog() -> CatalogApi:
    """Loads the bundled ReactApp v1.0 catalog from `../src/assets/catalog.json`."""
    raw = json.loads((ASSETS_DIR / "catalog.json").read_text(encoding="utf-8"))
    return Catalog.from_json(raw, protocol_version=_PROTOCOL_VERSION)


def example_documents() -> list[dict[str, Any]]:
    """Loads the bundled example documents (`name`, `description`, `messages`), sorted by name."""
    examples_dir = ASSETS_DIR / "examples"
    paths = sorted(p for p in examples_dir.iterdir() if p.suffix == ".json")
    return [json.loads(p.read_text(encoding="utf-8")) for p in paths]


def react_app_examples() -> list[list[AgentToRendererMessage]]:
    """Returns the bundled ReactApp examples as validated message turns."""
    return [to_message_models(doc["messages"]) for doc in example_documents()]


def _resolve_path(path: str, base_dir: Path) -> Path:
    candidate = Path(path)
    return candidate if candidate.is_absolute() else (base_dir / candidate).resolve()


def _pruning_transformers(spec: CatalogSpec) -> list[CatalogTransformer]:
    transformers: list[CatalogTransformer] = []
    if spec.allowed_components is not None:
        transformers.append(ComponentPruningTransformer(list(spec.allowed_components)))
    if spec.allowed_functions is not None:
        transformers.append(FunctionPruningTransformer(list(spec.allowed_functions)))
    return transformers


def load_catalog(
    spec: CatalogSpec,
    *,
    version: str = _PROTOCOL_VERSION,
    base_dir: Path = EVAL_ROOT,
) -> CatalogApi:
    """Loads one catalog spec, resolving built-in basic catalog aliases via `a2ui-core`."""
    transformers = _pruning_transformers(spec)
    resolved = _resolve_path(spec.path, base_dir)
    if spec.path in _BASIC_CATALOG_ALIASES and not resolved.is_file():
        catalog: CatalogApi = BasicCatalog(version)
        if not transformers:
            return catalog
        return CatalogConfig(
            catalog=catalog, transformers=transformers
        ).transformed_catalog
    return CatalogConfig.from_path(
        str(resolved),
        transformers=transformers,
        protocol_version=version,
        catalog_id=spec.catalog_id,
    ).transformed_catalog


def canonical_version(version: str) -> str:
    """Returns a protocol version in its canonical wire form (e.g. `1.0` or `v0.9`)."""
    try:
        return str(to_protocol_version(version).value)
    except ValueError:
        return version if version.startswith("v") else f"v{version}"


def component_catalog_id(component: Mapping[str, Any]) -> Any:
    """Returns `@catalogId` if present and non-null, else `catalogId`."""
    if "@catalogId" in component and component["@catalogId"] is not None:
        return component["@catalogId"]
    return component.get("catalogId")


def _read_example_messages(path: Path) -> list[dict[str, Any]]:
    data = json.loads(path.read_text(encoding="utf-8"))
    if isinstance(data, dict):
        data = data.get("messages")
    if not isinstance(data, list):
        raise ValueError(
            f"Example file {path} must hold a JSON list of messages or"
            ' {"messages": [...]}.'
        )
    return [dict(m) for m in data]


def _load_examples(
    paths: Sequence[str],
    catalog: CatalogApi,
    version: str,
    base_dir: Path,
) -> list[list[AgentToRendererMessage]]:
    wire_version = canonical_version(version)
    return [
        normalize_prompt_example_messages(
            _read_example_messages(_resolve_path(raw_path, base_dir)),
            version=wire_version,
            default_catalog_id=catalog.catalog_id,
        )
        for raw_path in paths
    ]


def load_sample_catalogs(
    metadata: Mapping[str, Any],
    *,
    version: str = _PROTOCOL_VERSION,
    base_dir: Path = EVAL_ROOT,
) -> tuple[list[CatalogApi], list[list[AgentToRendererMessage]] | None]:
    """Loads the catalogs and optional few-shot examples declared in sample metadata."""
    raw_specs = metadata.get("catalog_specs")
    if raw_specs:
        specs = [CatalogSpec.from_mapping(s) for s in raw_specs]
    elif metadata.get("catalog"):
        specs = [CatalogSpec(path=str(metadata["catalog"]))]
    else:
        specs = [CatalogSpec(path="catalogs/basic/v1/catalog.json")]

    catalogs: list[CatalogApi] = []
    examples: list[list[AgentToRendererMessage]] = []
    for spec in specs:
        catalog = load_catalog(spec, version=version, base_dir=base_dir)
        catalogs.append(catalog)
        if spec.examples:
            examples.extend(_load_examples(spec.examples, catalog, version, base_dir))
    return catalogs, examples or None
