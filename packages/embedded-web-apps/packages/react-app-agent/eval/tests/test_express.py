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

"""Unit tests for Express solvers, Stage 1/2 scoring, tasks, and report summarization."""

from __future__ import annotations

import asyncio
from collections.abc import Sized
from typing import Any

from inspect_ai.log import EvalConfig, EvalDataset, EvalLog, EvalSample, EvalSpec
from inspect_ai.model import (
    ChatCompletionChoice,
    ChatMessageAssistant,
    ChatMessageSystem,
    ChatMessageUser,
    ModelName,
    ModelOutput,
    ModelUsage,
)
from inspect_ai.scorer import Score, Target
from inspect_ai.solver import TaskState

from react_app_eval import (
    BINDINGS_KEY,
    COMPILE_KEY,
    REACT_APP_CATALOG_ID,
    STAGE12_PASSED_KEY,
    CompileDiagnostic,
    CompileResult,
    a2ui_scorer,
    compile_format_payload,
    evaluate_stage2_assertions,
    express_multiline_v1_0,
    format_system_prompt,
    measured_generate,
    measured_model_graded_qa,
    react_app_server_compile,
    react_app_system_prompt,
    react_app_v1_0,
    summarize,
)


def _task_state(metadata: dict[str, Any], completion: str = "") -> TaskState:
    state = TaskState(
        model=ModelName("google/test"),
        sample_id="s1",
        epoch=1,
        input=[ChatMessageUser(content="hello")],
        messages=[ChatMessageUser(content="hello")],
        metadata=metadata,
    )
    if completion:
        state.output = ModelOutput(
            model="google/test",
            choices=[
                ChatCompletionChoice(message=ChatMessageAssistant(content=completion))
            ],
            usage=ModelUsage(input_tokens=10, output_tokens=20),
        )
    return state


async def _noop_generate(state: TaskState, *_args: Any, **_kwargs: Any) -> TaskState:
    return state


def test_prompt_solvers_inject_express_and_react_app_fragments() -> None:
    react_state = _task_state({
        "catalog_specs": [
            {"path": "catalogs/basic/v1/catalog.json"},
            {"path": "../src/assets/catalog.json"},
            {"path": "catalogs/agent_functions.json"},
        ],
        "system_prompt": "You are a finance helper.",
        "protocol_role": "Generate a UI.",
        "generation_rules": "Use surface 'main'.",
    })
    asyncio.run(format_system_prompt("1.0")(react_state, _noop_generate))
    asyncio.run(
        react_app_system_prompt("1.0", bindings=True)(react_state, _noop_generate)
    )

    assert isinstance(react_state.messages[0], ChatMessageSystem)
    prompt_text = react_state.messages[0].text
    assert "You are a finance helper." in prompt_text
    assert "## ReactApp: custom interactive apps" in prompt_text
    assert "a2ui:bindings" in prompt_text
    assert BINDINGS_KEY in react_state.metadata

    basic_state = _task_state({"catalog": "catalogs/basic/v1/catalog.json"})
    asyncio.run(format_system_prompt("1.0")(basic_state, _noop_generate))
    asyncio.run(react_app_system_prompt("1.0")(basic_state, _noop_generate))
    assert "## ReactApp: custom interactive apps" not in basic_state.messages[0].text


def test_compile_format_payload_retries_and_a2ui_scorer_validates_assertions() -> None:
    replies = iter([
        "<a2ui>\nroot = UnknownComponent()\n</a2ui>",
        (
            "<a2ui>\n"
            "$/loan/rate = 5\n"
            "root = Column(children=[slider, btn])\n"
            'slider = Slider(label="Rate", value=$/loan/rate, min=1, max=12)\n'
            'btn_label = Text("Send")\n'
            'btn = Button(child=btn_label, action=Event("emailPlan"))\n'
            "</a2ui>"
        ),
    ])

    async def fake_generate(state: TaskState, *_args: Any, **_kwargs: Any) -> TaskState:
        reply = next(replies)
        state.messages.append(ChatMessageAssistant(content=reply))
        state.output = ModelOutput(
            model="google/test",
            choices=[ChatCompletionChoice(message=ChatMessageAssistant(content=reply))],
            usage=ModelUsage(input_tokens=5, output_tokens=8),
        )
        return state

    state = _task_state({
        "catalog": "catalogs/basic/v1/catalog.json",
        "assertions": {
            "required_components": ["Slider", "Button"],
            "required_bindings": ["/loan/rate"],
            "required_actions": ["emailPlan"],
        },
    })
    asyncio.run(measured_generate()(state, fake_generate))
    asyncio.run(
        compile_format_payload("1.0", max_validation_retries=1)(state, fake_generate)
    )

    assert state.metadata["pass_at_1"] is False
    assert state.metadata["pass_at_k"] is True
    assert state.metadata["validation_retries_used"] == 1
    assert state.metadata["inference_output_tokens"] == 16

    score = asyncio.run(a2ui_scorer("1.0")(state, Target("")))
    assert score is not None
    assert score.value == 1.0, score.explanation
    assert state.metadata[STAGE12_PASSED_KEY] is True

    judge = asyncio.run(measured_model_graded_qa(no_judge=True)(state, Target("")))
    assert judge is not None and judge.value == "C"


