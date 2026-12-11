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

"""FastAPI application for the Card Dealer (Prose Upgrader) demo."""

from __future__ import annotations

import logging
import os
import threading
import time
from collections import defaultdict, deque
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

os.environ.setdefault("A2UI_SUPPRESS_EXPERIMENTAL_FEATURE_WARNINGS", "1")

from a2ui.experimental.decision import DecisionModel, DecisionModelError
from a2ui.experimental.decision.prose import FieldExtractionError, FieldExtractor
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles

from .backend import (
    describe_decision_model,
    get_decision_threshold,
    load_decision_model,
    resolve_backend_kind,
)
from .chat_agent import (
    CHAT_SYSTEM_PROMPT,
    ChatAgentError,
    PlainTextChatAgent,
    get_chat_model_name,
)
from .extractors import build_field_extractor
from .metrics import BatchMetricsLogger
from .schemas import (
    DEFAULT_GATE_THRESHOLD,
    ChatRequest,
    ConfigResponse,
    ErrorResponse,
    ProseRequest,
    UpgradeResponse,
)
from .templates import SAMPLE_FIXTURES
from .upgrader import UpgraderService

LOGGER = logging.getLogger("card_dealer")

DEFAULT_RATE_LIMIT_RPM = 60
DEFAULT_ALLOWED_HOSTS = ("127.0.0.1", "localhost", "testserver")
ALLOWED_HOSTS = DEFAULT_ALLOWED_HOSTS
ALLOWED_ORIGINS = (
    "http://127.0.0.1:5173",
    "http://localhost:5173",
    "http://127.0.0.1:8010",
    "http://localhost:8010",
)

CONTENT_SECURITY_POLICY = (
    "default-src 'self'; "
    "script-src 'self'; "
    "style-src 'self' https://fonts.googleapis.com; "
    "style-src-attr 'unsafe-inline'; "
    "font-src 'self' https://fonts.gstatic.com; "
    "img-src 'self' data:; "
    "connect-src 'self'; "
    "frame-ancestors 'none'; "
    "object-src 'none'"
)

CLIENT_DIST_DIR = Path(__file__).resolve().parent.parent / "client" / "dist"


class SlidingWindowRateLimiter:
    """Thread-safe in-memory per-client sliding-window request limiter."""

    def __init__(
        self,
        max_requests: int,
        window_seconds: float = 60.0,
        cleanup_interval: int = 100,
    ) -> None:
        self._max_requests = max(1, max_requests)
        self._window_seconds = window_seconds
        self._cleanup_interval = max(1, cleanup_interval)
        self._cleanup_counter = 0
        self._buckets: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def _prune_stale_buckets(self, cutoff: float) -> None:
        """Removes expired timestamps and drops empty client buckets."""
        for key in list(self._buckets):
            bucket = self._buckets[key]
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if not bucket:
                del self._buckets[key]

    def allow(self, client_key: str) -> bool:
        """Returns True if `client_key` is within quota, recording the hit."""
        now = time.monotonic()
        cutoff = now - self._window_seconds
        with self._lock:
            self._cleanup_counter += 1
            if self._cleanup_counter >= self._cleanup_interval:
                self._cleanup_counter = 0
                self._prune_stale_buckets(cutoff)
            bucket = self._buckets[client_key]
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= self._max_requests:
                return False
            bucket.append(now)
            return True


@dataclass
class AppRuntime:
    """Live runtime dependencies owned by the FastAPI lifespan."""

    decision_model: DecisionModel
    is_standin_model: bool
    backend_kind: str
    decision_model_id: str
    extractor: FieldExtractor
    is_standin_extractor: bool
    upgrader: UpgraderService
    chat_agent: PlainTextChatAgent | None
    chat_model_id: str
    threshold: float
    genai_client: Any | None
    rate_limiter: SlidingWindowRateLimiter
    _turn_counter: int = 0
    _turn_lock: threading.Lock = field(default_factory=threading.Lock)

    def next_chat_surface_id(self) -> str:
        """Returns a unique `card_turn_<N>` surface ID for Live Chat turns."""
        with self._turn_lock:
            self._turn_counter += 1
            return f"card_turn_{self._turn_counter}"


def _read_allowed_hosts() -> list[str]:
    """Resolves allowed `Host` headers from `CARD_DEALER_ALLOWED_HOSTS` or defaults."""
    raw = os.environ.get("CARD_DEALER_ALLOWED_HOSTS", "").strip()
    if not raw:
        return list(DEFAULT_ALLOWED_HOSTS)
    hosts = [host.strip() for host in raw.split(",") if host.strip()]
    return hosts or list(DEFAULT_ALLOWED_HOSTS)


def _read_rate_limit_rpm(override: int | None) -> int:
    """Resolves per-minute request limit from override or env var."""
    if override is not None:
        return max(1, override)
    raw = os.environ.get("CARD_DEALER_RATE_LIMIT_RPM", "").strip()
    if not raw:
        return DEFAULT_RATE_LIMIT_RPM
    try:
        return max(1, int(raw))
    except ValueError:
        return DEFAULT_RATE_LIMIT_RPM


