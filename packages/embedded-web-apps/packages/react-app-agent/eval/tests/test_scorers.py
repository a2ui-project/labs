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

"""Unit tests for source facts, dataset loading, and the ReactApp/Express scorers."""

from __future__ import annotations

import asyncio
from collections.abc import Callable
import copy
import json
from pathlib import Path
from typing import Any

from inspect_ai.model import ChatMessageAssistant, ChatMessageUser, ModelName
from inspect_ai.scorer import Target
from inspect_ai.solver import TaskState
import jsonschema
import pytest

from react_app_eval import (
    REACT_APP_CATALOG_ID,
    CompileDiagnostic,
    CompileResult,
    express_multiline_scorer,
    iter_react_apps,
    load_dataset,
    parse_and_validate_express,
    path_covered,
    react_app_scorer,
    sample_catalogs,
    source_facts,
)

_ASSETS = Path(__file__).resolve().parents[2] / "src" / "assets"
_LOAN = json.loads(
    (_ASSETS / "examples" / "loan_explorer.json").read_text(encoding="utf-8")
)


class _StubCompiler:

    def __init__(self, fn: Callable[[str, str | None], CompileResult]) -> None:
        self._fn = fn
        self.calls: list[tuple[str, str | None]] = []

    def compile(
        self,
        source: str,
        *,
        bindings: str | None = None,
        skip_type_check: bool = False,
    ) -> CompileResult:
        del skip_type_check
        self.calls.append((source, bindings))
        return self._fn(source, bindings)


def _ok_compiler() -> _StubCompiler:
    return _StubCompiler(
        lambda source, _b: CompileResult(
            ok=True, compiled=f"/* compiled */\n{source}", round_trip_ms=4
        )
    )


def _loan_source() -> str:
    return str(next(iter_react_apps(_LOAN["messages"]))["source"])


def _state(metadata: dict[str, Any], raw: str = "") -> TaskState:
    return TaskState(
        model=ModelName("google/test"),
        sample_id="s",
        epoch=1,
        input=[ChatMessageUser(content="hi")],
        messages=[ChatMessageUser(content="hi"), ChatMessageAssistant(content=raw)],
        metadata=metadata,
    )


def test_source_facts_of_the_loan_example() -> None:
    facts = source_facts(_loan_source())

    assert facts.read_paths == {
        "/loan/principal",
        "/loan/rate",
        "/loan/annualPayment",
        "/loan/selectedYear",
    }
    assert facts.written_paths == {"/loan/selectedYearSummary", "/loan/selectedYear"}
    assert facts.functions == {"formatCurrency"}
    assert {"Card", "Stack", "Text", "VegaChart"} <= facts.primitives
    assert facts.uses_theme and facts.themed
    assert facts.hard_coded_colors == 0


def test_source_facts_count_bindings_calls() -> None:
    facts = source_facts(
        'import { estimateTravelTime as eta, querySales } from "a2ui:bindings";\n'
        "eta({ stops });\n"
    )

    assert facts.functions == {"estimateTravelTime"}
    assert facts.bound_functions == {"estimateTravelTime", "querySales"}


def test_source_facts_count_color_literals_and_function_hooks() -> None:
    facts = source_facts(
        'import { useFunction } from "a2ui";\n'
        'const s = { color: "#ff0000", background: "rgb(1, 2, 3)" };\n'
        'const { data } = useFunction<number>("estimateTravelTime", { stops });\n'
    )

    assert facts.hard_coded_colors == 2
    assert facts.functions == {"estimateTravelTime"}
    assert not facts.themed


def test_path_covered_accepts_parents() -> None:
    assert path_covered("/loan/rate", {"/loan"})
    assert path_covered("/loan/rate", {"/loan/rate"})
    assert not path_covered("/loan/rate", {"/loans"})


@pytest.mark.parametrize(
    ("name", "expected_count"),
    [("react_app_v1_0", 15), ("express_multiline_v1_0", 8)],
)
def test_datasets_load_with_expectations_and_valid_catalogs(
    name: str, expected_count: int
) -> None:
    dataset = load_dataset(name)

    assert len(dataset) == expected_count
    for sample in dataset:
        assert sample.metadata is not None
        assert isinstance(sample.metadata["expect"], dict)
        assert sample.metadata["tags"]
        catalogs = sample_catalogs(sample.metadata, version="1.0")
        assert catalogs