def test_stage2_assertions_ignore_user_data_keys_and_judge_skips_failure() -> None:
    messages = [{
        "version": "1.0",
        "createSurface": {
            "surfaceId": "main",
            "catalogId": (
                "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"
            ),
            "components": [{"id": "root", "component": "Text", "text": "hi"}],
            "dataModel": {
                "user": {"component": "FakeButton", "event": {"name": "fake"}}
            },
        },
    }]
    failures = evaluate_stage2_assertions(
        messages,
        {
            "required_components": ["Text", "Button"],
            "required_bindings": ["/user/component"],
            "required_actions": ["fake"],
        },
    )
    assert any("Button" in f for f in failures)
    assert any("fake" in f for f in failures)
    assert not any("bindings" in f for f in failures)

    state = _task_state(
        {
            "compiled_messages": messages,
            "assertions": {"required_components": ["Button"]},
        },
        completion="<a2ui-json>[]</a2ui-json>",
    )
    stage_score = asyncio.run(a2ui_scorer("1.0")(state, Target("")))
    assert stage_score is not None and stage_score.value == 0.0
    assert state.metadata[STAGE12_PASSED_KEY] is False

    judge_score = asyncio.run(
        measured_model_graded_qa(no_judge=False)(state, Target(""))
    )
    assert judge_score is not None and judge_score.value == "I"


def test_react_app_server_compile_records_metadata() -> None:
    class _OkCompiler:

        def compile(
            self,
            source: str,
            *,
            bindings: str | None = None,
            skip_type_check: bool = False,
        ) -> CompileResult:
            del bindings, skip_type_check
            return CompileResult(
                ok=True, compiled=f"/* js */ {source}", round_trip_ms=5
            )

    state = _task_state({
        "catalog_specs": [
            {"path": "catalogs/basic/v1/catalog.json"},
            {"path": "../src/assets/catalog.json"},
        ],
        "compiled_messages": [{
            "version": "1.0",
            "createSurface": {
                "surfaceId": "main",
                "catalogId": (
                    "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"
                ),
                "components": [{
                    "id": "root",
                    "component": "ReactApp",
                    "catalogId": "https://a2ui.org/labs/react_app/v1/catalog.json",
                    "source": "export default function App() { return <div />; }",
                }],
            },
        }],
    })
    asyncio.run(
        react_app_server_compile(repair=False, compiler=_OkCompiler)(
            state, _noop_generate
        )
    )
    records = state.metadata[COMPILE_KEY]
    assert len(records) == 1
    assert records[0]["first_ok"] is True
    assert records[0]["compile_ms"] == 5


def test_tasks_and_report_summarize() -> None:
    t_react = react_app_v1_0(no_judge=True, bindings=True)
    t_express = express_multiline_v1_0(no_judge=True)
    assert len(t_react.dataset) == 15
    assert len(t_express.dataset) == 8

    log = EvalLog(
        eval=EvalSpec(
            created="2026-01-01T00:00:00Z",
            task="react_app_v1_0",
            dataset=EvalDataset(),
            model="google/test",
            config=EvalConfig(),
            metadata={"suite": "react_app_v1_0", "bindings": True, "repair": False},
        ),
        samples=[
            EvalSample(
                id="s1",
                epoch=1,
                input="hi",
                target="ok",
                metadata={
                    "name": "loan_demo",
                    "react_app_compile": [{
                        "id": "chart",
                        "first_ok": True,
                        "final_ok": True,
                        "attempts": 0,
                        "repair_ms": 0,
                        "compile_ms": 12,
                    }],
                },
                scores={
                    "a2ui_scorer": Score(value=1.0),
                    "react_app_scorer": Score(
                        value={
                            "present": 1.0,
                            "compiles": 1.0,
                            "typechecks": 1.0,
                            "all": 1.0,
                        }
                    ),
                    "measured_model_graded_qa": Score(value="C"),
                },
            ),
            EvalSample(
                id="s2",
                epoch=1,
                input="hi",
                target="ok",
                metadata={"name": "broken_demo"},
                scores={
                    "a2ui_scorer": Score(value=1.0),
                    "react_app_scorer": Score(
                        value={
                            "present": 1.0,
                            "compiles": 1.0,
                            "typechecks": 0.0,
                            "all": 0.0,
                        },
                        explanation="Paths not used: /loan/rate",
                    ),
                    "measured_model_graded_qa": Score(value="I"),
                },
            ),
        ],
    )
    report = summarize(log)
    assert report.samples == 2
    assert report.passed == 0.5
    assert report.compile["first-pass ok %"] == 100
    md = report.to_markdown()
    assert "### react_app_v1_0 (bindings)" in md
    assert "| Overall pass | 50% |" in md
    assert "Top failure modes:" in md

    # express_multiline_v1_0 omits react_app_server_compile from its solver chain.
    assert isinstance(t_express.solver, Sized) and isinstance(t_react.solver, Sized)
    assert len(t_express.solver) == len(t_react.solver) - 1