def _create_genai_client() -> Any | None:
    """Builds a `google.genai.Client` when Gemini credentials are configured."""
    use_vertexai = os.environ.get("GOOGLE_GENAI_USE_VERTEXAI") == "TRUE"
    api_key = os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")
    if not use_vertexai and not api_key:
        return None
    from google import genai

    if use_vertexai:
        return genai.Client(vertexai=True)
    return genai.Client(api_key=api_key)


async def _close_runtime(runtime: AppRuntime) -> None:
    """Closes async HTTP clients owned by `runtime`."""
    close_model = getattr(runtime.decision_model, "aclose", None)
    if callable(close_model):
        await close_model()
    aio_client = getattr(runtime.genai_client, "aio", None)
    close_genai = getattr(aio_client, "aclose", None)
    if callable(close_genai):
        await close_genai()


def _error_response(status_code: int, *, error: str, code: str) -> JSONResponse:
    """Serializes a structured `ErrorResponse` JSON payload."""
    payload = ErrorResponse(error=error, code=code).model_dump()
    return JSONResponse(status_code=status_code, content=payload)


def _client_key(request: Request) -> str:
    """Returns a rate-limit key scoped to the connecting client host."""
    return request.client.host if request.client else "local"


def _build_runtime(
    *,
    decision_model: DecisionModel | None,
    is_standin_model: bool | None,
    extractor: FieldExtractor | None,
    is_standin_extractor: bool | None,
    chat_agent: PlainTextChatAgent | None,
    log_path: str | Path | None,
    rate_limit_rpm: int | None,
) -> AppRuntime:
    """Constructs `AppRuntime` from explicit test doubles or live env config."""
    threshold = get_decision_threshold()
    fallback_kind = resolve_backend_kind()
    if decision_model is None:
        loaded_model, loaded_standin = load_decision_model()
    else:
        loaded_model = decision_model
        loaded_standin = bool(is_standin_model)

    backend_kind, decision_model_id = describe_decision_model(
        loaded_model, fallback_kind
    )
    genai_client = (
        None
        if (extractor is not None and chat_agent is not None)
        else _create_genai_client()
    )

    if extractor is None:
        active_extractor, ext_standin = build_field_extractor(
            backend_kind, genai_client
        )
    else:
        active_extractor = extractor
        ext_standin = bool(is_standin_extractor)

    active_chat_agent = chat_agent
    if active_chat_agent is None and genai_client is not None:
        active_chat_agent = PlainTextChatAgent(genai_client)
    chat_model_id = (
        active_chat_agent.model_id
        if active_chat_agent is not None
        else get_chat_model_name()
    )

    metrics_logger = BatchMetricsLogger(log_path=log_path)
    upgrader = UpgraderService(
        loaded_model,
        active_extractor,
        threshold=threshold,
        is_standin_model=loaded_standin,
        is_standin_extractor=ext_standin,
        metrics_logger=metrics_logger,
        chat_model=chat_model_id,
    )
    return AppRuntime(
        decision_model=loaded_model,
        is_standin_model=loaded_standin,
        backend_kind=backend_kind,
        decision_model_id=decision_model_id,
        extractor=active_extractor,
        is_standin_extractor=ext_standin,
        upgrader=upgrader,
        chat_agent=active_chat_agent,
        chat_model_id=chat_model_id,
        threshold=threshold,
        genai_client=genai_client,
        rate_limiter=SlidingWindowRateLimiter(_read_rate_limit_rpm(rate_limit_rpm)),
    )


async def _add_security_headers(request: Request, call_next: Any) -> Response:
    """Attaches standard security headers to every HTTP response."""
    response: Response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Content-Security-Policy"] = CONTENT_SECURITY_POLICY
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


async def _run_upgrade_or_502(
    runtime: AppRuntime,
    prose: str,
    *,
    user_query: str,
    surface_id: str | None,
    mode: Any,
    chat_ms: float | None = None,
) -> UpgradeResponse | JSONResponse:
    """Runs `UpgraderService.upgrade_prose` and maps upstream failures to 502."""
    try:
        return await runtime.upgrader.upgrade_prose(
            prose,
            user_query=user_query,
            surface_id=surface_id,
            mode=mode,
            chat_ms=chat_ms,
        )
    except DecisionModelError:
        LOGGER.exception("Decision backend failed during /api/%s", mode)
        return _error_response(
            502,
            error="Decision backend request failed.",
            code="DECISION_MODEL_ERROR",
        )
    except FieldExtractionError as exc:
        LOGGER.exception("Field extractor failed during /api/%s", mode)
        return _error_response(
            502,
            error="Field extraction failed.",
            code=exc.code,
        )


