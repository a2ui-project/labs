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

"""Lock-then-parallel decision pipeline and incremental A2UI surface projector."""

from __future__ import annotations

import asyncio
import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from a2ui.experimental.decision import (
    DecisionAnswer,
    DecisionBatch,
    DecisionModel,
    DecisionModelError,
    DecisionQuestion,
    QuestionKind,
)
from a2ui.experimental.decision.binder import ToolPointerBinder
from a2ui.experimental.decision.cascade import (
    CascadeBatchFormatter,
    CascadeConfig,
    CascadeTier,
    DecisionCascadeRouter,
    RouteDecision,
)
from a2ui.experimental.decision.gated import GatedTemplateEvaluator, GatedTemplateResult
from a2ui.inference_formats import to_message_dicts

from .backend import describe_model
from .contracts import (
    DEFAULT_THRESHOLD,
    GATE_THRESHOLD,
    PRUNE_THRESHOLD,
    SURFACE_ID,
    BatchOutcome,
    BatchTrace,
    DecisionRow,
    LockState,
    ModelMeta,
    TypeaheadRequest,
    TypeaheadResponse,
)
from .extractors import (
    CandidateExtractor,
    ExtractionResult,
    ExtractorError,
    RegexExtractor,
)
from .metrics import BatchLogger
from .recording import (
    RecordedBatchCall,
    RecordingDecisionBackend,
    flatten_recorded_calls,
)
from .surfaces import (
    MEETING_DEFAULT_DATA,
    ROUTER_TEMPLATES,
    WEEKDAY_CHOICES,
    MeetingCard,
    build_meeting_card_template,
    build_rpc_schema_catalog,
    get_basic_v1_catalog,
)

_BINDER_SLOTS: tuple[str, ...] = ("who", "day", "time", "length", "agenda")
_SLOT_LABELS: dict[str, str] = {
    "who": "Who is it with?",
    "day": "Which day?",
    "time": "What time?",
    "length": "How long?",
    "agenda": "What is it about?",
}
_WEEKDAY_SET: frozenset[str] = frozenset(WEEKDAY_CHOICES)


def _delete_surface_msg(surface_id: str = SURFACE_ID) -> dict[str, Any]:
    return {"version": "1.0", "deleteSurface": {"surfaceId": surface_id}}


def _update_data_msg(
    path: str, value: Any, *, surface_id: str = SURFACE_ID
) -> dict[str, Any]:
    return {
        "version": "1.0",
        "updateDataModel": {
            "surfaceId": surface_id,
            "path": path,
            "value": value,
        },
    }


def _rank_slot_candidates(
    probabilities: Mapping[str, float],
    payload_order: Mapping[str, int],
) -> tuple[str, float]:
    """Selects top candidate, breaking equal-probability ties by payload order."""
    fallback_base = len(payload_order)
    best_opt = ""
    best_prob = -1.0
    best_key: tuple[float, int] | None = None
    for idx, (opt, raw_prob) in enumerate(probabilities.items()):
        prob = float(raw_prob)
        if not math.isfinite(prob) or prob < 0.0:
            continue
        decl_rank = payload_order.get(opt, fallback_base + idx)
        sort_key = (-round(prob, 9), decl_rank)
        if best_key is None or sort_key < best_key:
            best_key = sort_key
            best_opt = opt
            best_prob = prob
    return best_opt, max(0.0, best_prob)


def _extract_slot_name(question_id: str) -> str | None:
    for slot in _BINDER_SLOTS:
        if question_id.endswith(f":{slot}"):
            return slot
    return None


def _resolve_candidate_label(opt: str, payload: Mapping[str, str]) -> str:
    if opt.startswith("/"):
        return payload.get(opt[1:], opt)
    return opt or "none"


def _find_wire_op(
    messages: Sequence[dict[str, Any]], op_name: str
) -> dict[str, Any] | None:
    for msg in messages:
        if op_name in msg:
            return msg
    return None


