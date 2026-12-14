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

"""Unit tests for ReactApp catalog assets, checks, bindings, prompt, compiler, and repair."""

from __future__ import annotations

import asyncio

from a2ui.core import A2uiCatalogError
from a2ui.core.basic_catalog import BasicCatalog
from a2ui.inference_formats import to_message_dicts, to_message_models
import pytest

from react_app_eval import (
    REACT_APP_CATALOG_ID,
    CompileDiagnostic,
    CompileResult,
    ReactAppTransformer,
    ReactAppValidationError,
    check_react_app,
    compile_and_repair,
    extract_source,
    fill_allowlists,
    react_app_bindings,
    react_app_catalog,
    react_app_examples,
    react_app_prompt,
    read_typings,
    repair_react_app,
    sample_catalogs,
)


class _MapCompiler:

    def __init__(self, responses: dict[str, CompileResult]) -> None:
        self._responses = responses

    def compile(
        self,
        source: str,
        *,
        bindings: str | None = None,
        skip_type_check: bool = False,
    ) -> CompileResult:
        del bindings, skip_type_check
        for needle, result in self._responses.items():
            if needle in source:
                return result
        return CompileResult(ok=True, compiled=f"/* ok */ {source}", round_trip_ms=2)


def test_bundled_assets_load_from_parent_package() -> None:
    typings = read_typings()
    assert "declare module 'a2ui'" in typings
    assert "export function useData" in typings

    catalog = react_app_catalog()
    assert catalog.catalog_id == REACT_APP_CATALOG_ID
    assert "EmbeddedWebApp" in catalog.to_json()["components"]

    examples = react_app_examples()
    assert len(examples) == 2


def test_react_app_bindings_and_prompt_generation() -> None:
    catalogs = sample_catalogs({
        "catalog_specs": [
            {"path": "catalogs/basic/v1/catalog.json"},
            {"path": "../src/assets/catalog.json"},
            {"path": "catalogs/agent_functions.json"},
        ]
    })
    bindings = react_app_bindings(catalogs)

    assert "formatCurrency" in bindings.names
    assert "estimateTravelTime" in bindings.names
    assert "querySales" in bindings.names
    assert "declare module 'a2ui:bindings'" in bindings.declarations
    assert "export function querySales(" in bindings.declarations

    prompt = react_app_prompt(catalogs, bindings=bindings)
    assert "declare module 'a2ui'" in prompt
    assert "### Typed functions: `a2ui:bindings`" in prompt
    assert "### Example: Loan amortization explorer" in prompt
    assert 'source=r"""' in prompt
    assert "<a2ui>" in prompt


def test_check_react_app_catches_structural_violations() -> None:
    component = {
        "id": "bad",
        "component": "EmbeddedWebApp",
        "height": -10,
        "compiled": "console.log(1)",
        "source": (
            'import { useEffect } from "react";\n'
            'import { callFunction, useData } from "a2ui";\n'
            "export default function App() {\n"
            "  useEffect(() => {\n"
            '    useData("/x", 0);\n'
            '    fetch("https://example.com");\n'
            '    callFunction("setData", {});\n'
            '    callFunction("unknownFn", {});\n'
            "  }, []);\n"
            "  return <div />;\n"
            "}\n"
        ),
    }

    diagnostics = check_react_app(component, functions={"formatCurrency"})
    codes = {d.code for d in diagnostics}

    assert {
        "forbidden_api",
        "misplaced_hook",
        "unknown_function",
        "missing_allowlist",
        "compiled_set",
        "invalid_height",
    } <= codes


