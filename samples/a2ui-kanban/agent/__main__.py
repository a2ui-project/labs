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

"""Starts the Kanban agent as an A2A server.

`KANBAN_AGENT=scripted` runs the deterministic storyline without a model;
otherwise the Gemini agent needs `GEMINI_API_KEY` (or Vertex AI credentials).
"""

import logging
import os
import sys
from collections.abc import Iterable

import click
import uvicorn
from a2a.server.apps import A2AStarletteApplication
from a2a.server.request_handlers import DefaultRequestHandler
from a2a.server.tasks import InMemoryTaskStore
from dotenv import load_dotenv
from starlette.datastructures import Headers
from starlette.middleware.cors import CORSMiddleware
from starlette.responses import PlainTextResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from agent_executor import KanbanAgentExecutor, build_agent_card
from kanban_mcp import KanbanMcp
from turns import KanbanAgent

load_dotenv()
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

DEFAULT_MODEL = "gemini-flash-lite-latest"

# The origins of the chat host (the Vite dev server), the only pages that may
# call the agent from a browser. `KANBAN_ALLOWED_ORIGINS` replaces them with a
# comma-separated list.
DEFAULT_ALLOWED_ORIGINS = ("http://localhost:5173", "http://127.0.0.1:5173")


def allowed_origins() -> list[str]:
    value = os.getenv("KANBAN_ALLOWED_ORIGINS", "")
    origins = [origin.strip() for origin in value.split(",") if origin.strip()]
    return origins or list(DEFAULT_ALLOWED_ORIGINS)


class RejectOtherOrigins:
    """ASGI middleware that answers 403 to a browser request from another origin.

    `CORSMiddleware` only leaves the CORS headers out of such a response, and a
    simple cross-origin POST, such as one with `Content-Type: text/plain`, still
    reaches the agent and runs a turn on the developer's API key. Requests
    without an `Origin` header, such as command-line clients, pass.
    """

    def __init__(self, app: ASGIApp, allowed: Iterable[str]):
        self._app = app
        self._allowed = frozenset(allowed)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http":
            origin = Headers(scope=scope).get("origin")
            if origin is not None and origin not in self._allowed:
                response = PlainTextResponse("Origin not allowed", status_code=403)
                await response(scope, receive, send)
                return
        await self._app(scope, receive, send)


def add_origin_middleware(app: ASGIApp, origins: list[str]) -> None:
    """Lets only `origins` call the agent from a browser."""
    # The chat host runs on another origin (the Vite dev server). Middleware
    # added last runs first, so other origins are refused before CORS.
    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.add_middleware(RejectOtherOrigins, allowed=origins)


def build_agent(mcp: KanbanMcp) -> KanbanAgent:
    if os.getenv("KANBAN_AGENT", "").lower() == "scripted":
        from scripted import ScriptedKanbanAgent

        logger.info("Running the scripted agent (no model).")
        return ScriptedKanbanAgent(mcp)
    if os.getenv("GOOGLE_GENAI_USE_VERTEXAI") != "TRUE" and not os.getenv(
        "GEMINI_API_KEY"
    ):
        sys.exit(
            "GEMINI_API_KEY is not set (and GOOGLE_GENAI_USE_VERTEXAI is not TRUE)."
            " Set it in .env, or run with KANBAN_AGENT=scripted."
        )
    from agent import GeminiKanbanAgent

    model = os.getenv("KANBAN_MODEL", DEFAULT_MODEL)
    logger.info("Running the Gemini agent with %s.", model)
    return GeminiKanbanAgent(mcp, model)


@click.command()
@click.option("--host", default="127.0.0.1")
@click.option("--port", default=10007)
def main(host: str, port: int) -> None:
    card_host = "localhost" if host in ("0.0.0.0", "127.0.0.1") else host
    base_url = f"http://{card_host}:{port}"
    agent_card = build_agent_card(base_url)
    agent = build_agent(KanbanMcp())
    app = A2AStarletteApplication(
        agent_card=agent_card,
        http_handler=DefaultRequestHandler(
            agent_executor=KanbanAgentExecutor(agent, agent_card),
            task_store=InMemoryTaskStore(),
        ),
    ).build()
    add_origin_middleware(app, allowed_origins())
    uvicorn.run(app, host=host, port=port)


if __name__ == "__main__":
    main()
