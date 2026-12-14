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

"""Outbound `ReactApp` message transformer and compile/repair loop."""

from __future__ import annotations

import asyncio
from collections import OrderedDict
from collections.abc import Awaitable, Callable, Collection, Mapping, Sequence
import copy
from dataclasses import dataclass, field
import inspect
import logging
import re
import time
from typing import Any, Literal

from a2ui.core import A2uiCatalogError, CatalogApi, to_protocol_version
from a2ui.core.schema import AgentToRendererMessage
from a2ui.inference_formats import to_message_models

from .bindings import ReactAppBindings, callable_by_default, function_definitions
from .catalog import (
    REACT_APP_CATALOG_ID,
    REACT_APP_COMPONENT,
    component_catalog_id,
    react_app_catalog,
    read_typings,
)
from .checks import (
    ALLOWED_MODULES,
    ReactAppDiagnostic,
    ReactAppValidationError,
    check_react_app,
    fill_allowlists,
)
from .compiler import CompileDiagnostic, CompileResult, ReactAppCompilerProtocol

__all__ = [
    "GenerateFn",
    "ReactAppCompile",
    "ReactAppTransformer",
    "ReactAppTransportResult",
    "RepairAttempt",
    "RepairResult",
    "compile_and_repair",
    "compile_diagnostic",
    "extract_source",
    "repair_prompt",
    "repair_react_app",
    "repair_system_instruction",
]

logger = logging.getLogger(__name__)

GenerateFn = Callable[..., Awaitable[str]]
"""Sends one repair prompt to the model (`(prompt)` or `(prompt, system_instruction)`)."""

_MAX_TRACKED_SURFACES = 256
_COMPONENT_ENVELOPES = ("createSurface", "updateComponents")
_NO_CODE_BLOCK_REMINDER = "The reply had no code block. Reply with one ```tsx block."
_FENCE_RE = re.compile(
    r"(?P<fence>`{3,})(?:tsx|ts|typescript|jsx|js|javascript)?[ \t]*\n(.*?)(?P=fence)",
    re.DOTALL,
)
_RAW_STRING_RE = re.compile(r'r"""(.*?)"""', re.DOTALL)
_LICENSE_HEADER_RE = re.compile(r"\A\s*/\*.*?Copyright.*?\*/\s*", re.DOTALL)


def _is_v1_or_later(protocol_version: str) -> bool:
    try:
        canonical = str(to_protocol_version(protocol_version).value)
    except ValueError:
        canonical = protocol_version
    parts = [int(p) for p in canonical.lstrip("vV").split(".") if p.isdigit()]
    return bool(parts) and parts[0] >= 1


def compile_diagnostic(
    diagnostic: CompileDiagnostic,
    *,
    component_id: str | None,
    surface_id: str | None,
) -> ReactAppDiagnostic:
    """Converts a compiler diagnostic into a `ReactAppDiagnostic` on `source`."""
    return ReactAppDiagnostic(
        code="compile_error" if diagnostic.phase == "transpile" else "type_error",
        message=(
            f"line {diagnostic.line}, column {diagnostic.column}: {diagnostic.message}"
        ),
        property_name="source",
        component_id=component_id,
        surface_id=surface_id,
    )


@dataclass(frozen=True)
class ReactAppCompile:
    """Record of compiling one `ReactApp` component inside `ReactAppTransformer`."""

    component_id: str | None
    surface_id: str | None
    source: str
    result: CompileResult
    diagnostics: tuple[ReactAppDiagnostic, ...] = ()
    message_index: int = 0
    envelope: str = ""
    component_index: int = 0
    component: Mapping[str, Any] = field(default_factory=dict)
    original_component: Mapping[str, Any] = field(default_factory=dict)

    @property
    def ok(self) -> bool:
        return not self.diagnostics


@dataclass
class ReactAppTransportResult:
    """Messages, diagnostics, and compile records produced by `ReactAppTransformer.process`."""

    messages: list[AgentToRendererMessage]
    diagnostics: list[ReactAppDiagnostic] = field(default_factory=list)
    compiles: list[ReactAppCompile] = field(default_factory=list)