def test_fill_allowlists_and_transformer_process() -> None:
    messages = to_message_models([{
        "version": "1.0",
        "createSurface": {
            "surfaceId": "s1",
            "catalogId": (
                "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"
            ),
            "components": [{
                "id": "root",
                "component": "EmbeddedWebApp",
                "catalogId": REACT_APP_CATALOG_ID,
                "compiled": "injected()",
                "source": (
                    "import { Button, callFunction, dispatchAction, useData } from"
                    ' "a2ui";\nexport default function App() {\n  const [v] ='
                    ' useData("/a/b", 1);\n  return <Button onClick={() => {'
                    ' callFunction("formatCurrency", { value: v, currency: "USD" });'
                    ' dispatchAction("go", {}); }}>Go</Button>;\n}\n'
                ),
            }],
        },
    }])

    compiler = _MapCompiler({})
    transformer = ReactAppTransformer(on_error="raise", compiler=compiler)
    transformer.transform_catalogs([BasicCatalog("1.0")])
    out = transformer.transform_to_transport(messages)

    dumped = to_message_dicts(out)[0]["createSurface"]["components"][0]
    assert dumped["dataPaths"] == ["/a/b"]
    assert dumped["functions"] == ["formatCurrency"]
    assert dumped["actions"] == ["go"]
    assert dumped["compiled"].startswith("/* ok */")

    # Calling fill_allowlists when already present returns unchanged dict.
    assert fill_allowlists(dumped) is dumped


def test_transformer_raises_on_actionable_errors_but_tolerates_unavailable_compiler() -> (
    None
):
    class _BrokenCompiler:

        def compile(
            self,
            source: str,
            *,
            bindings: str | None = None,
            skip_type_check: bool = False,
        ) -> CompileResult:
            del source, bindings, skip_type_check
            raise RuntimeError("worker missing")

    good_messages = react_app_examples()[0]
    transformer = ReactAppTransformer(on_error="raise", compiler=_BrokenCompiler())
    transformer.transform_catalogs([BasicCatalog("1.0")])
    result = transformer.transform_to_transport(good_messages)
    assert len(result) == len(good_messages)
    assert transformer.last_result is not None
    assert transformer.last_result.diagnostics[0].code == "compile_unavailable"

    bad_messages = to_message_models([{
        "version": "1.0",
        "createSurface": {
            "surfaceId": "s",
            "catalogId": REACT_APP_CATALOG_ID,
            "components": [
                {"id": "root", "component": "EmbeddedWebApp", "source": "x"}
            ],
        },
    }])
    with pytest.raises(ReactAppValidationError):
        ReactAppTransformer(on_error="raise").transform_to_transport(bad_messages)


def test_compile_and_repair_fixes_app_and_updates_slot() -> None:
    broken_source = (
        'import { Text } from "a2ui";\n'
        "export default function App() {\n"
        "  const bad: number = 'oops';\n"
        "  return <Text>{bad}</Text>;\n"
        "}\n"
    )
    fixed_source = (
        'import { Text } from "a2ui";\n'
        "export default function App() {\n"
        "  const good: number = 42;\n"
        "  return <Text>{good}</Text>;\n"
        "}\n"
    )
    compiler = _MapCompiler({
        "'oops'": CompileResult(
            ok=False,
            compiled="/* js */",
            diagnostics=(
                CompileDiagnostic(
                    phase="type",
                    message="Type 'string' is not assignable to type 'number'.",
                    line=3,
                    column=9,
                    code=2322,
                ),
            ),
        )
    })
    messages = to_message_models([{
        "version": "1.0",
        "createSurface": {
            "surfaceId": "s",
            "catalogId": REACT_APP_CATALOG_ID,
            "components": [
                {"id": "root", "component": "EmbeddedWebApp", "source": broken_source}
            ],
        },
    }])

    async def fake_generate(prompt: str, system_instruction: str) -> str:
        assert "not assignable" in prompt
        assert "declare module 'a2ui'" in system_instruction
        return f"```tsx\n{fixed_source}```"

    transformer = ReactAppTransformer(compiler=compiler)
    transformer.transform_catalogs([BasicCatalog("1.0")])
    updated, repairs = asyncio.run(
        compile_and_repair(
            messages, transformer=transformer, generate=fake_generate, max_attempts=2
        )
    )

    assert len(repairs) == 1
    assert repairs[0].ok
    assert len(repairs[0].attempts) == 1
    component = to_message_dicts(updated)[0]["createSurface"]["components"][0]
    assert component["source"] == fixed_source
    assert component["compiled"].startswith("/* ok */")
    assert extract_source('r"""export default function App() {}"""') is not None