def test_dataset_tag_filter_and_verbatim_multiline_literals() -> None:
    filtered = load_dataset("react_app_v1_0", tags="use_case_loan")
    assert len(filtered) == 3

    multiline = load_dataset("express_multiline_v1_0")
    by_name = {s.metadata["name"]: s for s in multiline if s.metadata is not None}
    regex_sample = by_name["regex_validation_check"]
    assert regex_sample.metadata is not None
    assert regex_sample.metadata["expect"]["literals"] == [r"^\d{5}(-\d{4})?$"]


def test_react_app_scorer_passes_the_loan_example() -> None:
    state = _state({
        "compiled_messages": _LOAN["messages"],
        "expect": {
            "paths": ["/loan/rate", "/loan/selectedYear"],
            "functions": ["formatCurrency"],
        },
    })

    score = asyncio.run(react_app_scorer(_ok_compiler)(state, Target("")))

    assert score is not None and isinstance(score.value, dict)
    assert score.value["all"] == 1.0, score.explanation
    assert score.value["typechecks"] == 1.0
    assert state.metadata["react_app_check"]["apps"] == 1


def test_react_app_scorer_reports_each_failure() -> None:
    messages = copy.deepcopy(_LOAN["messages"])
    for component in messages[2]["updateComponents"]["components"]:
        if component["component"] == "EmbeddedWebApp":
            component["source"] = (
                'import _ from "lodash";\n'
                "export default function App() {\n"
                '  return <div style={{ color: "#123456" }}>hi</div>;\n'
                "}\n"
            )
    compiler = _StubCompiler(
        lambda source, _b: CompileResult(
            ok=False,
            compiled=f"/* js */ {source}",
            diagnostics=(
                CompileDiagnostic(
                    phase="type",
                    message="Cannot find module 'lodash'.",
                    line=1,
                    column=15,
                    code=2307,
                ),
            ),
        )
    )
    state = _state({
        "compiled_messages": messages,
        "expect": {"paths": ["/loan/rate"], "functions": ["formatCurrency"]},
    })

    score = asyncio.run(react_app_scorer(lambda: compiler)(state, Target("")))

    assert score is not None and isinstance(score.value, dict)
    assert score.value["compiles"] == 1.0
    assert score.value["typechecks"] == 0.0
    assert score.value["paths"] == 0.0
    assert score.value["functions"] == 0.0
    assert score.value["imports"] == 0.0
    assert score.value["styling"] == 0.0
    assert score.value["all"] == 0.0
    explanation = score.explanation or ""
    assert "lodash" in explanation
    assert "no primitives, theme or var(--a2ui-*), 1 color literal(s)" in explanation


def test_react_app_scorer_reports_transpile_failure_and_allows_color_picker() -> None:
    messages = copy.deepcopy(_LOAN["messages"])
    for component in messages[2]["updateComponents"]["components"]:
        if component["component"] == "EmbeddedWebApp":
            component["source"] = (
                'import { Card, useData } from "a2ui";\n'
                "export default function App() {\n"
                '  const [c] = useData("/brand/accent", "#ff00aa");\n'
                "  return <Card>{c}</Card>;\n"
                "}\n"
            )
    broken_compiler = _StubCompiler(
        lambda _s, _b: CompileResult(
            ok=False,
            compiled=None,
            diagnostics=(
                CompileDiagnostic(
                    phase="transpile", message="Unexpected token", line=3, column=1
                ),
            ),
        )
    )
    state = _state({
        "compiled_messages": messages,
        "expect": {"paths": ["/brand/accent"], "allow_color_literals": True},
    })

    score = asyncio.run(react_app_scorer(lambda: broken_compiler)(state, Target("")))

    assert score is not None and isinstance(score.value, dict)
    assert score.value["compiles"] == 0.0
    assert score.value["styling"] == 1.0
    assert score.value["all"] == 0.0
    assert "Sucrase: Unexpected token" in (score.explanation or "")


def test_react_app_scorer_without_payload() -> None:
    score = asyncio.run(react_app_scorer(_ok_compiler)(_state({}), Target("")))

    assert score is not None and isinstance(score.value, dict)
    assert set(score.value.values()) == {0.0}