class ReactAppTransformer:
    """Adds the ReactApp catalog, fills missing allowlists, checks, and compiles apps."""

    def __init__(
        self,
        *,
        on_error: Literal["passthrough", "raise"] = "passthrough",
        compiler: ReactAppCompilerProtocol | None = None,
        bindings: ReactAppBindings | None = None,
        type_errors: Literal["error", "warning"] = "error",
    ) -> None:
        if on_error not in ("passthrough", "raise"):
            raise ValueError(
                f"Invalid on_error policy {on_error!r}; expected 'passthrough' or"
                " 'raise'."
            )
        if type_errors not in ("error", "warning"):
            raise ValueError(
                f"Invalid type_errors policy {type_errors!r}; expected 'error' or"
                " 'warning'."
            )
        self.on_error: Literal["passthrough", "raise"] = on_error
        self.compiler = compiler
        self.bindings = bindings
        self.type_errors: Literal["error", "warning"] = type_errors
        self._surface_catalogs: OrderedDict[str, str | None] = OrderedDict()
        self._functions: frozenset[str] | None = None
        self.last_result: ReactAppTransportResult | None = None

    @property
    def declared_functions(self) -> frozenset[str] | None:
        return self._functions

    def transform_catalogs(self, catalogs: Sequence[CatalogApi]) -> list[CatalogApi]:
        """Adds the ReactApp catalog if missing and records callable function names."""
        for catalog in catalogs:
            if catalog.protocol_version and not _is_v1_or_later(
                str(catalog.protocol_version)
            ):
                bare = str(catalog.protocol_version).lstrip("vV")
                raise A2uiCatalogError(
                    f"Catalog '{catalog.catalog_id}' targets A2UI v{bare}, but"
                    " ReactApp needs v1.0 or later."
                )
        out = list(catalogs)
        if not any(c.catalog_id == REACT_APP_CATALOG_ID for c in out):
            out.append(react_app_catalog())
        self._functions = frozenset(
            name for name, d in function_definitions(out) if callable_by_default(d)
        )
        return out

    def transform_to_transport(
        self,
        messages: Sequence[AgentToRendererMessage],
        *,
        surface_catalogs: Mapping[str, str | None] | None = None,
    ) -> list[AgentToRendererMessage]:
        """Runs structural checks and optional compilation, applying `on_error`."""
        result = self.process(messages, surface_catalogs=surface_catalogs)
        actionable = [d for d in result.diagnostics if d.code != "compile_unavailable"]
        if actionable:
            if self.on_error == "raise":
                raise ReactAppValidationError(actionable)
            logger.warning(
                "Sending ReactApp components that failed their checks:\n%s",
                "\n".join(f"- {d.describe()}" for d in actionable),
            )
        return result.messages

    def check(
        self,
        messages: Sequence[AgentToRendererMessage],
        *,
        surface_catalogs: Mapping[str, str | None] | None = None,
    ) -> list[ReactAppDiagnostic]:
        return self.process(messages, surface_catalogs=surface_catalogs).diagnostics

    def process(
        self,
        messages: Sequence[AgentToRendererMessage],
        *,
        surface_catalogs: Mapping[str, str | None] | None = None,
    ) -> ReactAppTransportResult:
        """Strips model-supplied `compiled`, fills allowlists, checks, and compiles apps."""
        surfaces: OrderedDict[str, str | None] = (
            OrderedDict(surface_catalogs)
            if surface_catalogs is not None
            else self._surface_catalogs
        )
        out: list[AgentToRendererMessage] = []
        diagnostics: list[ReactAppDiagnostic] = []
        compiles: list[ReactAppCompile] = []
        for message_index, message in enumerate(messages):
            msg = message.model_dump(by_alias=True, exclude_none=True)
            self._track_surfaces(msg, surfaces)
            changed = False
            for envelope in _COMPONENT_ENVELOPES:
                body = msg.get(envelope)
                if not isinstance(body, dict):
                    continue
                raw_sid = body.get("surfaceId")
                surface_id = raw_sid if isinstance(raw_sid, str) else None
                components = body.get("components")
                if not isinstance(components, list):
                    continue
                for index, component in enumerate(components):
                    if not self._owns(component, surface_id, surfaces):
                        continue
                    if "compiled" in component:
                        component = {
                            k: v for k, v in component.items() if k != "compiled"
                        }
                        components[index] = component
                        changed = True
                    original_component = copy.deepcopy(component)
                    completed = self.fill_allowlists(component)
                    if completed is not component:
                        component = completed
                        components[index] = component
                        changed = True
                    found = check_react_app(
                        component, surface_id=surface_id, functions=self._functions
                    )
                    source = component.get("source")
                    if (
                        self.compiler is None
                        or not isinstance(source, str)
                        or not source.strip()
                    ):
                        diagnostics += found
                        continue
                    compiled = self._compile(
                        component,
                        surface_id,
                        structural=found,
                        message_index=message_index,
                        envelope=envelope,
                        component_index=index,
                        original_component=original_component,
                    )
                    compiles.append(compiled)
                    diagnostics += compiled.diagnostics
                    if not found and compiled.result.compiled is not None:
                        component["compiled"] = compiled.result.compiled
                        changed = True
            out.append(to_message_models([msg])[0] if changed else message)
        result = ReactAppTransportResult(
            messages=out, diagnostics=diagnostics, compiles=compiles
        )
        self.last_result = result
        return result

    def _compile(
        self,
        component: dict[str, Any],
        surface_id: str | None,
        *,
        structural: Sequence[ReactAppDiagnostic] = (),
        message_index: int = 0,
        envelope: str = "",
        component_index: int = 0,
        original_component: Mapping[str, Any] | None = None,
    ) -> ReactAppCompile:
        assert self.compiler is not None
        raw_id = component.get("id")
        component_id = raw_id if isinstance(raw_id, str) else None
        source = str(component.get("source") or "")
        snapshot = copy.deepcopy(component)
        pre_fill = (
            copy.deepcopy(original_component)
            if original_component is not None
            else copy.deepcopy(component)
        )
        bindings_dts = (
            self.bindings.declarations
            if self.bindings is not None and self.bindings.declarations.strip()
            else None
        )
        try:
            result = self.compiler.compile(source, bindings=bindings_dts)
        except (RuntimeError, OSError) as exc:
            logger.warning(
                "ReactApp %r could not be compiled on the server (%s); sending"
                " without compiled so the frame transpiles it.",
                component_id,
                exc,
            )
            unavailable = ReactAppDiagnostic(
                code="compile_unavailable",
                message=str(exc),
                property_name="source",
                component_id=component_id,
                surface_id=surface_id,
            )
            return ReactAppCompile(
                component_id=component_id,
                surface_id=surface_id,
                source=source,
                result=CompileResult(ok=False, compiled=None),
                diagnostics=(*structural, unavailable),
                message_index=message_index,
                envelope=envelope,
                component_index=component_index,
                component=snapshot,
                original_component=pre_fill,
            )
        diagnostics = [
            *structural,
            *(
                compile_diagnostic(d, component_id=component_id, surface_id=surface_id)
                for d in result.diagnostics
                if d.phase == "transpile" or self.type_errors == "error"
            ),
        ]
        if not structural and result.compiled is not None:
            snapshot["compiled"] = result.compiled
        return ReactAppCompile(
            component_id=component_id,
            surface_id=surface_id,
            source=source,
            result=result,
            diagnostics=tuple(diagnostics),
            message_index=message_index,
            envelope=envelope,
            component_index=component_index,
            component=snapshot,
            original_component=pre_fill,
        )

    @staticmethod
    def fill_allowlists(component: dict[str, Any]) -> dict[str, Any]:
        return fill_allowlists(component)

    @staticmethod
    def _track_surfaces(
        msg: Mapping[str, Any], surfaces: OrderedDict[str, str | None]
    ) -> None:
        deleted = msg.get("deleteSurface")
        if isinstance(deleted, dict) and isinstance(deleted.get("surfaceId"), str):
            surfaces.pop(deleted["surfaceId"], None)
        created = msg.get("createSurface")
        if not isinstance(created, dict):
            return
        surface_id = created.get("surfaceId")
        if not isinstance(surface_id, str):
            return
        catalog_id = created.get("catalogId")
        surfaces[surface_id] = catalog_id if isinstance(catalog_id, str) else None
        surfaces.move_to_end(surface_id)
        if len(surfaces) > _MAX_TRACKED_SURFACES:
            surfaces.popitem(last=False)

    @staticmethod
    def _owns(
        component: Any,
        surface_id: str | None,
        surfaces: Mapping[str, str | None],
    ) -> bool:
        if (
            not isinstance(component, dict)
            or component.get("component") != REACT_APP_COMPONENT
        ):
            return False
        catalog_id = component_catalog_id(component)
        if catalog_id is not None:
            return bool(catalog_id == REACT_APP_CATALOG_ID)
        if surface_id is None or surface_id not in surfaces:
            return True
        return surfaces[surface_id] in (None, REACT_APP_CATALOG_ID)


