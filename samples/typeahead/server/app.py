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

"""FastAPI application entrypoint for the Typeahead decision-model demo."""

from __future__ import annotations

import logging
import os
import secrets
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from a2ui.experimental.decision import DecisionModel, DecisionModelError
from fastapi import FastAPI, Request, Response, WebSocket
from fastapi.responses import JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles

from .backend import describe_model, load_decision_model, load_threshold
from .contracts import (
    ExtractorErrorCode,
    FallbackRequest,
    FallbackResponse,
    HealthResponse,
    RpcFunctionResponse,
    TypeaheadPipeline,
    TypeaheadRequest,
    TypeaheadResponse,
)
from .extractors import (
    CandidateExtractor,
    ExtractorError,
    resolve_and_warmup_extractor,
)
from .fallback import (
    ExpressFallbackGenerator,
    FallbackGenerationError,
    FallbackRateLimitedError,
    FallbackUnavailableError,
)
from .metrics import BatchLogger
from .pipeline import LockThenParallelPipeline
from .rpc_validation import ValidationService
from .voice import DEFAULT_VOICE_MODEL, handle_voice_websocket, is_origin_allowed

os.environ.setdefault("A2UI_SUPPRESS_EXPERIMENTAL_FEATURE_WARNINGS", "1")

logger = logging.getLogger(__name__)

SESSION_COOKIE_NAME = "typeahead_session"
_MIN_SESSION_ID_LEN = 16
_SAMPLE_ROOT = Path(__file__).resolve().parent.parent
_DEFAULT_DIST_DIR = _SAMPLE_ROOT / "client" / "dist"

CONTENT_SECURITY_POLICY = (
    "default-src 'self'; "
    "script-src 'self'; "
    "worker-src 'self'; "
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
    "font-src 'self' https://fonts.gstatic.com; "
    "connect-src 'self' ws://127.0.0.1:* ws://localhost:*; "
    "img-src 'self' data:; "
    "object-src 'none'; "
    "frame-ancestors 'none'"
)


_EXTRACTOR_ERROR_MESSAGES: dict[ExtractorErrorCode, str] = {
    "EXTRACTOR_RATE_LIMITED": "Extractor rate limit exceeded. Try again shortly.",
    "EXTRACTOR_TIMEOUT": "Candidate extractor timed out.",
    "EXTRACTOR_UNAVAILABLE": "Candidate extractor is unavailable.",
    "EXTRACTOR_FAILED": "Candidate extraction failed.",
}


def _resolve_gemini_api_key() -> str | None:
    return os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY") or None


def _resolve_voice_model() -> str:
    return os.environ.get("VOICE_MODEL") or DEFAULT_VOICE_MODEL


def _apply_security_headers(request: Request, response: Response) -> None:
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Permissions-Policy"] = (
        "camera=(), geolocation=(), microphone=(self)"
    )
    response.headers["Content-Security-Policy"] = CONTENT_SECURITY_POLICY
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"


def _ensure_session_cookie(
    request: Request,
    response: Response,
) -> None:
    if not getattr(request.state, "minted_session", False):
        return
    # Local unauthenticated demo sample: `Secure` is enabled over HTTPS and
    # omitted only on plain-HTTP localhost dev servers so browsers still attach
    # the HttpOnly session cookie during local `127.0.0.1` runs.
    is_https = request.url.scheme == "https"
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=str(request.state.session_id),
        httponly=True,
        samesite="lax",
        secure=is_https,
        path="/",
        max_age=60 * 60 * 8,
    )


def _attach_middleware(
    app: FastAPI,
    *,
    allowed_origins: set[str],
) -> None:
    @app.middleware("http")
    async def security_and_session_middleware(
        request: Request,
        call_next: Callable[[Request], Any],
    ) -> Response:
        if request.method == "POST" and request.url.path.startswith("/api/"):
            origin = request.headers.get("origin")
            if not is_origin_allowed(origin, allowed_origins, allow_empty=True):
                resp = JSONResponse(
                    status_code=403,
                    content={
                        "error": "Disallowed origin.",
                        "code": "FORBIDDEN_ORIGIN",
                    },
                )
                _apply_security_headers(request, resp)
                return resp

        existing = request.cookies.get(SESSION_COOKIE_NAME, "")
        if len(existing) >= _MIN_SESSION_ID_LEN:
            request.state.session_id = existing
            request.state.minted_session = False
        else:
            request.state.session_id = secrets.token_urlsafe(32)
            request.state.minted_session = True

        response: Response = await call_next(request)
        _ensure_session_cookie(request, response)
        _apply_security_headers(request, response)
        return response