@dataclass(frozen=True)
class ProjectionResult:
    """Output of projecting binder + gated decisions onto A2UI wire messages."""

    messages: list[dict[str, Any]]
    binding_rows: list[DecisionRow]
    video_visible: bool
    bound_values: dict[str, Any]


class SurfaceProjector:
    """Projects `ToolPointerBinder` and `GatedTemplateEvaluator` results to wire ops."""

    def __init__(
        self,
        *,
        basic_catalog_id: str | None = None,
        surface_id: str = SURFACE_ID,
    ) -> None:
        self._basic_catalog_id = basic_catalog_id or get_basic_v1_catalog().catalog_id
        self._surface_id = surface_id

    def extract_bindings(
        self,
        binder_calls: Sequence[RecordedBatchCall],
        payload: Mapping[str, str],
        *,
        threshold: float,
    ) -> tuple[dict[str, Any], list[DecisionRow]]:
        """Extracts accepted slot values and `Binding` rows from recorded binder calls."""
        payload_order = {f"/{key}": idx for idx, key in enumerate(payload.keys())}
        _, answers, _ = flatten_recorded_calls(binder_calls)
        accepted: dict[str, Any] = {}
        rows: list[DecisionRow] = []
        for ans in answers:
            slot = _extract_slot_name(ans.question_id)
            if slot is None:
                continue
            opt, prob = _rank_slot_candidates(
                ans.distribution.probabilities, payload_order
            )
            confident = prob >= threshold
            display_val = _resolve_candidate_label(opt, payload)
            rows.append(
                DecisionRow(
                    technique="Binding",
                    question_id=ans.question_id,
                    label=_SLOT_LABELS[slot],
                    answer=display_val,
                    prob=round(prob, 2),
                    confident=confident,
                )
            )
            if confident and opt.startswith("/") and opt[1:] in payload:
                self._apply_slot_value(accepted, slot, payload[opt[1:]])
        return accepted, rows

    @staticmethod
    def _apply_slot_value(target: dict[str, Any], slot: str, value: str) -> None:
        target[slot] = value
        if slot == "day":
            target["daySelected"] = [value] if value in _WEEKDAY_SET else []

    def project(
        self,
        *,
        gated_result: GatedTemplateResult,
        binder_calls: Sequence[RecordedBatchCall],
        payload: Mapping[str, str],
        threshold: float,
        surface_mounted: bool,
        prev_video_visible: bool,
    ) -> ProjectionResult:
        """Projects bound slots and gated components onto mount or incremental ops."""
        bound_values, binding_rows = self.extract_bindings(
            binder_calls, payload, threshold=threshold
        )
        gated_dicts = list(to_message_dicts(gated_result.messages))
        video_visible = "video_row" in gated_result.kept_component_ids
        components_msg = _find_wire_op(gated_dicts, "updateComponents")

        if not surface_mounted:
            messages = self._build_mount_messages(
                gated_dicts, components_msg, bound_values
            )
        else:
            messages = self._build_incremental_messages(
                components_msg,
                bound_values,
                video_flipped=(video_visible != prev_video_visible),
            )
        return ProjectionResult(
            messages=messages,
            binding_rows=binding_rows,
            video_visible=video_visible,
            bound_values=bound_values,
        )

    def _build_mount_messages(
        self,
        gated_dicts: Sequence[dict[str, Any]],
        components_msg: dict[str, Any] | None,
        bound_values: Mapping[str, Any],
    ) -> list[dict[str, Any]]:
        create_msg = _find_wire_op(gated_dicts, "createSurface") or {
            "version": "1.0",
            "createSurface": {
                "surfaceId": self._surface_id,
                "catalogId": self._basic_catalog_id,
            },
        }
        initial_data = {
            **MEETING_DEFAULT_DATA,
            **bound_values,
            "agendaValid": False,
        }
        messages: list[dict[str, Any]] = [create_msg]
        if components_msg is not None:
            messages.append(components_msg)
        messages.append(
            _update_data_msg("/", initial_data, surface_id=self._surface_id)
        )
        return messages

    def _build_incremental_messages(
        self,
        components_msg: dict[str, Any] | None,
        bound_values: Mapping[str, Any],
        *,
        video_flipped: bool,
    ) -> list[dict[str, Any]]:
        messages: list[dict[str, Any]] = []
        if video_flipped and components_msg is not None:
            messages.append(components_msg)
        for key, value in bound_values.items():
            messages.append(
                _update_data_msg(f"/{key}", value, surface_id=self._surface_id)
            )
        return messages