def _fence_for(text: str) -> str:
    longest = max((len(m.group(0)) for m in re.finditer(r"`+", text)), default=0)
    return "`" * max(3, longest + 1)


@dataclass(frozen=True)
class RepairAttempt:
    """One round of the compile/repair loop."""

    attempt: int
    problems: tuple[str, ...]
    model_ms: int
    compile_ms: int
    ok: bool
    reply_chars: int


@dataclass
class RepairResult:
    """Outcome of `repair_react_app`."""

    ok: bool
    source: str
    compiled: str | None
    problems: list[str] = field(default_factory=list)
    attempts: list[RepairAttempt] = field(default_factory=list)
    total_ms: int = 0
    component_id: str | None = None
    surface_id: str | None = None
    first_problems: list[str] = field(default_factory=list)
    compile_ms: int = 0
    message_index: int = 0
    envelope: str = ""
    component_index: int = 0


def _numbered(source: str) -> str:
    lines = source.split("\n")
    width = len(str(len(lines)))
    return "\n".join(f"{n:>{width}} | {line}" for n, line in enumerate(lines, 1))


def repair_system_instruction(*, bindings: ReactAppBindings | None = None) -> str:
    """Static system instruction with repair rules and `a2ui` module declarations."""
    typings = _LICENSE_HEADER_RE.sub("", read_typings(), count=1).rstrip()
    typings_fence = _fence_for(typings)
    modules = ", ".join(f"`{m}`" for m in ALLOWED_MODULES if m != "react/jsx-runtime")
    parts = [
        (
            "You wrote the source of a ReactApp: a React app in one TSX file that"
            " default-exports `App` and runs in a sandboxed frame. It failed to"
            " compile, type-check or pass structural checks. Fix it."
        ),
        "",
        "Rules:",
        f"- Import only from {modules}.",
        (
            "- Keep what the app does and the data paths and functions it uses; change"
            " only what the problems need."
        ),
        (
            "- Call hooks (`useData`, `useFunction`, `useState`, `useEffect`, etc.)"
            " only at the top level of a component, never inside effects, handlers or"
            " loops."
        ),
        (
            "- Never call `fetch`, `XMLHttpRequest`, `WebSocket` or `EventSource`, and"
            ' never write three double quotes in a row (`"""`).'
        ),
        (
            "- Reply with the complete corrected file in one ```tsx code block, and"
            " nothing else."
        ),
        "",
        "The `a2ui` module:",
        f"{typings_fence}ts",
        typings,
        typings_fence,
    ]
    if bindings is not None and bindings.declarations.strip():
        declarations = bindings.declarations.rstrip()
        decl_fence = _fence_for(declarations)
        parts += [
            "",
            "The `a2ui:bindings` module:",
            f"{decl_fence}ts",
            declarations,
            decl_fence,
        ]
    return "\n".join(parts)