def test_react_app_server_compile_repair_syncs_judge_output() -> None:
    broken = (
        'import { Text } from "a2ui";\n'
        "export default function App() {\n"
        "  const n: number = 'bad';\n"
        "  return <Text>{n}</Text>;\n"
        "}\n"
    )
    fixed = (
        'import { Text } from "a2ui";\n'
        "export default function App() {\n"
        "  const n: number = 7;\n"
        "  return <Text>{n}</Text>;\n"
        "}\n"
    )

    class _RepairCompiler:

        def compile(
            self,
            source: str,
            *,
            bindings: str | None = None,
            skip_type_check: bool = False,
        ) -> CompileResult:
            del bindings, skip_type_check
            if "'bad'" in source:
                return CompileResult(
                    ok=False,
                    compiled="/* old js */",
                    diagnostics=(
                        CompileDiagnostic(
                            phase="type", message="type mismatch", line=3, column=9
                        ),
                    ),
                    round_trip_ms=4,
                )
            return CompileResult(ok=True, compiled="/* new js */", round_trip_ms=3)

    async def fake_repair(_prompt: str, _sys: str | None = None) -> str:
        return f"```tsx\n{fixed}```"

    state = _task_state(
        {
            "catalog_specs": [
                {"path": "catalogs/basic/v1/catalog.json"},
                {"path": "../src/assets/catalog.json"},
            ],
            "compiled_messages": [{
                "version": "1.0",
                "createSurface": {
                    "surfaceId": "main",
                    "catalogId": REACT_APP_CATALOG_ID,
                    "components": [{
                        "id": "root",
                        "component": "ReactApp",
                        "source": broken,
                    }],
                },
            }],
        },
        completion="<a2ui-json>[old]</a2ui-json>",
    )

    asyncio.run(
        react_app_server_compile(
            repair=True,
            compiler=_RepairCompiler,
            generate_repair=fake_repair,
        )(state, _noop_generate)
    )

    records = state.metadata[COMPILE_KEY]
    assert records[0]["first_ok"] is False
    assert records[0]["final_ok"] is True
    assert records[0]["attempts"] == 1
    assert state.output is not None
    # Judge sees the repaired source without the server-compiled JS blob.
    assert "const n: number = 7;" in state.output.completion
    assert "/* new js */" not in state.output.completion


def test_stage2_assertions_all_fields_and_update_data_model_isolation() -> None:
    messages = [
        {
            "version": "1.0",
            "createSurface": {
                "surfaceId": "main",
                "catalogId": (
                    "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"
                ),
                "components": [
                    {"id": "root", "component": "Text", "text": "hi"},
                    {
                        "id": "app",
                        "component": "ReactApp",
                        "@catalogId": REACT_APP_CATALOG_ID,
                        "source": "export default function App() { return <div />; }",
                    },
                ],
            },
        },
        {
            "version": "1.0",
            "updateDataModel": {
                "surfaceId": "main",
                "path": "/user",
                "value": {"name": "Ada", "component": "NotAComponent"},
            },
        },
        {
            "version": "1.0",
            "updateDataModel": {
                "surfaceId": "main",
                "value": {"top": {"nested": 1}},
            },
        },
    ]

    assert (
        evaluate_stage2_assertions(
            messages,
            {
                "required_components": ["Text", "ReactApp"],
                "forbidden_components": ["NotAComponent"],
                "required_bindings": ["/user/name", "/top/nested"],
                "message_types": ["createSurface", "updateDataModel"],
                "catalog_ids": [REACT_APP_CATALOG_ID],
            },
        )
        == []
    )
    failures = evaluate_stage2_assertions(
        messages,
        {
            "forbidden_components": ["ReactApp"],
            "message_types": ["createSurface"],
            "catalog_ids": ["https://example.com/missing"],
        },
    )
    assert len(failures) == 3