def _is_template_locked(req: TypeaheadRequest, text: str) -> bool:
    return (
        req.locked_template == "meeting"
        and bool(req.locked_prefix)
        and text.lower().startswith(req.locked_prefix.lower())
        and len(text) >= len(req.locked_prefix)
    )


def _build_gate_row(ans: DecisionAnswer) -> DecisionRow:
    yes_prob = float(ans.yes)
    needs_ui = yes_prob >= GATE_THRESHOLD
    prob = yes_prob if needs_ui else (1.0 - yes_prob)
    return DecisionRow(
        technique="Gate",
        question_id=ans.question_id,
        label="Need a screen?",
        answer="yes" if needs_ui else "no",
        prob=round(prob, 2),
        confident=True,
    )


def _build_template_row(ans: DecisionAnswer, threshold: float) -> DecisionRow:
    choice, prob = ans.top()
    label = choice or "none"
    return DecisionRow(
        technique="Template",
        question_id=ans.question_id,
        label="Which card?",
        answer=label,
        prob=round(prob, 2),
        confident=(prob >= threshold),
    )


def _build_router_rows(
    answers: Sequence[DecisionAnswer],
    *,
    threshold: float,
) -> list[DecisionRow]:
    rows: list[DecisionRow] = []
    for ans in answers:
        if ans.question_id == "gate:needs_ui":
            rows.append(_build_gate_row(ans))
        elif ans.question_id == "route:template":
            rows.append(_build_template_row(ans, threshold))
    return rows


def _build_pruning_row(kept_names: list[str], total_components: int) -> DecisionRow:
    return DecisionRow(
        technique="Pruning",
        question_id="prune:0:*",
        label="Which components to keep?",
        answer=f"{len(kept_names)} of {total_components}",
        prob=None,
        confident=True,
        kept=kept_names,
    )


def _build_gated_part_rows(
    gated_calls: Sequence[RecordedBatchCall],
    gated_result: GatedTemplateResult,
    *,
    threshold: float,
) -> list[DecisionRow]:
    _, answers, _ = flatten_recorded_calls(gated_calls)
    video_visible = "video_row" in gated_result.kept_component_ids
    rows: list[DecisionRow] = []
    for ans in answers:
        if not ans.question_id.startswith("gate:"):
            continue
        yes_prob = float(ans.yes)
        prob = yes_prob if video_visible else (1.0 - yes_prob)
        rows.append(
            DecisionRow(
                technique="Gated part",
                question_id=ans.question_id,
                label="Show a video link?",
                answer="yes" if video_visible else "no",
                prob=round(prob, 2),
                confident=(prob >= threshold),
            )
        )
    return rows


def _build_tier_question(
    has_templates: bool, allow_sandbox_app: bool
) -> DecisionQuestion:
    entries: list[tuple[str, str]] = []
    if has_templates:
        entries.append((
            CascadeTier.TEMPLATE.value,
            "Match a pre-registered UI surface template directly.",
        ))
    entries.append((
        CascadeTier.PRUNED_CATALOG.value,
        "Generate a UI surface with a pruned component subset.",
    ))
    entries.append((
        CascadeTier.FULL_CATALOG.value,
        "Generate a UI surface with the full component catalogs.",
    ))
    if allow_sandbox_app:
        entries.append((
            CascadeTier.SANDBOX_APP.value,
            "Launch an interactive sandbox app beyond standard components.",
        ))
    return DecisionQuestion(
        id="route:tier",
        kind=QuestionKind.CHOICE,
        prompt="Which rendering tier best fits this request?",
        options=tuple(k for k, _ in entries),
        option_texts=tuple(d for _, d in entries),
        allow_none=False,
    )


