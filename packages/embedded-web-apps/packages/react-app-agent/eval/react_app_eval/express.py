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

"""Self-contained Express prompt, parse/validate, Stage 1/2 scoring, and judge wrappers."""

from __future__ import annotations

import asyncio
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
import json
import re
import time
from typing import Any, Literal

from a2ui.core import CatalogApi
from a2ui.core.schema import AgentToRendererMessage
from a2ui.inference_formats import ExpressFormat, to_message_dicts
from a2ui.parser import A2uiPart, ResponsePart, TextPart
from a2ui.utils import RendererState
from inspect_ai.model import (
    ChatCompletionChoice,
    ChatMessageAssistant,
    ChatMessageSystem,
    ChatMessageUser,
    ModelOutput,
)
from inspect_ai.scorer import (
    Score,
    Scorer,
    Target,
    accuracy,
    model_graded_qa,
    scorer,
)
from inspect_ai.solver import Generate, Solver, TaskState, solver

from .catalog import canonical_version, component_catalog_id, load_sample_catalogs

__all__ = [
    "ExpressParseResult",
    "PayloadFacts",
    "STAGE12_PASSED_KEY",
    "Stage2Assertions",
    "a2ui_scorer",
    "collect_payload_facts",
    "compile_format_payload",
    "evaluate_stage2_assertions",
    "format_system_prompt",
    "generate_express_prompt",
    "measured_generate",
    "measured_model_graded_qa",
    "parse_and_validate_express",
]

STAGE12_PASSED_KEY = "a2ui_stage12_passed"

_SURFACE_ID_RE = re.compile(
    r"<(a2ui|body)\b[^>]*\bid\s*=\s*['\"]([^'\"]+)['\"]", re.IGNORECASE
)
_INFERENCE_METADATA_KEYS = (
    "inference_duration_seconds",
    "inference_input_tokens",
    "inference_output_tokens",
    "inference_cached_tokens",
    "inference_reasoning_tokens",
)
_JUDGE_SKIPPED_AFTER_FAILURE = "Skipped LLM judge because Stage 1/2 validation failed."
_JUDGE_SKIPPED_NO_JUDGE = "Skipped LLM judge (--no-judge mode); Stage 1/2 passed."


@dataclass(frozen=True)
class ExpressParseResult:
    """Compiled messages and rendered `<a2ui-json>` output of one Express parse."""

    compiled_jsons: list[dict[str, Any]]
    parts: list[dict[str, Any]]
    formatted: str


def generate_express_prompt(
    catalogs: Sequence[CatalogApi],
    *,
    version: str = "1.0",
    examples: Sequence[Sequence[AgentToRendererMessage]] | None = None,
    allowed_messages: Sequence[str] | None = None,
    surface_id: str = "main",
) -> str:
    """Generates the Express format system prompt fragment for `catalogs`."""
    strategy = ExpressFormat(
        list(catalogs),
        examples=examples,
        allowed_messages=allowed_messages,
        surface_id=surface_id,
        version=canonical_version(version),
    )
    return strategy.prompt_generator.generate()