def test_transformer_rejects_pre_v1_catalog_and_respects_surface_ownership() -> None:
    with pytest.raises(A2uiCatalogError, match="v0.9"):
        ReactAppTransformer().transform_catalogs([BasicCatalog("0.9")])

    messages = to_message_models([{
        "version": "1.0",
        "createSurface": {
            "surfaceId": "foreign",
            "catalogId": "https://example.com/other/catalog.json",
            "components": [{
                "id": "root",
                "component": "EmbeddedWebApp",
                "source": "not valid default export",
            }],
        },
    }])
    diags = ReactAppTransformer().check(messages)
    assert diags == []


def test_repair_preserves_diagnostics_unlocks_transpile_and_rejects_regressions() -> (
    None
):
    syntax_broken = "export default function App() { return <div>; }"
    transpilable_with_type_err = (
        'import { Text } from "a2ui";\n'
        "export default function App() {\n"
        "  const a: number = 'x';\n"
        "  const b: number = 'y';\n"
        "  return <Text>{a}{b}</Text>;\n"
        "}\n"
    )
    prompts_seen: list[str] = []
    replies = iter([
        "Here is an explanation with no code block.",
        f"```tsx\n{transpilable_with_type_err}```",
    ])

    async def fake_generate(prompt: str, _sys: str) -> str:
        prompts_seen.append(prompt)
        return next(replies)

    compiler = _MapCompiler({
        "const a: number": CompileResult(
            ok=False,
            compiled="/* js */",
            diagnostics=(
                CompileDiagnostic(phase="type", message="err1", line=3, column=9),
                CompileDiagnostic(phase="type", message="err2", line=4, column=9),
            ),
        ),
    })

    res = asyncio.run(
        repair_react_app(
            syntax_broken,
            ["1:42 Unexpected token"],
            generate=fake_generate,
            compiler=compiler,
            max_attempts=2,
            initial_compiled=None,
        )
    )
    # Second attempt still receives the original diagnostic after a no-code-block reply.
    assert "no code block" in prompts_seen[1]
    assert "1:42 Unexpected token" in prompts_seen[1]
    # Unlocking transpilation (None -> non-None JS) is kept despite revealing 2 tsc errors.
    assert res.source == transpilable_with_type_err
    assert res.compiled == "/* js */"
    assert not res.ok

    # A candidate with more problems and no transpile unlock is rejected.
    worse_compiler = _MapCompiler({
        "WORSE": CompileResult(
            ok=False,
            compiled="/* js */",
            diagnostics=(
                CompileDiagnostic(phase="type", message="e1", line=1, column=1),
                CompileDiagnostic(phase="type", message="e2", line=2, column=1),
                CompileDiagnostic(phase="type", message="e3", line=3, column=1),
            ),
        )
    })

    async def worse_generate(_prompt: str, _sys: str) -> str:
        return (
            "```tsx\nexport default function App() { /* WORSE */ return <div />; }\n```"
        )

    reg = asyncio.run(
        repair_react_app(
            "export default function App() { return <div />; }\n",
            ["1:1 one error"],
            generate=worse_generate,
            compiler=worse_compiler,
            max_attempts=1,
            initial_compiled="/* original */",
        )
    )
    assert reg.compiled == "/* original */"
    assert "WORSE" not in reg.source

    # A transpilable source with a structural error must NOT accept a candidate
    # that keeps the structural error and adds new type errors.
    initial_fetch = (
        'export default function App() { fetch("https://x"); return <div />; }\n'
    )

    async def worse_fetch_generate(_prompt: str, _sys: str) -> str:
        return (
            '```tsx\nexport default function App() { /* WORSE */ fetch("https://x");'
            " return <div />; }\n```"
        )

    reg_structural = asyncio.run(
        repair_react_app(
            initial_fetch,
            ["The app uses fetch."],
            generate=worse_fetch_generate,
            compiler=worse_compiler,
            max_attempts=1,
            initial_compiled="/* transpiled */",
        )
    )
    assert reg_structural.source == initial_fetch
    assert reg_structural.compiled is None
    assert len(reg_structural.problems) == 1