def _build_prune_questions(
    catalogs: Sequence[Any], graph: Any
) -> list[DecisionQuestion]:
    questions: list[DecisionQuestion] = []
    for cid_idx, catalog in enumerate(catalogs):
        for comp_name in catalog.components:
            spec = graph.get_component_by_key((catalog.catalog_id, comp_name))
            desc = spec.description if spec is not None and spec.description else ""
            prompt = (
                f"Keep component '{comp_name}' ({desc}) for this UI?"
                if desc
                else f"Keep component '{comp_name}' for this UI?"
            )
            questions.append(
                DecisionQuestion(
                    id=f"prune:{cid_idx}:{comp_name}",
                    kind=QuestionKind.BOOLEAN,
                    prompt=prompt,
                )
            )
    return questions


def typeahead_cascade_batch_formatter(
    *,
    prompt: str,
    catalogs: Sequence[Any],
    graph: Any,
    templates: Sequence[Any],
    config: CascadeConfig,
    latency_budget_ms: float | None,
    allow_sandbox_app: bool,
    include_tier: bool,
    include_prune: bool,
    context: Mapping[str, Any] | None,
    conversation: Sequence[Any],
    input_parts: Sequence[Any],
) -> DecisionBatch:
    """Formats cascade router batches for live typeahead input."""
    del config
    questions: list[DecisionQuestion] = [
        DecisionQuestion(
            id="gate:needs_ui",
            kind=QuestionKind.BOOLEAN,
            prompt=(
                "Has the user typed a complete, clear request that benefits from"
                " an interactive UI card or form (not an incomplete word fragment"
                " or a plain factual question)?"
            ),
            context={
                "yes": (
                    "The input states a complete interactive task (such as"
                    " scheduling a meeting or splitting a bill)."
                ),
                "no": (
                    "The input is an incomplete word fragment, a single partial"
                    " word, or a factual question best answered in plain text."
                ),
            },
        )
    ]
    if include_tier:
        questions.append(_build_tier_question(bool(templates), allow_sandbox_app))
    if templates:
        questions.append(
            DecisionQuestion(
                id="route:template",
                kind=QuestionKind.CHOICE,
                prompt=(
                    "Which registered UI surface template clearly matches this request?"
                ),
                options=tuple(t.id for t in templates),
                option_texts=tuple(t.description for t in templates),
                allow_none=True,
            )
        )
    if include_prune and graph is not None:
        questions.extend(_build_prune_questions(catalogs, graph))
    catalog_summary = ", ".join(
        f"{cat.catalog_id} ({len(cat.components)} components)" for cat in catalogs
    )
    state_parts = [
        f"User input (live typing): {prompt}",
        f"Catalogs: {catalog_summary}",
        f"Registered templates: {len(templates)}",
        f"Sandbox app allowed: {allow_sandbox_app}",
    ]
    if latency_budget_ms is not None:
        state_parts.append(f"Latency budget (ms): {latency_budget_ms:.1f}")
    return DecisionBatch(
        shared_context=dict(context) if context is not None else {},
        questions=tuple(questions),
        state="\n".join(state_parts),
        conversation=tuple(conversation),
        input_parts=tuple(input_parts),
    )


def _serialize_trace_answers(rows: Sequence[DecisionRow]) -> list[dict[str, Any]]:
    return [
        {"id": row.question_id, "answer": row.answer, "prob": row.prob} for row in rows
    ]