def repair_prompt(
    source: str,
    problems: Sequence[str],
    *,
    bindings: ReactAppBindings | None = None,
    title: str | None = None,
    include_rules: bool = True,
) -> str:
    """Builds the prompt asking the model to fix one failing ReactApp source."""
    where = f" in `{title}`" if title else ""
    numbered = _numbered(source.rstrip("\n"))
    source_fence = _fence_for(numbered)
    user_parts = [
        f"Problems{where}:",
        *(f"- {problem}" for problem in problems),
        "",
        "Source (with line numbers; do not include the line numbers in your reply):",
        f"{source_fence}tsx",
        numbered,
        source_fence,
    ]
    user_text = "\n".join(user_parts)
    if not include_rules:
        return user_text
    return f"{repair_system_instruction(bindings=bindings)}\n\n{user_text}"


def extract_source(reply: str) -> str | None:
    """Extracts TSX code from a fenced code block or `r\"\"\"...\"\"\"` reply."""
    fence = _FENCE_RE.search(reply)
    if fence is not None:
        code = fence.group(2).strip("\n")
        return (code + "\n") if code.strip() else None
    raw = _RAW_STRING_RE.search(reply)
    if raw is not None:
        code = raw.group(1).strip("\n")
        return (code + "\n") if code.strip() else None
    return None


def _check_candidate(
    candidate: str,
    component: Mapping[str, Any] | None,
    functions: Collection[str] | None,
    title: str | None,
) -> list[str]:
    base: dict[str, Any] = {
        k: v
        for k, v in (
            component or {"id": title or "app", "component": REACT_APP_COMPONENT}
        ).items()
        if k != "compiled"
    }
    base["source"] = candidate
    base = fill_allowlists(base)
    return [d.message for d in check_react_app(base, functions=functions)]