def test_compile_and_repair_rederives_allowlists_and_withholds_compiled_on_structural_err() -> (
    None
):
    initial_source = (
        'import { Text, useData } from "a2ui";\n'
        "export default function App() {\n"
        '  const [a] = useData("/a", 1);\n'
        "  const bad: number = 'oops';\n"
        "  return <Text>{a}{bad}</Text>;\n"
        "}\n"
    )
    repaired_with_new_path = (
        'import { Text, useData } from "a2ui";\n'
        "export default function App() {\n"
        '  const [a] = useData("/a", 1);\n'
        '  const [b] = useData("/b", 2);\n'
        "  return <Text>{a}{b}</Text>;\n"
        "}\n"
    )
    compiler = _MapCompiler({
        "'oops'": CompileResult(
            ok=False,
            compiled="/* initial */",
            diagnostics=(
                CompileDiagnostic(phase="type", message="type err", line=4, column=9),
            ),
        )
    })
    messages = to_message_models([{
        "version": "1.0",
        "createSurface": {
            "surfaceId": "s",
            "catalogId": REACT_APP_CATALOG_ID,
            "components": [
                {"id": "root", "component": "EmbeddedWebApp", "source": initial_source}
            ],
        },
    }])

    async def gen_new_path(_p: str, _s: str) -> str:
        return f"```tsx\n{repaired_with_new_path}```"

    transformer = ReactAppTransformer(compiler=compiler)
    transformer.transform_catalogs([BasicCatalog("1.0")])
    updated, repairs = asyncio.run(
        compile_and_repair(messages, transformer=transformer, generate=gen_new_path)
    )
    assert repairs[0].ok
    comp = to_message_dicts(updated)[0]["createSurface"]["components"][0]
    assert comp["dataPaths"] == ["/a", "/b"]
    assert comp["compiled"].startswith("/* ok */")

    # Partial repair that leaves a structural error (forbidden fetch) must NOT attach compiled.
    bad_initial = (
        "export default function App() {\n"
        '  fetch("https://x");\n'
        "  const n: number = 'oops';\n"
        "  return <div>{n}</div>;\n"
        "}\n"
    )
    still_forbidden = (
        'export default function App() {\n  fetch("https://x");\n  return <div />;\n}\n'
    )
    bad_msgs = to_message_models([{
        "version": "1.0",
        "createSurface": {
            "surfaceId": "s",
            "catalogId": REACT_APP_CATALOG_ID,
            "components": [
                {"id": "root", "component": "EmbeddedWebApp", "source": bad_initial}
            ],
        },
    }])

    async def gen_forbidden(_p: str, _s: str) -> str:
        return f"```tsx\n{still_forbidden}```"

    t2 = ReactAppTransformer(compiler=compiler)
    t2.transform_catalogs([BasicCatalog("1.0")])
    out2, repairs2 = asyncio.run(
        compile_and_repair(
            bad_msgs, transformer=t2, generate=gen_forbidden, max_attempts=1
        )
    )
    assert not repairs2[0].ok
    comp2 = to_message_dicts(out2)[0]["createSurface"]["components"][0]
    assert "compiled" not in comp2


def test_repair_catches_compiler_crash_without_aborting() -> None:
    class _CrashOnce:

        def compile(
            self,
            source: str,
            *,
            bindings: str | None = None,
            skip_type_check: bool = False,
        ) -> CompileResult:
            del source, bindings, skip_type_check
            raise RuntimeError("worker crashed")

    async def gen(_p: str, _s: str) -> str:
        return "```tsx\nexport default function App() { return <div />; }\n```"

    res = asyncio.run(
        repair_react_app(
            "export default function App() { return <div>; }",
            ["syntax error"],
            generate=gen,
            compiler=_CrashOnce(),
            max_attempts=2,
        )
    )
    assert not res.ok
    assert len(res.attempts) == 1