def _register_routes(
    app: FastAPI,
    *,
    allowed_origins: set[str],
    dist_dir: Path,
    live_client_factory: Callable[[str], Any] | None,
    allow_empty_ws_origin: bool,
) -> None:
    @app.get(
        "/api/health",
        response_model=HealthResponse,
        response_model_by_alias=True,
    )
    async def health(request: Request) -> HealthResponse:
        state = request.app.state
        return HealthResponse(
            status="ok",
            model=describe_model(state.model),
            threshold=state.threshold,
            gemini_live_available=bool(state.gemini_api_key),
            fallback_available=state.fallback_generator.is_available,
            extractor=state.extractor.meta,
        )

    @app.post(
        "/api/typeahead",
        response_model=TypeaheadResponse,
        response_model_by_alias=True,
    )
    async def typeahead(
        body: TypeaheadRequest,
        request: Request,
    ) -> TypeaheadResponse | JSONResponse:
        pipeline: TypeaheadPipeline = request.app.state.pipeline
        try:
            return await pipeline.run_turn(
                body,
                session_id=str(request.state.session_id),
            )
        except ExtractorError as exc:
            logger.warning("Candidate extractor failed (%s): %s", exc.code, exc)
            return JSONResponse(
                status_code=exc.status_code,
                content={
                    "error": _EXTRACTOR_ERROR_MESSAGES.get(
                        exc.code, "Candidate extraction failed."
                    ),
                    "code": exc.code,
                },
            )
        except DecisionModelError as exc:
            error_code = str(getattr(exc.code, "value", exc.code))
            logger.warning("Decision backend failed: %s", error_code)
            return JSONResponse(
                status_code=502,
                content={
                    "error": "Decision backend request failed.",
                    "code": error_code,
                },
            )

    @app.post(
        "/api/fallback",
        response_model=FallbackResponse,
        response_model_by_alias=True,
    )
    async def fallback(
        body: FallbackRequest,
        request: Request,
    ) -> FallbackResponse | JSONResponse:
        generator: ExpressFallbackGenerator = request.app.state.fallback_generator
        try:
            return await generator.generate(
                body,
                session_id=str(request.state.session_id),
            )
        except FallbackUnavailableError:
            return JSONResponse(
                status_code=503,
                content={
                    "error": "Express fallback requires GEMINI_API_KEY.",
                    "code": "FALLBACK_UNAVAILABLE",
                },
            )
        except FallbackRateLimitedError:
            return JSONResponse(
                status_code=429,
                content={
                    "error": "Fallback rate limit exceeded. Try again shortly.",
                    "code": "RATE_LIMITED",
                },
            )
        except FallbackGenerationError:
            logger.warning("Express fallback generation failed", exc_info=True)
            return JSONResponse(
                status_code=502,
                content={
                    "error": "Express fallback generation failed.",
                    "code": "FALLBACK_FAILED",
                },
            )

    @app.post(
        "/api/a2ui/function",
        response_model=RpcFunctionResponse,
        response_model_by_alias=True,
    )
    async def a2ui_function(
        envelope: dict[str, Any],
        request: Request,
    ) -> RpcFunctionResponse:
        validation_service: ValidationService = request.app.state.validation_service
        return await validation_service.handle_call(
            envelope,
            session_id=str(request.state.session_id),
        )

    @app.websocket("/ws/voice")
    async def voice_ws(websocket: WebSocket) -> None:
        state = websocket.app.state
        await handle_voice_websocket(
            websocket,
            api_key=state.gemini_api_key,
            voice_model=state.voice_model,
            allowed_origins=allowed_origins,
            live_client_factory=live_client_factory,
            allow_empty_origin=allow_empty_ws_origin,
        )

    if (dist_dir / "index.html").is_file():
        app.mount(
            "/",
            StaticFiles(directory=str(dist_dir), html=True),
            name="client",
        )
    else:

        @app.get("/")
        async def missing_client_build() -> PlainTextResponse:
            return PlainTextResponse(
                "Typeahead client bundle is not built yet. "
                "Run ./run.sh or `cd client && npm run build`.",
                status_code=200,
            )