def _accepts_system_instruction(generate: GenerateFn) -> bool:
    try:
        params = list(inspect.signature(generate).parameters.values())
    except (TypeError, ValueError):
        return False
    positional = [
        p
        for p in params
        if p.kind
        in (
            inspect.Parameter.POSITIONAL_ONLY,
            inspect.Parameter.POSITIONAL_OR_KEYWORD,
        )
    ]
    has_varargs = any(p.kind == inspect.Parameter.VAR_POSITIONAL for p in params)
    return len(positional) >= 2 or has_varargs


async def _call_generate(
    generate: GenerateFn,
    source: str,
    problems: Sequence[str],
    *,
    bindings: ReactAppBindings | None,
    title: str | None,
) -> str:
    if _accepts_system_instruction(generate):
        system_instruction = repair_system_instruction(bindings=bindings)
        user_prompt = repair_prompt(
            source, problems, bindings=bindings, title=title, include_rules=False
        )
        return await generate(user_prompt, system_instruction)
    full_prompt = repair_prompt(
        source, problems, bindings=bindings, title=title, include_rules=True
    )
    return await generate(full_prompt)


async def repair_react_app(
    source: str,
    problems: Sequence[str],
    *,
    generate: GenerateFn,
    compiler: ReactAppCompilerProtocol,
    bindings: ReactAppBindings | None = None,
    max_attempts: int = 2,
    title: str | None = None,
    component: Mapping[str, Any] | None = None,
    functions: Collection[str] | None = None,
    initial_compiled: str | None = None,
    type_errors: Literal["error", "warning"] = "error",
) -> RepairResult:
    """Iteratively repairs a failing ReactApp source, keeping only strict improvements."""
    started = time.perf_counter()
    declarations = (
        bindings.declarations
        if bindings is not None and bindings.declarations.strip()
        else None
    )
    if initial_compiled is None and component is not None:
        raw_compiled = component.get("compiled")
        if isinstance(raw_compiled, str):
            initial_compiled = raw_compiled
    initial_structural = _check_candidate(source, component, functions, title)
    best_source = source
    best_transpiled = initial_compiled is not None
    best_compiled = initial_compiled if not initial_structural else None
    best_problems = list(problems)
    best_structural_count = len(initial_structural)
    current_source = source
    current_problems = list(problems)
    result = RepairResult(
        ok=False,
        source=best_source,
        compiled=best_compiled,
        problems=list(best_problems),
        component_id=(
            str(component["id"])
            if component is not None and isinstance(component.get("id"), str)
            else title
        ),
        first_problems=list(problems),
    )
    for attempt in range(1, max_attempts + 1):
        sent = tuple(current_problems)
        model_started = time.perf_counter()
        reply = await _call_generate(
            generate,
            current_source,
            current_problems,
            bindings=bindings,
            title=title,
        )
        model_ms = round((time.perf_counter() - model_started) * 1000)
        candidate = extract_source(reply)
        compile_ms = 0
        ok = False
        if candidate is None:
            if not current_problems or current_problems[0] != _NO_CODE_BLOCK_REMINDER:
                current_problems = [_NO_CODE_BLOCK_REMINDER, *current_problems]
        else:
            structural_problems = _check_candidate(
                candidate, component, functions, title
            )
            compile_started = time.perf_counter()
            try:
                compiled = await asyncio.to_thread(
                    compiler.compile, candidate, bindings=declarations
                )
            except (RuntimeError, OSError) as exc:
                compile_ms = round((time.perf_counter() - compile_started) * 1000)
                logger.warning(
                    "ReactApp repair %r compiler error on attempt %d (%s); stopping.",
                    title or "",
                    attempt,
                    exc,
                )
                result.attempts.append(
                    RepairAttempt(
                        attempt=attempt,
                        problems=sent,
                        model_ms=model_ms,
                        compile_ms=compile_ms,
                        ok=False,
                        reply_chars=len(reply),
                    )
                )
                break
            compile_ms = round((time.perf_counter() - compile_started) * 1000)
            actionable_compile = [
                d.describe()
                for d in compiled.diagnostics
                if d.phase == "transpile" or type_errors == "error"
            ]
            candidate_problems = structural_problems + actionable_compile
            ok = not candidate_problems and (
                compiled.ok
                or (type_errors == "warning" and compiled.compiled is not None)
            )
            current_source = candidate
            current_problems = candidate_problems
            candidate_compiled = compiled.compiled if not structural_problems else None
            # Fixing a syntax error (transpile now succeeds) often reveals tsc
            # diagnostics for the first time; keep that progress when structural
            # quality did not regress.
            unlocked_transpile = (
                not best_transpiled
                and compiled.compiled is not None
                and len(structural_problems) <= best_structural_count
            )
            is_better = (
                ok
                or unlocked_transpile
                or (
                    len(candidate_problems) < len(best_problems)
                    and (compiled.compiled is not None or not best_transpiled)
                )
            )
            if is_better:
                best_source = candidate
                best_transpiled = compiled.compiled is not None
                best_compiled = candidate_compiled
                best_problems = list(candidate_problems)
                best_structural_count = len(structural_problems)
        result.attempts.append(
            RepairAttempt(
                attempt=attempt,
                problems=sent,
                model_ms=model_ms,
                compile_ms=compile_ms,
                ok=ok,
                reply_chars=len(reply),
            )
        )
        if ok:
            result.ok = True
            break
    result.source = best_source
    result.compiled = best_compiled
    result.problems = best_problems
    result.total_ms = round((time.perf_counter() - started) * 1000)
    return result


