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

"""Solver steps: the ReactApp prompt fragment and server compile with optional repair."""

from __future__ import annotations

import asyncio
import atexit
from collections.abc import Callable, Mapping
import json
import threading
from typing import Any

from a2ui.core import CatalogApi
from a2ui.inference_formats import to_message_dicts, to_message_models
from inspect_ai.model import (
    ChatCompletionChoice,
    ChatMessage,
    ChatMessageAssistant,
    ChatMessageSystem,
    ChatMessageUser,
    ModelOutput,
    get_model,
)
from inspect_ai.solver import Generate, Solver, TaskState, solver

from .bindings import react_app_bindings
from .catalog import REACT_APP_CATALOG_ID, load_sample_catalogs
from .compiler import ReactAppCompiler, ReactAppCompilerProtocol
from .facts import iter_react_apps, strip_compiled_js
from .prompt import react_app_prompt
from .transformer import (
    GenerateFn,
    ReactAppTransformer,
    RepairResult,
    compile_and_repair,
)

__all__ = [
    "BINDINGS_KEY",
    "COMPILE_KEY",
    "react_app_server_compile",
    "react_app_system_prompt",
    "sample_catalogs",
    "shared_compiler",
]

BINDINGS_KEY = "react_app_bindings"
"""Metadata key of the `a2ui:bindings` declarations prompted for a sample."""

COMPILE_KEY = "react_app_compile"
"""Metadata key of the server compile and repair records of a sample."""

_compiler: ReactAppCompiler | None = None
_compiler_lock = threading.Lock()


def shared_compiler() -> ReactAppCompiler:
    """Process-wide compile worker shared across solvers and scorers."""
    global _compiler
    with _compiler_lock:
        if _compiler is None:
            _compiler = ReactAppCompiler()
            atexit.register(_compiler.close)
        return _compiler


def sample_catalogs(
    metadata: Mapping[str, Any], version: str = "1.0"
) -> list[CatalogApi]:
    """Loads the catalogs named in a sample's metadata."""
    catalogs, _ = load_sample_catalogs(metadata, version=version)
    return catalogs


@solver
def react_app_system_prompt(version: str = "1.0", bindings: bool = False) -> Solver:
    """Appends `react_app_prompt(...)` to the system message when a sample uses ReactApp."""

    async def solve(
        state: TaskState, generate: Generate
    ) -> TaskState:  # pylint: disable=unused-argument
        catalogs = await asyncio.to_thread(sample_catalogs, state.metadata, version)
        if not any(c.catalog_id == REACT_APP_CATALOG_ID for c in catalogs):
            return state
        typed = (
            await asyncio.to_thread(react_app_bindings, catalogs) if bindings else None
        )
        if typed is not None and typed.names:
            state.metadata[BINDINGS_KEY] = typed.declarations
        fragment = await asyncio.to_thread(react_app_prompt, catalogs, bindings=typed)
        for index, message in enumerate(state.messages):
            if isinstance(message, ChatMessageSystem):
                state.messages[index] = ChatMessageSystem(
                    content=f"{message.text}\n\n{fragment}"
                )
                return state
        state.messages.insert(0, ChatMessageSystem(content=fragment))
        return state

    return solve


def _sync_judge_output(state: TaskState, messages: list[dict[str, Any]]) -> None:
    """Updates `state.output` after repair so the LLM judge reads the repaired `source`."""
    judge_json = json.dumps(strip_compiled_js(messages), indent=2)
    formatted = f"<a2ui-json>\n{judge_json}\n</a2ui-json>"
    model_name = state.output.model if state.output else str(state.model)
    usage = state.output.usage if state.output else None
    state.output = ModelOutput(
        model=model_name,
        choices=[ChatCompletionChoice(message=ChatMessageAssistant(content=formatted))],
        usage=usage,
    )


@solver
def react_app_server_compile(
    repair: bool = False,
    max_attempts: int = 2,
    version: str = "1.0",
    compiler: Callable[[], ReactAppCompilerProtocol] = shared_compiler,
    generate_repair: GenerateFn | None = None,
) -> Solver:
    """Compiles each ReactApp in `compiled_messages` and optionally repairs failing apps."""

    async def solve(
        state: TaskState, generate: Generate
    ) -> TaskState:  # pylint: disable=unused-argument
        raw_messages = state.metadata.get("compiled_messages") or []
        if not list(iter_react_apps(raw_messages)):
            return state
        catalogs = await asyncio.to_thread(sample_catalogs, state.metadata, version)
        use_bindings = bool(state.metadata.get(BINDINGS_KEY))
        bindings = (
            await asyncio.to_thread(react_app_bindings, catalogs)
            if use_bindings
            else None
        )
        transformer = ReactAppTransformer(compiler=compiler(), bindings=bindings)
        transformer.transform_catalogs(catalogs)
        messages = to_message_models(raw_messages)

        repairs: list[RepairResult] = []
        if repair:
            if generate_repair is not None:
                ask = generate_repair
            else:
                model = get_model()

                async def _model_ask(
                    prompt: str, system_instruction: str | None = None
                ) -> str:
                    if system_instruction:
                        chat: list[ChatMessage] = [
                            ChatMessageSystem(content=system_instruction),
                            ChatMessageUser(content=prompt),
                        ]
                        return (await model.generate(chat)).completion
                    return (await model.generate(prompt)).completion

                ask = _model_ask

            updated_messages, repairs = await compile_and_repair(
                messages,
                transformer=transformer,
                generate=ask,
                max_attempts=max_attempts,
            )
        else:
            processed = await asyncio.to_thread(transformer.process, messages)
            updated_messages = processed.messages
        updated_dicts = to_message_dicts(updated_messages)
        state.metadata["compiled_messages"] = updated_dicts
        if repairs and strip_compiled_js(updated_dicts) != strip_compiled_js(
            raw_messages
        ):
            _sync_judge_output(state, updated_dicts)

        compiles = (
            transformer.last_result.compiles
            if transformer.last_result is not None
            else []
        )
        repairs_by_slot = {
            (r.message_index, r.envelope, r.component_index): r for r in repairs
        }
        records: list[dict[str, Any]] = []
        for item in compiles:
            first_problems = [d.message for d in item.diagnostics][:10]
            record: dict[str, Any] = {
                "id": item.component_id,
                "first_ok": item.ok,
                "first_problems": first_problems,
                "compile_ms": item.result.round_trip_ms,
                "final_ok": item.ok,
                "attempts": 0,
                "repair_ms": 0,
            }
            repaired = repairs_by_slot.get(
                (item.message_index, item.envelope, item.component_index)
            )
            if repaired is not None:
                record.update(
                    final_ok=repaired.ok,
                    attempts=len(repaired.attempts),
                    repair_ms=repaired.total_ms,
                    final_problems=repaired.problems[:10],
                )
            records.append(record)
        state.metadata[COMPILE_KEY] = records
        return state

    return solve