class LockThenParallelPipeline:
    """Two-phase typeahead decision pipeline implementing `TypeaheadPipeline`."""

    def __init__(
        self,
        model: DecisionModel,
        logger: BatchLogger,
        *,
        threshold: float = DEFAULT_THRESHOLD,
        batch_formatter: CascadeBatchFormatter | None = None,
        extractor: CandidateExtractor | None = None,
    ) -> None:
        self._model = model
        self._logger = logger
        self._threshold = threshold
        self._batch_formatter = batch_formatter or typeahead_cascade_batch_formatter
        self._extractor: CandidateExtractor = (
            extractor if extractor is not None else RegexExtractor()
        )
        self._basic_catalog = get_basic_v1_catalog()
        self._rpc_schema_catalog = build_rpc_schema_catalog()
        self._meeting_template = build_meeting_card_template(threshold=threshold)
        self._projector = SurfaceProjector(
            basic_catalog_id=self._basic_catalog.catalog_id,
            surface_id=SURFACE_ID,
        )

    async def run_turn(
        self,
        req: TypeaheadRequest,
        *,
        session_id: str,
    ) -> TypeaheadResponse:
        """Executes one typeahead turn and returns A2UI messages plus batch trace."""
        text = req.text.strip()
        model_meta = describe_model(self._model)
        if not text:
            return self._empty_response(req, model_meta)

        is_locked = _is_template_locked(req, text)
        router_calls: list[RecordedBatchCall] = []
        router_rows: list[DecisionRow] = []
        locked_prefix = req.locked_prefix

        if not is_locked:
            early_response, router_calls, router_rows = await self._run_router_phase(
                req, text, model_meta
            )
            if early_response is not None:
                return early_response
            locked_prefix = text

        return await self._run_parallel_phase(
            req=req,
            text=text,
            session_id=session_id,
            model_meta=model_meta,
            is_locked=is_locked,
            locked_prefix=locked_prefix,
            router_calls=router_calls,
            router_rows=router_rows,
        )

    def _empty_response(
        self, req: TypeaheadRequest, model_meta: ModelMeta
    ) -> TypeaheadResponse:
        messages = [_delete_surface_msg()] if req.surface_mounted else []
        return TypeaheadResponse(
            messages=messages,
            trace=BatchTrace(threshold=self._threshold),
            lock=LockState(),
            mode="empty",
            model=model_meta,
        )

    async def _run_router_phase(
        self,
        req: TypeaheadRequest,
        text: str,
        model_meta: ModelMeta,
    ) -> tuple[TypeaheadResponse | None, list[RecordedBatchCall], list[DecisionRow]]:
        rec_router = RecordingDecisionBackend(self._model)
        router = DecisionCascadeRouter(
            rec_router,
            templates=ROUTER_TEMPLATES,
            config=CascadeConfig(
                needs_ui_threshold=GATE_THRESHOLD,
                template_min_confidence=self._threshold,
                prune_threshold=PRUNE_THRESHOLD,
                batch_formatter=self._batch_formatter,
            ),
        )
        try:
            decision = await router.route(
                text,
                [self._basic_catalog],
                latency_budget_ms=req.latency_budget_ms,
            )
        except DecisionModelError:
            await self._log_error(
                model_meta=model_meta,
                stage="router",
                text_len=len(text),
                calls=rec_router.calls,
                router_skipped=False,
            )
            raise

        _, answers, router_ms = flatten_recorded_calls(rec_router.calls)
        router_rows = _build_router_rows(answers, threshold=self._threshold)

        if decision.tier is CascadeTier.TEMPLATE and decision.template_id == "meeting":
            return None, rec_router.calls, router_rows

        response = await self._build_non_card_response(
            req=req,
            text=text,
            decision=decision,
            router_calls=rec_router.calls,
            router_rows=router_rows,
            router_ms=router_ms,
            model_meta=model_meta,
        )
        return response, rec_router.calls, router_rows

    async def _build_non_card_response(
        self,
        *,
        req: TypeaheadRequest,
        text: str,
        decision: RouteDecision[Any],
        router_calls: Sequence[RecordedBatchCall],
        router_rows: list[DecisionRow],
        router_ms: float,
        model_meta: ModelMeta,
    ) -> TypeaheadResponse:
        questions, _, _ = flatten_recorded_calls(router_calls)
        messages = [_delete_surface_msg()] if req.surface_mounted else []

        if decision.tier is CascadeTier.TEXT_ONLY:
            await self._log_batch(
                model_meta=model_meta,
                stage="router",
                text_len=len(text),
                question_ids=[q.id for q in questions],
                rows=router_rows,
                latency_ms=router_ms,
                router_skipped=False,
                outcome="abstained",
            )
            return TypeaheadResponse(
                messages=messages,
                trace=BatchTrace(
                    rows=router_rows,
                    question_count=len(questions),
                    latency_ms=round(router_ms, 2),
                    router_skipped=False,
                    threshold=self._threshold,
                ),
                lock=LockState(),
                mode="text_only",
                model=model_meta,
            )

        kept_names = (
            sorted(decision.catalogs[0].components)
            if decision.catalogs
            else sorted(self._basic_catalog.components)
        )
        rows = [
            *router_rows,
            _build_pruning_row(kept_names, len(self._basic_catalog.components)),
        ]
        await self._log_batch(
            model_meta=model_meta,
            stage="router",
            text_len=len(text),
            question_ids=[q.id for q in questions],
            rows=rows,
            latency_ms=router_ms,
            router_skipped=False,
            outcome="fallback",
        )
        return TypeaheadResponse(
            messages=messages,
            trace=BatchTrace(
                rows=rows,
                question_count=len(questions),
                latency_ms=round(router_ms, 2),
                router_skipped=False,
                threshold=self._threshold,
                kept_components=kept_names,
            ),
            lock=LockState(),
            mode="fallback",
            model=model_meta,
        )

    async def _run_parallel_phase(
        self,
        *,
        req: TypeaheadRequest,
        text: str,
        session_id: str,
        model_meta: ModelMeta,
        is_locked: bool,
        locked_prefix: str,
        router_calls: Sequence[RecordedBatchCall],
        router_rows: Sequence[DecisionRow],
    ) -> TypeaheadResponse:
        rec_binder = RecordingDecisionBackend(self._model)
        rec_gated = RecordingDecisionBackend(self._model)
        stage = "locked_parallel" if is_locked else "router_and_parallel"
        extraction: ExtractionResult | None = None

        try:
            extraction = await self._extractor.extract(text, session_id=session_id)
            payload = extraction.candidates
            gated_result = await self._execute_parallel_branches(
                text=text,
                payload=payload,
                rec_binder=rec_binder,
                rec_gated=rec_gated,
            )
        except (DecisionModelError, ExtractorError):
            await self._log_error(
                model_meta=model_meta,
                stage=stage,
                text_len=len(text),
                calls=[*router_calls, *rec_binder.calls, *rec_gated.calls],
                router_skipped=is_locked,
                extractor_backend=self._extractor.meta.backend,
                extractor_ms=extraction.latency_ms if extraction is not None else 0.0,
            )
            raise

        projection = self._projector.project(
            gated_result=gated_result,
            binder_calls=rec_binder.calls,
            payload=payload,
            threshold=self._threshold,
            surface_mounted=req.surface_mounted,
            prev_video_visible=req.video_visible,
        )
        gated_rows = _build_gated_part_rows(
            rec_gated.calls, gated_result, threshold=self._threshold
        )
        all_rows = [*router_rows, *projection.binding_rows, *gated_rows]
        router_qs, _, router_ms = flatten_recorded_calls(router_calls)
        binder_qs, _, binder_ms = flatten_recorded_calls(rec_binder.calls)
        gated_qs, _, gated_ms = flatten_recorded_calls(rec_gated.calls)
        all_qids = [q.id for q in (*router_qs, *binder_qs, *gated_qs)]
        total_ms = router_ms + max(binder_ms, gated_ms)

        await self._log_batch(
            model_meta=model_meta,
            stage=stage,
            text_len=len(text),
            question_ids=all_qids,
            rows=all_rows,
            latency_ms=total_ms,
            router_skipped=is_locked,
            outcome="applied",
            extractor_backend=extraction.meta.backend,
            extractor_ms=extraction.latency_ms,
            extractor_cached=extraction.cached,
        )
        return TypeaheadResponse(
            messages=projection.messages,
            trace=BatchTrace(
                rows=all_rows,
                question_count=len(all_qids),
                latency_ms=round(total_ms, 2),
                router_skipped=is_locked,
                threshold=self._threshold,
                extractor=extraction.meta,
                extractor_ms=round(extraction.latency_ms, 2),
                extractor_cached=extraction.cached,
            ),
            lock=LockState(
                locked_template="meeting",
                locked_prefix=locked_prefix,
                surface_mounted=True,
                video_visible=projection.video_visible,
                router_skipped=is_locked,
            ),
            mode="card",
            model=model_meta,
        )

    async def _execute_parallel_branches(
        self,
        *,
        text: str,
        payload: Mapping[str, str],
        rec_binder: RecordingDecisionBackend,
        rec_gated: RecordingDecisionBackend,
    ) -> GatedTemplateResult:
        evaluator = GatedTemplateEvaluator(
            rec_gated,
            transport_catalogs=[self._basic_catalog, self._rpc_schema_catalog],
            templates=[self._meeting_template],
            min_confidence=self._threshold,
        )
        gated_coro = evaluator.evaluate(
            "meeting_card",
            text,
            payload,
            surface_id=SURFACE_ID,
            renderer_state=None,
        )
        if not payload:
            return await gated_coro

        binder = ToolPointerBinder(
            rec_binder,
            transport_catalogs=[self._basic_catalog],
            macros=[MeetingCard],
            min_confidence=self._threshold,
        )
        binder_coro = binder.fill_macro(
            text,
            payload,
            macro_name="MeetingCard",
            surface_id=SURFACE_ID,
            renderer_state=None,
        )
        _, gated_result = await asyncio.gather(binder_coro, gated_coro)
        return gated_result

    async def _log_batch(
        self,
        *,
        model_meta: ModelMeta,
        stage: str,
        text_len: int,
        question_ids: list[str],
        rows: Sequence[DecisionRow],
        latency_ms: float,
        router_skipped: bool,
        outcome: BatchOutcome,
        extractor_backend: str = "",
        extractor_ms: float = 0.0,
        extractor_cached: bool = False,
    ) -> None:
        below_count = sum(1 for row in rows if not row.confident)
        entry = self._logger.make_entry(
            backend=model_meta.backend,
            model_id=model_meta.model_id,
            stage=stage,
            text_len=text_len,
            question_ids=question_ids,
            answers=_serialize_trace_answers(rows),
            latency_ms=latency_ms,
            router_skipped=router_skipped,
            outcome=outcome,
            below_threshold_count=below_count,
            extractor_backend=extractor_backend,
            extractor_ms=extractor_ms,
            extractor_cached=extractor_cached,
        )
        await self._logger.append(entry)

    async def _log_error(
        self,
        *,
        model_meta: ModelMeta,
        stage: str,
        text_len: int,
        calls: Sequence[RecordedBatchCall],
        router_skipped: bool,
        extractor_backend: str = "",
        extractor_ms: float = 0.0,
    ) -> None:
        questions, _, total_ms = flatten_recorded_calls(calls)
        entry = self._logger.make_entry(
            backend=model_meta.backend,
            model_id=model_meta.model_id,
            stage=stage,
            text_len=text_len,
            question_ids=[q.id for q in questions],
            answers=[],
            latency_ms=total_ms,
            router_skipped=router_skipped,
            outcome="error",
            extractor_backend=extractor_backend,
            extractor_ms=extractor_ms,
        )
        await self._logger.append(entry)