def test_express_scorer_checks_raw_strings_literals_and_round_trip() -> None:
    code = 'const s = `a ${b}`;\nconsole.log("x\\n");\nexport {s};'
    compiled = [{
        "version": "1.0",
        "createSurface": {
            "surfaceId": "main",
            "catalogId": (
                "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"
            ),
            "components": [{"id": "root", "component": "Text", "text": code}],
        },
    }]
    metadata = {
        "compiled_messages": compiled,
        "catalog": "catalogs/basic/v1/catalog.json",
        "catalog_specs": [{"path": "catalogs/basic/v1/catalog.json"}],
        "expect": {"multiline": True, "literals": ['console.log("x\\n");']},
    }
    raw_ok = f'<a2ui>\nroot = Text(r"""{code}""")\n</a2ui>'
    raw_escaped = (
        '<a2ui>\nroot = Text("""const s = `a'
        ' ${b}`;\\nconsole.log(\\"x\\\\n\\");""")\n</a2ui>'
    )

    good = asyncio.run(express_multiline_scorer()(_state(metadata, raw_ok), Target("")))
    escaped = asyncio.run(
        express_multiline_scorer()(_state(metadata, raw_escaped), Target(""))
    )

    assert good is not None and isinstance(good.value, dict)
    assert good.value == {
        "parses": 1.0,
        "raw_strings": 1.0,
        "literals": 1.0,
        "roundtrip": 1.0,
        "all": 1.0,
    }, good.explanation
    assert escaped is not None and isinstance(escaped.value, dict)
    assert escaped.value["raw_strings"] == 0.0
    assert escaped.value["all"] == 0.0


def test_express_scorer_without_payload() -> None:
    score = asyncio.run(express_multiline_scorer()(_state({}), Target("")))
    assert score is not None and isinstance(score.value, dict)
    assert set(score.value.values()) == {0.0}


def test_react_app_scorer_does_not_count_unused_bindings_import() -> None:
    source = (
        'import { Card, useData } from "a2ui";\n'
        'import { querySales } from "a2ui:bindings";\n'
        "export default function App() {\n"
        '  const [r] = useData("/sales/region", "EMEA");\n'
        "  return <Card>{r}</Card>;\n"
        "}\n"
    )
    state = _state({
        "compiled_messages": [{
            "version": "1.0",
            "createSurface": {
                "surfaceId": "main",
                "catalogId": REACT_APP_CATALOG_ID,
                "components": [{
                    "id": "root",
                    "component": "EmbeddedWebApp",
                    "source": source,
                }],
            },
        }],
        "expect": {"paths": ["/sales/region"], "functions": ["querySales"]},
    })

    score = asyncio.run(react_app_scorer(_ok_compiler)(state, Target("")))
    assert score is not None and isinstance(score.value, dict)
    assert score.value["functions"] == 0.0
    assert score.value["all"] == 0.0


def test_react_app_scorer_skips_non_react_app_and_foreign_catalog_surfaces() -> None:
    basic_only = _state({
        "compiled_messages": [{
            "version": "1.0",
            "createSurface": {
                "surfaceId": "main",
                "catalogId": (
                    "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"
                ),
                "components": [{"id": "root", "component": "Text", "text": "hello"}],
            },
        }]
    })
    score = asyncio.run(react_app_scorer(_ok_compiler)(basic_only, Target("")))
    assert score is not None and isinstance(score.value, dict)
    assert score.value["present"] == 0.0
    assert "no ReactApp component" in (score.explanation or "")

    foreign_surface = [{
        "version": "1.0",
        "createSurface": {
            "surfaceId": "other",
            "catalogId": "https://example.com/custom/catalog.json",
            "components": [{
                "id": "root",
                "component": "EmbeddedWebApp",
                "source": "export default function App() { return <div />; }",
            }],
        },
    }]
    assert list(iter_react_apps(foreign_surface)) == []