async def _handle_config(request: Request) -> ConfigResponse:
    """Returns active backend metadata, unmodified system prompt, and samples."""
    runtime: AppRuntime = request.app.state.runtime
    return ConfigResponse(
        decision_backend=runtime.backend_kind,
        decision_model=runtime.decision_model_id,
        extractor_model=runtime.extractor.model_id,
        chat_model=runtime.chat_model_id,
        threshold=runtime.threshold,
        gate_threshold=DEFAULT_GATE_THRESHOLD,
        is_standin=runtime.is_standin_model,
        is_standin_extractor=runtime.is_standin_extractor,
        has_llm_key=runtime.chat_agent is not None,
        system_prompt=CHAT_SYSTEM_PROMPT,
        samples=list(SAMPLE_FIXTURES),
    )


async def _handle_prose(
    body: ProseRequest, request: Request
) -> UpgradeResponse | JSONResponse:
    """Upgrades directly supplied prose into an A2UI v1.0 card or abstains."""
    runtime: AppRuntime = request.app.state.runtime
    if not runtime.rate_limiter.allow(_client_key(request)):
        return _error_response(
            429,
            error="Rate limit exceeded. Please wait before retrying.",
            code="RATE_LIMIT_EXCEEDED",
        )
    return await _run_upgrade_or_502(
        runtime,
        body.text,
        user_query=body.user_query,
        surface_id=body.surface_id,
        mode="prose",
    )


async def _handle_chat(
    body: ChatRequest, request: Request
) -> UpgradeResponse | JSONResponse:
    """Runs the unmodified plain-text chat agent, then upgrades its reply."""
    runtime: AppRuntime = request.app.state.runtime
    if not runtime.rate_limiter.allow(_client_key(request)):
        return _error_response(
            429,
            error="Rate limit exceeded. Please wait before retrying.",
            code="RATE_LIMIT_EXCEEDED",
        )
    if runtime.chat_agent is None:
        return _error_response(
            503,
            error=(
                "Live Chat requires GEMINI_API_KEY, GOOGLE_API_KEY, or "
                "GOOGLE_GENAI_USE_VERTEXAI=TRUE."
            ),
            code="LLM_KEY_MISSING",
        )
    try:
        reply_text, chat_ms = await runtime.chat_agent.reply(body.message, body.history)
    except ChatAgentError as exc:
        LOGGER.exception("Chat agent failed during /api/chat")
        return _error_response(
            502,
            error="Chat model request failed.",
            code=exc.code,
        )
    surface_id = body.surface_id or runtime.next_chat_surface_id()
    return await _run_upgrade_or_502(
        runtime,
        reply_text,
        user_query=body.message,
        surface_id=surface_id,
        mode="chat",
        chat_ms=chat_ms,
    )


def create_app(
    *,
    decision_model: DecisionModel | None = None,
    is_standin_model: bool | None = None,
    extractor: FieldExtractor | None = None,
    is_standin_extractor: bool | None = None,
    chat_agent: PlainTextChatAgent | None = None,
    log_path: str | Path | None = None,
    rate_limit_rpm: int | None = None,
    dist_dir: Path | None = CLIENT_DIST_DIR,
) -> FastAPI:
    """Creates the configured Card Dealer FastAPI application."""

    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[None]:
        runtime = _build_runtime(
            decision_model=decision_model,
            is_standin_model=is_standin_model,
            extractor=extractor,
            is_standin_extractor=is_standin_extractor,
            chat_agent=chat_agent,
            log_path=log_path,
            rate_limit_rpm=rate_limit_rpm,
        )
        application.state.runtime = runtime
        try:
            yield
        finally:
            await _close_runtime(runtime)

    application = FastAPI(
        title="Card Dealer (Prose Upgrader)",
        lifespan=lifespan,
    )
    application.add_middleware(
        TrustedHostMiddleware,
        allowed_hosts=_read_allowed_hosts(),
    )
    application.add_middleware(
        CORSMiddleware,
        allow_origins=list(ALLOWED_ORIGINS),
        allow_credentials=False,
        allow_methods=["GET", "POST"],
        allow_headers=["Content-Type"],
    )
    application.middleware("http")(_add_security_headers)
    application.add_api_route(
        "/api/config",
        _handle_config,
        methods=["GET"],
        response_model=ConfigResponse,
    )
    application.add_api_route(
        "/api/prose",
        _handle_prose,
        methods=["POST"],
        response_model=UpgradeResponse,
        responses={429: {"model": ErrorResponse}, 502: {"model": ErrorResponse}},
    )
    application.add_api_route(
        "/api/chat",
        _handle_chat,
        methods=["POST"],
        response_model=UpgradeResponse,
        responses={
            429: {"model": ErrorResponse},
            502: {"model": ErrorResponse},
            503: {"model": ErrorResponse},
        },
    )

    if dist_dir is not None and (dist_dir / "index.html").is_file():
        application.mount(
            "/", StaticFiles(directory=dist_dir, html=True), name="client"
        )

    return application


app = create_app()