def test_measured_generate_cached_tokens_and_a2ui_scorer_fallbacks() -> None:
    async def cached_gen(state: TaskState, *_a: Any, **_k: Any) -> TaskState:
        state.output = ModelOutput(
            model="google/test",
            choices=[
                ChatCompletionChoice(
                    message=ChatMessageAssistant(
                        content='<a2ui>\nroot = Text("hi")\n</a2ui>'
                    )
                )
            ],
            usage=ModelUsage(
                input_tokens=10,
                output_tokens=5,
                input_tokens_cache_read=4,
                input_tokens_cache_write=2,
                reasoning_tokens=3,
            ),
        )
        return state

    state = _task_state({"catalog": "catalogs/basic/v1/catalog.json"})
    asyncio.run(measured_generate()(state, cached_gen))
    assert state.metadata["inference_cached_tokens"] == 6
    assert state.metadata["inference_input_tokens"] == 16
    assert state.metadata["inference_reasoning_tokens"] == 3

    # Standalone a2ui_scorer parses raw Express when compiled_messages is absent.
    score = asyncio.run(a2ui_scorer("1.0")(state, Target("")))
    assert score is not None and score.value == 1.0

    # Solver failure string is reported as 0.0 without re-parsing.
    failed = _task_state(
        {"catalog": "catalogs/basic/v1/catalog.json"},
        completion=(
            "Compilation/validation failed: bad syntax\nRaw output:\n<a2ui>x</a2ui>"
        ),
    )
    f_score = asyncio.run(a2ui_scorer("1.0")(failed, Target("")))
    assert f_score is not None and f_score.value == 0.0
    assert "bad syntax" in (f_score.explanation or "")
    assert "Raw output" not in (f_score.explanation or "")


def test_summarize_empty_multi_epoch_unscored_and_repair_stats() -> None:
    empty_log = EvalLog(
        eval=EvalSpec(
            created="2026-01-01T00:00:00Z",
            task="react_app_v1_0",
            dataset=EvalDataset(),
            model="google/test",
            config=EvalConfig(),
            metadata={"suite": "react_app_v1_0", "bindings": True, "repair": True},
        ),
        samples=[],
    )
    empty_report = summarize(empty_log)
    assert empty_report.samples == 0
    assert empty_report.config == {"bindings": True, "repair": True}

    multi_log = EvalLog(
        eval=EvalSpec(
            created="2026-01-01T00:00:00Z",
            task="react_app_v1_0",
            dataset=EvalDataset(),
            model="google/test",
            config=EvalConfig(),
            metadata={"suite": "react_app_v1_0", "bindings": False, "repair": True},
        ),
        samples=[
            EvalSample(
                id="s1",
                epoch=1,
                input="hi",
                target="ok",
                metadata={
                    "name": "sample_a",
                    "react_app_compile": [{
                        "id": "app",
                        "first_ok": False,
                        "final_ok": True,
                        "attempts": 1,
                        "repair_ms": 50,
                        "compile_ms": 10,
                    }],
                },
                scores={
                    "a2ui_scorer": Score(value=1.0),
                    "react_app_scorer": Score(
                        value={"all": 0.0, "typechecks": 0.0},
                        explanation="tsc 1:1: err; Paths not used: /x",
                    ),
                    "measured_model_graded_qa": Score(value="C"),
                },
            ),
            EvalSample(
                id="s1",
                epoch=2,
                input="hi",
                target="ok",
                metadata={"name": "sample_a"},
                scores={
                    "a2ui_scorer": Score(value=0.0, explanation="Stage 2 failed"),
                    "react_app_scorer": Score(value="N"),
                    "measured_model_graded_qa": Score(value="I"),
                },
            ),
        ],
    )
    rep = summarize(multi_log)
    assert rep.samples == 1
    assert rep.epochs == 2
    assert rep.compile["repaired apps"] == 1
    assert rep.compile["repairs that fixed it"] == 1
    mode_names = [m for m, _ in rep.failure_modes]
    assert "(soft) TypeScript errors" in mode_names
    assert not any("tsc" in m for m in mode_names if m.startswith("Check:"))