async def compile_and_repair(
    messages: Sequence[AgentToRendererMessage],
    *,
    transformer: ReactAppTransformer,
    generate: GenerateFn,
    max_attempts: int = 2,
) -> tuple[list[AgentToRendererMessage], list[RepairResult]]:
    """Compiles outbound ReactApps and concurrently repairs any failing components."""
    if transformer.compiler is None:
        raise ValueError(
            "compile_and_repair needs a ReactAppTransformer with a compiler."
        )
    compiler = transformer.compiler
    processed = await asyncio.to_thread(transformer.process, messages)
    failing = [
        c
        for c in processed.compiles
        if not c.ok and not any(d.code == "compile_unavailable" for d in c.diagnostics)
    ]
    if not failing:
        return processed.messages, []

    async def repair_one(item: ReactAppCompile) -> RepairResult:
        base_component = item.original_component or item.component
        res = await repair_react_app(
            item.source,
            [d.message for d in item.diagnostics],
            generate=generate,
            compiler=compiler,
            bindings=transformer.bindings,
            max_attempts=max_attempts,
            title=item.component_id,
            component=base_component,
            functions=transformer.declared_functions,
            initial_compiled=item.result.compiled,
            type_errors=transformer.type_errors,
        )
        res.component_id = item.component_id
        res.surface_id = item.surface_id
        res.compile_ms = item.result.round_trip_ms
        res.message_index = item.message_index
        res.envelope = item.envelope
        res.component_index = item.component_index
        return res

    repair_list = list(await asyncio.gather(*(repair_one(item) for item in failing)))
    by_slot = {
        (item.message_index, item.envelope, item.component_index): (item, repair)
        for item, repair in zip(failing, repair_list, strict=True)
    }
    out: list[AgentToRendererMessage] = []
    for message_index, message in enumerate(processed.messages):
        msg: dict[str, Any] = message.model_dump(by_alias=True, exclude_none=True)
        changed = False
        for envelope in _COMPONENT_ENVELOPES:
            body = msg.get(envelope)
            if not isinstance(body, dict):
                continue
            components = body.get("components")
            if not isinstance(components, list):
                continue
            for component_index, component in enumerate(components):
                if not isinstance(component, dict):
                    continue
                entry = by_slot.get((message_index, envelope, component_index))
                if entry is None:
                    continue
                item, repair = entry
                if (
                    repair.source == item.source
                    and repair.compiled == item.component.get("compiled")
                ):
                    continue
                base = (
                    copy.deepcopy(dict(item.original_component))
                    if item.original_component
                    else {k: v for k, v in component.items() if k != "compiled"}
                )
                base["source"] = repair.source
                updated = fill_allowlists(base)
                has_structural = bool(
                    check_react_app(
                        updated,
                        surface_id=item.surface_id,
                        functions=transformer.declared_functions,
                    )
                )
                if repair.compiled is not None and not has_structural:
                    updated["compiled"] = repair.compiled
                else:
                    updated.pop("compiled", None)
                components[component_index] = updated
                changed = True
        out.append(to_message_models([msg])[0] if changed else message)
    return out, repair_list