async def _close_if_owned(resource: Any, owns_resource: bool) -> None:
    if not owns_resource:
        return
    close_fn = getattr(resource, "aclose", None)
    if callable(close_fn):
        await close_fn()


async def _init_app_state(
    application: FastAPI,
    *,
    model: DecisionModel | None,
    extractor: CandidateExtractor | None,
    pipeline: TypeaheadPipeline | None,
    validation_service: ValidationService | None,
    fallback_generator: ExpressFallbackGenerator | None,
    batch_logger: BatchLogger | None,
    threshold: float | None,
    gemini_api_key: str | None,
    voice_model: str | None,
) -> tuple[DecisionModel, bool, CandidateExtractor, bool]:
    active_threshold = threshold if threshold is not None else load_threshold()
    active_logger = batch_logger if batch_logger is not None else BatchLogger()
    active_model = model if model is not None else load_decision_model()
    owns_model = model is None
    active_api_key = (
        gemini_api_key if gemini_api_key is not None else _resolve_gemini_api_key()
    )
    owns_extractor = extractor is None
    active_extractor: CandidateExtractor | None = None
    try:
        active_extractor = (
            extractor
            if extractor is not None
            else await resolve_and_warmup_extractor(api_key=active_api_key or "")
        )
        application.state.model = active_model
        application.state.extractor = active_extractor
        application.state.threshold = active_threshold
        application.state.logger = active_logger
        application.state.gemini_api_key = active_api_key
        application.state.voice_model = voice_model or _resolve_voice_model()
        application.state.pipeline = pipeline or LockThenParallelPipeline(
            active_model,
            active_logger,
            threshold=active_threshold,
            extractor=active_extractor,
        )
        application.state.validation_service = validation_service or ValidationService(
            active_model,
            active_logger,
        )
        application.state.fallback_generator = (
            fallback_generator or ExpressFallbackGenerator(api_key=active_api_key or "")
        )
    except Exception:
        try:
            await _close_if_owned(active_extractor, owns_extractor)
        finally:
            await _close_if_owned(active_model, owns_model)
        raise

    return active_model, owns_model, active_extractor, owns_extractor


def create_app(
    *,
    model: DecisionModel | None = None,
    extractor: CandidateExtractor | None = None,
    pipeline: TypeaheadPipeline | None = None,
    validation_service: ValidationService | None = None,
    fallback_generator: ExpressFallbackGenerator | None = None,
    batch_logger: BatchLogger | None = None,
    threshold: float | None = None,
    gemini_api_key: str | None = None,
    voice_model: str | None = None,
    allowed_origins: set[str] | None = None,
    dist_dir: Path | None = None,
    live_client_factory: Callable[[str], Any] | None = None,
    allow_empty_ws_origin: bool = False,
) -> FastAPI:
    """Creates a configured FastAPI application for the Typeahead demo."""
    origins = allowed_origins if allowed_origins is not None else set()

    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[None]:
        (
            active_model,
            owns_model,
            active_extractor,
            owns_extractor,
        ) = await _init_app_state(
            application,
            model=model,
            extractor=extractor,
            pipeline=pipeline,
            validation_service=validation_service,
            fallback_generator=fallback_generator,
            batch_logger=batch_logger,
            threshold=threshold,
            gemini_api_key=gemini_api_key,
            voice_model=voice_model,
        )
        try:
            yield
        finally:
            try:
                await _close_if_owned(active_extractor, owns_extractor)
            finally:
                await _close_if_owned(active_model, owns_model)

    application = FastAPI(
        title="A2UI Typeahead Decision-Model Demo",
        lifespan=lifespan,
    )
    _attach_middleware(application, allowed_origins=origins)
    _register_routes(
        application,
        allowed_origins=origins,
        dist_dir=dist_dir or _DEFAULT_DIST_DIR,
        live_client_factory=live_client_factory,
        allow_empty_ws_origin=allow_empty_ws_origin,
    )
    return application


app = create_app()
