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

"""Server-side A2UI v1.0 `callAgentFunction` predicate validation service."""

from __future__ import annotations

import time
from collections.abc import Mapping, Sequence
from typing import Any

from a2ui.core import A2uiValidationError, Catalog
from a2ui.experimental.decision import DecisionModel
from a2ui.experimental.decision.rpc import (
    SessionRateLimiter,
    build_predicate_agent_functions,
)
from a2ui.rpc import RendererToAgentMessageProcessor

from .backend import describe_model
from .contracts import (
    AGENDA_REJECT,
    RPC_CATALOG_ID,
    DecisionRow,
    RpcFunctionResponse,
    ValidationTrace,
)
from .metrics import BatchLogger
from .recording import RecordingDecisionBackend, flatten_recorded_calls
from .surfaces import AGENDA_PREDICATE

_VALIDATION_LABEL = "Is the agenda about the launch?"
_PREDICATE_QID = f"predicate:{AGENDA_PREDICATE.name}"
_GENERIC_ERROR_MESSAGE = "Decision predicate evaluation failed."


def _extract_call_id(envelope: Mapping[str, Any]) -> str:
    call = envelope.get("callAgentFunction")
    if isinstance(call, Mapping):
        raw_id = call.get("functionCallId")
        if isinstance(raw_id, str) and raw_id:
            return raw_id
    return "unknown"


def _extract_input_len(envelope: Mapping[str, Any]) -> int:
    call = envelope.get("callAgentFunction")
    if isinstance(call, Mapping):
        call_fn = call.get("callFunction")
        args = call_fn.get("args") if isinstance(call_fn, Mapping) else call.get("args")
        if isinstance(args, Mapping) and isinstance(args.get("value"), str):
            return len(args["value"])
    return 0


def _scrub_prompt_leakage(text: str) -> str:
    if AGENDA_PREDICATE.question_prompt in text:
        return _GENERIC_ERROR_MESSAGE
    return text


def _synthetic_invalid_args_reply(call_id: str) -> dict[str, Any]:
    return {
        "version": "1.0",
        "agentFunctionResponse": {
            "functionCallId": call_id,
            "error": {
                "code": "INVALID_ARGUMENTS",
                "message": "Invalid agent function call envelope.",
            },
        },
    }


def _find_recorded_yes_prob(
    rec: RecordingDecisionBackend,
    *,
    default_ok: bool,
) -> float:
    _, answers, _ = flatten_recorded_calls(rec.calls)
    for ans in answers:
        if ans.question_id == _PREDICATE_QID:
            return float(ans.yes)
    return 1.0 if default_ok else 0.0


def _trace_from_error_body(err: Any, *, latency_ms: float) -> ValidationTrace:
    code = (
        str(err.get("code"))
        if isinstance(err, Mapping) and err.get("code")
        else "EXECUTION_ERROR"
    )
    raw_msg = (
        str(err.get("message"))
        if isinstance(err, Mapping) and err.get("message")
        else _GENERIC_ERROR_MESSAGE
    )
    return ValidationTrace(
        row=None,
        latency_ms=round(latency_ms, 2),
        ok=None,
        error_code=code,
        message=_scrub_prompt_leakage(raw_msg),
    )


def _trace_from_value_body(
    value: Any,
    rec: RecordingDecisionBackend,
    *,
    latency_ms: float,
) -> ValidationTrace:
    ok = bool(value)
    yes_prob = _find_recorded_yes_prob(rec, default_ok=ok)
    prob = yes_prob if ok else (1.0 - yes_prob)
    row = DecisionRow(
        technique="Validation",
        question_id=_PREDICATE_QID,
        label=_VALIDATION_LABEL,
        answer="yes" if ok else "no",
        prob=round(prob, 2),
        confident=True,
        ok=ok,
    )
    return ValidationTrace(
        row=row,
        latency_ms=round(latency_ms, 2),
        ok=ok,
        error_code=None,
        message="" if ok else AGENDA_REJECT,
    )