def _serialize_parts(
    parts: Sequence[ResponsePart],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    compiled_jsons: list[dict[str, Any]] = []
    serialized_parts: list[dict[str, Any]] = []
    for part in parts:
        if isinstance(part, TextPart):
            serialized_parts.append({"text": part.text, "a2ui_json": None})
        elif isinstance(part, A2uiPart):
            msgs = to_message_dicts(part.a2ui)
            serialized_parts.append({"text": "", "a2ui_json": msgs})
            compiled_jsons.extend(msgs)
    return compiled_jsons, serialized_parts


def _format_output(
    parts: Sequence[Mapping[str, Any]], compiled_jsons: Sequence[Any]
) -> str:
    formatted_parts: list[str] = []
    for part in parts:
        text_part = part.get("text")
        if text_part:
            formatted_parts.append(str(text_part))
        json_part = part.get("a2ui_json")
        if json_part:
            formatted_parts.append(
                f"<a2ui-json>\n{json.dumps(json_part, indent=2)}\n</a2ui-json>"
            )
    formatted = "\n\n".join(formatted_parts).strip()
    if "<a2ui-json>" not in formatted:
        formatted = f"<a2ui-json>\n{json.dumps(compiled_jsons, indent=2)}\n</a2ui-json>"
    return formatted


def _seeded_state(
    catalogs: Sequence[CatalogApi],
    initial_state: Sequence[Mapping[str, Any]] | None,
) -> RendererState:
    renderer = RendererState(list(catalogs))
    if initial_state:
        renderer.check_topology(renderer.apply([dict(m) for m in initial_state]))
    return renderer


def _check_streamed_parse(
    strategy: ExpressFormat,
    catalogs: Sequence[CatalogApi],
    initial_state: Sequence[Mapping[str, Any]] | None,
    completion: str,
    chunk_size: int,
) -> None:
    if chunk_size < 1:
        raise ValueError(f"stream_chunk_size must be >= 1, got {chunk_size}")
    parser = strategy.create_parser()
    if not parser.supports_streaming:
        return
    stream = parser.open_stream(state=_seeded_state(catalogs, initial_state))
    streamed: list[ResponsePart] = []
    try:
        for start in range(0, len(completion), chunk_size):
            streamed.extend(stream.feed(completion[start : start + chunk_size]))
        streamed.extend(stream.close())
    except Exception as exc:
        raise ValueError(
            f"Streaming parse failed with chunks of {chunk_size} characters: {exc}"
        ) from exc
    if not any(isinstance(p, A2uiPart) for p in streamed):
        raise ValueError(
            f"Streaming parse with chunks of {chunk_size} characters yielded no"
            " A2UI part, but the whole-response parse did."
        )


def parse_and_validate_express(
    catalogs: Sequence[CatalogApi],
    completion: str,
    *,
    version: str = "1.0",
    surface_id: str = "main",
    require_complete_tags: bool = False,
    validate: bool = True,
    allowed_messages: Sequence[str] | None = None,
    initial_state: Sequence[Mapping[str, Any]] | None = None,
    stream_chunk_size: int | None = None,
) -> ExpressParseResult:
    """Compiles an Express completion to A2UI JSON and validates topology when enabled."""
    strategy = ExpressFormat(
        list(catalogs),
        allowed_messages=allowed_messages,
        surface_id=surface_id,
        version=canonical_version(version),
    )
    parser = strategy.create_parser()
    if require_complete_tags and not parser.has_format_content(
        completion, complete=True
    ):
        raise ValueError("A2UI tags '<a2ui>' and '</a2ui>' not found in response.")

    compiled_jsons, serialized_parts = _serialize_parts(
        parser.parse_response(completion)
    )
    if not compiled_jsons:
        raise ValueError("No A2UI Express payload found in response.")
    if validate:
        renderer = _seeded_state(catalogs, initial_state)
        renderer.check_topology(renderer.apply(compiled_jsons))
        if stream_chunk_size is not None:
            _check_streamed_parse(
                strategy, catalogs, initial_state, completion, stream_chunk_size
            )
    return ExpressParseResult(
        compiled_jsons=compiled_jsons,
        parts=serialized_parts,
        formatted=_format_output(serialized_parts, compiled_jsons),
    )


@dataclass(frozen=True)
class Stage2Assertions:
    """Deterministic checks evaluated on compiled A2UI messages before the LLM judge."""

    required_components: tuple[str, ...] = ()
    forbidden_components: tuple[str, ...] = ()
    required_bindings: tuple[str, ...] = ()
    required_actions: tuple[str, ...] = ()
    message_types: tuple[str, ...] = ()
    catalog_ids: tuple[str, ...] = ()

    @classmethod
    def from_mapping(cls, data: Mapping[str, Any] | None) -> Stage2Assertions:
        if not data:
            return cls()
        return cls(**{
            name: tuple(str(v) for v in data.get(name) or ())
            for name in cls.__dataclass_fields__
        })

    @property
    def is_empty(self) -> bool:
        return not any(getattr(self, name) for name in self.__dataclass_fields__)


@dataclass
class PayloadFacts:
    """Names extracted from a compiled payload for Stage 2 assertions."""

    component_types: set[str] = field(default_factory=set)
    bound_paths: set[str] = field(default_factory=set)
    action_names: set[str] = field(default_factory=set)
    message_types: set[str] = field(default_factory=set)
    catalog_ids: set[str] = field(default_factory=set)


def _written_paths(prefix: str, value: Any) -> set[str]:
    paths = {prefix} if prefix else set()
    if isinstance(value, Mapping):
        base = prefix.rstrip("/")
        for key, child in value.items():
            paths |= _written_paths(f"{base}/{key}", child)
    return paths


def _collect_action_names(node: Mapping[str, Any], facts: PayloadFacts) -> None:
    event = node.get("event")
    if isinstance(event, Mapping) and isinstance(event.get("name"), str):
        facts.action_names.add(event["name"])
    function_call = node.get("functionCall")
    if isinstance(function_call, Mapping) and isinstance(
        function_call.get("call"), str
    ):
        facts.action_names.add(function_call["call"])
    at_call = node.get("@call")
    if isinstance(at_call, str):
        facts.action_names.add(at_call)


def _collect_dict_facts(node: Mapping[str, Any], facts: PayloadFacts) -> None:
    component = node.get("component")
    if isinstance(component, str):
        facts.component_types.add(component)
    elif isinstance(component, Mapping):
        facts.component_types.update(str(k) for k in component)
    catalog_id = component_catalog_id(node)
    if isinstance(catalog_id, str):
        facts.catalog_ids.add(catalog_id)
    for key in ("path", "@path"):
        path = node.get(key)
        if isinstance(path, str):
            facts.bound_paths.add(path)
    update = node.get("updateDataModel")
    if isinstance(update, Mapping):
        path = update.get("path")
        prefix = path if isinstance(path, str) else ""
        facts.bound_paths.update(_written_paths(prefix, update.get("value")))
    create = node.get("createSurface")
    if isinstance(create, Mapping):
        facts.bound_paths.update(_written_paths("", create.get("dataModel")))
    _collect_action_names(node, facts)


def _walk_payload(value: Any, facts: PayloadFacts) -> None:
    if isinstance(value, list):
        for item in value:
            _walk_payload(item, facts)
        return
    if isinstance(value, str):
        if value.lstrip().startswith("{"):
            try:
                _walk_payload(json.loads(value), facts)
            except ValueError:
                pass
        return
    if isinstance(value, Mapping):
        _collect_dict_facts(value, facts)
        for key, child in value.items():
            # Skip user data subtrees so arbitrary data keys don't mimic A2UI nodes.
            if key == "updateDataModel" and isinstance(child, Mapping):
                child = {k: v for k, v in child.items() if k != "value"}
            elif key == "createSurface" and isinstance(child, Mapping):
                child = {k: v for k, v in child.items() if k != "dataModel"}
            _walk_payload(child, facts)


def collect_payload_facts(messages: Iterable[Mapping[str, Any]]) -> PayloadFacts:
    """Extracts components, bound/written paths, actions, message types, and catalogs."""
    facts = PayloadFacts()
    for message in messages:
        if not isinstance(message, Mapping):
            continue
        facts.message_types.update(k for k in message if k != "version")
        _walk_payload(message, facts)
    return facts


def _check_assertion_set(
    label: str,
    expected: Iterable[str],
    actual: set[str],
    mode: Literal["required", "forbidden", "only"],
) -> str | None:
    expected_set = set(expected)
    if not expected_set:
        return None
    if mode == "required":
        missing = expected_set - actual
        return (
            f"Missing required {label}: {', '.join(sorted(missing))}"
            if missing
            else None
        )
    if mode == "forbidden":
        present = expected_set & actual
        return (
            f"Forbidden {label} present: {', '.join(sorted(present))}"
            if present
            else None
        )
    unexpected = actual - expected_set
    if unexpected:
        return (
            f"Unexpected {label}: {', '.join(sorted(unexpected))}"
            f" (allowed: {', '.join(sorted(expected_set))})"
        )
    return None


def evaluate_stage2_assertions(
    messages: Sequence[Mapping[str, Any]],
    assertions: Mapping[str, Any] | Stage2Assertions,
) -> list[str]:
    """Checks compiled A2UI messages against deterministic Stage 2 assertions."""
    checks = (
        assertions
        if isinstance(assertions, Stage2Assertions)
        else Stage2Assertions.from_mapping(assertions)
    )
    if checks.is_empty:
        return []
    facts = collect_payload_facts(messages)
    results = [
        _check_assertion_set(
            "components", checks.required_components, facts.component_types, "required"
        ),
        _check_assertion_set(
            "components",
            checks.forbidden_components,
            facts.component_types,
            "forbidden",
        ),
        _check_assertion_set(
            "bindings", checks.required_bindings, facts.bound_paths, "required"
        ),
        _check_assertion_set(
            "actions", checks.required_actions, facts.action_names, "required"
        ),
        _check_assertion_set(
            "message types", checks.message_types, facts.message_types, "only"
        ),
        _check_assertion_set(
            "catalog ids", checks.catalog_ids, facts.catalog_ids, "required"
        ),
    ]
    return [failure for failure in results if failure]


def _set_completion(state: TaskState, content: str) -> None:
    model = state.output.model if state.output else str(state.model)
    state.output = ModelOutput(
        model=model,
        choices=[ChatCompletionChoice(message=ChatMessageAssistant(content=content))],
    )


def _find_surface_id(completion: str, allowed_surface_ids: Sequence[str]) -> str:
    default_surface_id = allowed_surface_ids[0] if allowed_surface_ids else "main"
    match = _SURFACE_ID_RE.search(completion)
    if match and match.group(2) in allowed_surface_ids:
        return match.group(2)
    return default_surface_id


@solver
def measured_generate() -> Solver:
    """Runs `generate` and records call duration and token usage in `state.metadata`."""

    async def solve(state: TaskState, generate: Generate) -> TaskState:
        start_time = time.perf_counter()
        state = await generate(state)
        elapsed = time.perf_counter() - start_time

        output_time = getattr(state.output, "time", None) if state.output else None
        usage = state.output.usage if state.output else None
        cached = (
            (usage.input_tokens_cache_read or 0) + (usage.input_tokens_cache_write or 0)
            if usage
            else 0
        )
        total_input = (usage.input_tokens + cached) if usage else 0
        output_tokens = usage.output_tokens if usage else 0
        reasoning_tokens = (usage.reasoning_tokens or 0) if usage else 0

        state.metadata["inference_duration_seconds"] = (
            output_time if output_time is not None else elapsed
        )
        state.metadata["inference_input_tokens"] = total_input
        state.metadata["inference_output_tokens"] = output_tokens
        state.metadata["inference_cached_tokens"] = cached
        state.metadata["inference_reasoning_tokens"] = reasoning_tokens
        return state

    return solve


@solver
def format_system_prompt(version: str = "1.0") -> Solver:
    """Prepends the Express system prompt (domain, role, workflow, catalog rules)."""

    async def solve(
        state: TaskState, generate: Generate
    ) -> TaskState:  # pylint: disable=unused-argument
        catalogs, examples = await asyncio.to_thread(
            load_sample_catalogs, state.metadata, version=version
        )
        generated_snippet = await asyncio.to_thread(
            generate_express_prompt,
            catalogs,
            version=version,
            examples=examples,
            allowed_messages=state.metadata.get("allowed_messages"),
            surface_id=str((state.metadata.get("allowed_surface_ids") or ["main"])[0]),
        )
        role_description = state.metadata.get("protocol_role") or state.metadata.get(
            "role_description", ""
        )
        workflow_description = state.metadata.get(
            "generation_rules"
        ) or state.metadata.get("workflow_description", "")

        parts: list[str] = []
        if role_description:
            parts.append(str(role_description))
        if workflow_description:
            parts.append(f"## Workflow Description:\n{workflow_description}")
        parts.append(generated_snippet)
        a2ui_prompt = "\n\n".join(parts)

        domain_prompt = str(state.metadata.get("system_prompt", "")).strip()
        if domain_prompt:
            full_prompt = (
                f"## Domain Instructions\n{domain_prompt}\n\n## UI Protocol"
                f" Instructions\n{a2ui_prompt}"
            )
        else:
            full_prompt = a2ui_prompt

        state.messages.insert(0, ChatMessageSystem(content=full_prompt))
        return state

    return solve


async def _generate_accumulating(
    state: TaskState, generate: Generate, measured: Solver
) -> TaskState:
    before = {k: state.metadata.get(k) or 0 for k in _INFERENCE_METADATA_KEYS}
    state = await measured(state, generate)
    for key, previous in before.items():
        state.metadata[key] = (state.metadata.get(key) or 0) + previous
    return state


@solver
def compile_format_payload(
    version: str = "1.0", max_validation_retries: int = 0
) -> Solver:
    """Compiles Express output into A2UI JSON and validates topology, with optional retries."""
    measured = measured_generate()

    async def solve(state: TaskState, generate: Generate) -> TaskState:
        if not state.output or not state.output.completion:
            return state
        catalogs, _ = await asyncio.to_thread(
            load_sample_catalogs, state.metadata, version=version
        )
        allowed_surface_ids: list[str] = list(
            state.metadata.get("allowed_surface_ids") or ["main"]
        )

        async def attempt(
            completion: str,
        ) -> tuple[ExpressParseResult | None, str | None]:
            surface_id = _find_surface_id(completion, allowed_surface_ids)
            try:
                parsed = await asyncio.to_thread(
                    parse_and_validate_express,
                    catalogs,
                    completion,
                    version=version,
                    surface_id=surface_id,
                    allowed_messages=state.metadata.get("allowed_messages"),
                    initial_state=state.metadata.get("initial_state"),
                    stream_chunk_size=state.metadata.get("stream_chunk_size"),
                )
            except Exception as exc:  # pylint: disable=broad-exception-caught
                return None, str(exc)
            return parsed, None

        completion = state.output.completion.strip()
        parsed, error = await attempt(completion)
        state.metadata["pass_at_1"] = error is None

        retries_used = 0
        while error is not None and retries_used < max_validation_retries:
            retries_used += 1
            state.messages.append(
                ChatMessageUser(
                    content=(
                        f"Validation failed: {error}. Fix the A2UI payload and reply"
                        " with the complete corrected payload only."
                    )
                )
            )
            state = await _generate_accumulating(state, generate, measured)
            completion = (
                state.output.completion
                if state.output is not None and state.output.completion
                else ""
            ).strip()
            parsed, error = await attempt(completion)

        state.metadata["pass_at_k"] = error is None
        state.metadata["validation_retries_used"] = retries_used
        if parsed is not None:
            state.metadata["compiled_messages"] = parsed.compiled_jsons
            _set_completion(state, parsed.formatted)
        else:
            _set_completion(
                state,
                f"Compilation/validation failed: {error}\nRaw output:\n{completion}",
            )
        return state

    return solve


def _stage12_score(state: TaskState, value: float, **kwargs: Any) -> Score:
    state.metadata[STAGE12_PASSED_KEY] = value == 1.0
    return Score(value=value, **kwargs)


def _solver_failure_score(state: TaskState) -> Score | None:
    if not state.output:
        return _stage12_score(
            state,
            0.0,
            explanation="No model output (generation failed or was interrupted)",
        )
    answer_text = state.output.completion or ""
    if answer_text.strip().startswith("Compilation/validation failed:"):
        head = (
            answer_text.strip()
            .split("\nRaw output:", 1)[0]
            .split("\nTraceback (most recent call last):", 1)[0]
        )
        detail = head.removeprefix("Compilation/validation failed:").strip()
        explanation = (
            f"Compilation/validation failed: {detail}"
            if detail
            else "Compilation/validation failed:"
        )
        return _stage12_score(state, 0.0, answer=answer_text, explanation=explanation)
    return None


@scorer(metrics=[accuracy()])
def a2ui_scorer(version: str = "1.0") -> Scorer:
    """Scores Stage 1 (Express compile + topology validation) and Stage 2 assertions."""

    async def score(
        state: TaskState, target: Target
    ) -> Score:  # pylint: disable=unused-argument
        early = _solver_failure_score(state)
        if early is not None:
            return early

        compiled = state.metadata.get("compiled_messages")
        if compiled:
            messages = list(compiled)
        else:
            answer_text = state.output.completion or ""
            catalogs, _ = await asyncio.to_thread(
                load_sample_catalogs, state.metadata, version=version
            )
            surface_id = _find_surface_id(
                answer_text, state.metadata.get("allowed_surface_ids") or ["main"]
            )
            try:
                parsed = await asyncio.to_thread(
                    parse_and_validate_express,
                    catalogs,
                    answer_text,
                    version=version,
                    surface_id=surface_id,
                    require_complete_tags=True,
                    allowed_messages=state.metadata.get("allowed_messages"),
                    initial_state=state.metadata.get("initial_state"),
                    stream_chunk_size=state.metadata.get("stream_chunk_size"),
                )
                messages = parsed.compiled_jsons
            except Exception as exc:  # pylint: disable=broad-exception-caught
                return _stage12_score(
                    state, 0.0, answer=answer_text, explanation=str(exc)
                )

        answer = json.dumps(messages, indent=2)
        assertions = state.metadata.get("assertions")
        failures = (
            evaluate_stage2_assertions(messages, assertions) if assertions else []
        )
        if failures:
            return _stage12_score(
                state,
                0.0,
                answer=answer,
                explanation="Stage 2 assertions failed:\n"
                + "\n".join(f"- {f}" for f in failures),
            )
        explanation = "Valid A2UI payload"
        if assertions:
            explanation += "; Stage 2 assertions passed"
        return _stage12_score(state, 1.0, answer=answer, explanation=explanation)

    return score


@scorer(metrics=[accuracy()])
def measured_model_graded_qa(
    model: str | None = None,
    instructions: str | None = None,
    no_judge: bool = False,
) -> Scorer:
    """Runs Inspect's `model_graded_qa` only when Stage 1/2 passed and `no_judge` is False."""
    base_scorer = (
        None if no_judge else model_graded_qa(model=model, instructions=instructions)
    )

    async def score(state: TaskState, target: Target) -> Score:
        if state.metadata.get(STAGE12_PASSED_KEY) is False:
            return Score(value="I", explanation=_JUDGE_SKIPPED_AFTER_FAILURE)
        if base_scorer is None:
            return Score(value="C", explanation=_JUDGE_SKIPPED_NO_JUDGE)

        start_time = time.perf_counter()
        result = await base_scorer(state, target)
        state.metadata["evaluation_duration_seconds"] = time.perf_counter() - start_time
        assert result is not None
        return result

    return score