def test_express_scorer_ignores_server_compiled_js_on_react_app() -> None:
    source = (
        'import { Button, useData } from "a2ui";\nexport default function App() {\n '
        ' const [n, setN] = useData("/counter/value", 0);\n  return <Button'
        ' title={"Click to add\\none"} onClick={() => setN(n + 1)}>{n}</Button>;\n}\n'
    )
    raw = f'<a2ui>\nroot = EmbeddedWebApp(source=r"""{source}""")\n</a2ui>'
    catalog_specs = [
        {"path": "catalogs/basic/v1/catalog.json"},
        {"path": "../src/assets/catalog.json"},
    ]
    catalogs = sample_catalogs({"catalog_specs": catalog_specs})
    compiled = parse_and_validate_express(catalogs, raw).compiled_jsons
    # Simulate server compilation adding multi-line JS to the ReactApp component.
    compiled[0]["createSurface"]["components"][0][
        "compiled"
    ] = "line1;\nline2;\nline3;\nexport default function App() {}"
    metadata = {
        "compiled_messages": compiled,
        "catalog_specs": catalog_specs,
        "expect": {"multiline": True, "literals": [r"Click to add\none"]},
    }

    score = asyncio.run(express_multiline_scorer()(_state(metadata, raw), Target("")))
    assert score is not None and isinstance(score.value, dict)
    assert score.value["raw_strings"] == 1.0, score.explanation
    assert score.value["all"] == 1.0, score.explanation


def test_express_scorer_edge_cases_literals_multiline_quotes_and_roundtrip_error() -> (
    None
):
    quote_ending = 'Line 1\nLine 2\nAs our lead put it: "Just ship it"'
    compiled = [{
        "version": "1.0",
        "createSurface": {
            "surfaceId": "main",
            "catalogId": (
                "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"
            ),
            "components": [{"id": "root", "component": "Text", "text": quote_ending}],
        },
    }]
    metadata = {
        "compiled_messages": compiled,
        "catalog": "catalogs/basic/v1/catalog.json",
        "expect": {"multiline": True, "literals": ['"Just ship it"']},
    }
    # Value ends with `"`, so raw string is not required.
    score = asyncio.run(
        express_multiline_scorer()(_state(metadata, "<a2ui>...</a2ui>"), Target(""))
    )
    assert score is not None and isinstance(score.value, dict)
    assert score.value["raw_strings"] == 1.0
    assert score.value["literals"] == 1.0
    assert score.value["all"] == 1.0

    # Single-line payload with multiline=True and missing literal fails both checks.
    single_line = [{
        "version": "1.0",
        "createSurface": {
            "surfaceId": "main",
            "catalogId": (
                "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"
            ),
            "components": [{"id": "root", "component": "Text", "text": "one line"}],
        },
    }]
    bad_meta = {
        "compiled_messages": single_line,
        "catalog": "catalogs/basic/v1/catalog.json",
        "expect": {"multiline": True, "literals": ["MISSING_LITERAL"]},
    }
    bad = asyncio.run(express_multiline_scorer()(_state(bad_meta, ""), Target("")))
    assert bad is not None and isinstance(bad.value, dict)
    assert bad.value["raw_strings"] == 0.0
    assert bad.value["literals"] == 0.0
    assert bad.value["all"] == 0.0

    # Invalid message shape triggers roundtrip failure cleanly without crashing.
    invalid_rt = _state({
        "compiled_messages": [{"version": "1.0", "bogus": {}}],
        "catalog": "catalogs/basic/v1/catalog.json",
        "expect": {},
    })
    rt_score = asyncio.run(express_multiline_scorer()(invalid_rt, Target("")))
    assert rt_score is not None and isinstance(rt_score.value, dict)
    assert rt_score.value["roundtrip"] == 0.0
    assert rt_score.value["all"] == 0.0


def test_dataset_validation_errors_missing_file_and_prompt_text(
    tmp_path: Path,
) -> None:
    with pytest.raises(FileNotFoundError):
        load_dataset("does_not_exist", datasets_dir=tmp_path)

    bad_yaml = tmp_path / "bad.yaml"
    bad_yaml.write_text("- name: incomplete\n", encoding="utf-8")
    with pytest.raises(jsonschema.ValidationError):
        load_dataset("bad", datasets_dir=tmp_path)

    prompt_text_yaml = tmp_path / "legacy.yaml"
    prompt_text_yaml.write_text(
        "- name: p1\n"
        "  description: Legacy promptText sample\n"
        "  catalog: catalogs/basic/v1/catalog.json\n"
        "  promptText: Show a greeting\n",
        encoding="utf-8",
    )
    ds = load_dataset("legacy", datasets_dir=tmp_path)
    assert len(ds) == 1
    assert isinstance(ds[0].input, list)
    assert ds[0].input[0].text == "Show a greeting"