def _inspect_rpc_replies(
    replies: Sequence[dict[str, Any]],
    rec: RecordingDecisionBackend,
    *,
    latency_ms: float,
) -> ValidationTrace:
    for msg in replies:
        body = msg.get("agentFunctionResponse")
        if not isinstance(body, Mapping):
            continue
        if "error" in body:
            return _trace_from_error_body(body["error"], latency_ms=latency_ms)
        if "value" in body:
            return _trace_from_value_body(body["value"], rec, latency_ms=latency_ms)
    return ValidationTrace(
        row=None,
        latency_ms=round(latency_ms, 2),
        ok=None,
        error_code="EXECUTION_ERROR",
        message=_GENERIC_ERROR_MESSAGE,
    )


class ValidationService:
    """Executes `agenda_on_topic` RPC calls via `RendererToAgentMessageProcessor`."""

    def __init__(
        self,
        model: DecisionModel,
        logger: BatchLogger,
        *,
        rate_limiter: SessionRateLimiter | None = None,
    ) -> None:
        self._model = model
        self._logger = logger
        self._rate_limiter = (
            rate_limiter
            if rate_limiter is not None
            else SessionRateLimiter(max_calls=30, window_seconds=60.0)
        )

    async def handle_call(
        self,
        envelope: Mapping[str, Any],
        *,
        session_id: str,
    ) -> RpcFunctionResponse:
        """Processes one `callAgentFunction` envelope and logs the validation batch."""
        start = time.perf_counter()
        rec = RecordingDecisionBackend(self._model)
        fns = build_predicate_agent_functions(
            rec,
            (AGENDA_PREDICATE,),
            session_id=session_id,
            rate_limiter=self._rate_limiter,
        )
        catalog = Catalog(RPC_CATALOG_ID, "1.0").copy_with(agent_functions=fns)
        processor = RendererToAgentMessageProcessor(
            [catalog],
            agent_function_timeout=AGENDA_PREDICATE.timeout_seconds,
        )
        model_meta = describe_model(self._model)
        text_len = _extract_input_len(envelope)

        try:
            result = await processor.process_message(dict(envelope))
        except A2uiValidationError:
            elapsed_ms = (time.perf_counter() - start) * 1000.0
            synthetic = _synthetic_invalid_args_reply(_extract_call_id(envelope))
            trace = ValidationTrace(
                row=None,
                latency_ms=round(elapsed_ms, 2),
                ok=None,
                error_code="INVALID_ARGUMENTS",
                message="Invalid agent function call envelope.",
            )
            await self._log_validation(
                model_meta=model_meta,
                text_len=text_len,
                rec=rec,
                trace=trace,
                latency_ms=elapsed_ms,
                outcome="error",
            )
            return RpcFunctionResponse(messages=[synthetic], trace=trace)

        elapsed_ms = (time.perf_counter() - start) * 1000.0
        _, _, recorded_ms = flatten_recorded_calls(rec.calls)
        latency_ms = recorded_ms if rec.calls else elapsed_ms
        dumped_replies = [
            reply.model_dump(by_alias=True, exclude_unset=True)
            for reply in result.replies
        ]
        for reply in dumped_replies:
            body = reply.get("agentFunctionResponse")
            if isinstance(body, dict) and isinstance(body.get("error"), dict):
                raw_err_msg = body["error"].get("message")
                if isinstance(raw_err_msg, str):
                    body["error"]["message"] = _scrub_prompt_leakage(raw_err_msg)

        trace = _inspect_rpc_replies(dumped_replies, rec, latency_ms=latency_ms)
        await self._log_validation(
            model_meta=model_meta,
            text_len=text_len,
            rec=rec,
            trace=trace,
            latency_ms=latency_ms,
            outcome="error" if trace.error_code is not None else "applied",
        )
        return RpcFunctionResponse(messages=dumped_replies, trace=trace)

    async def _log_validation(
        self,
        *,
        model_meta: Any,
        text_len: int,
        rec: RecordingDecisionBackend,
        trace: ValidationTrace,
        latency_ms: float,
        outcome: Any,
    ) -> None:
        questions, _, _ = flatten_recorded_calls(rec.calls)
        answers = (
            [
                {
                    "id": trace.row.question_id,
                    "answer": trace.row.answer,
                    "prob": trace.row.prob,
                }
            ]
            if trace.row is not None
            else []
        )
        entry = self._logger.make_entry(
            backend=model_meta.backend,
            model_id=model_meta.model_id,
            stage="validation",
            text_len=text_len,
            question_ids=[q.id for q in questions],
            answers=answers,
            latency_ms=latency_ms,
            router_skipped=False,
            outcome=outcome,
        )
        await self._logger.append(entry)
