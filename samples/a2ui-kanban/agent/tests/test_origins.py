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

"""Tests of the origin checks in front of the agent's HTTP endpoints."""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import PlainTextResponse
from starlette.routing import Route
from starlette.testclient import TestClient

_AGENT_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(_AGENT_DIR))

_main_spec = importlib.util.spec_from_file_location(
    "agent_main", _AGENT_DIR / "__main__.py"
)
assert _main_spec and _main_spec.loader
_main = importlib.util.module_from_spec(_main_spec)
_main_spec.loader.exec_module(_main)

ALLOWED = "http://localhost:5173"


def _client() -> tuple[TestClient, list[bytes]]:
    calls: list[bytes] = []

    async def turn(request: Request) -> PlainTextResponse:
        calls.append(await request.body())
        return PlainTextResponse("ran")

    app = Starlette(routes=[Route("/", turn, methods=["POST"])])
    _main.add_origin_middleware(app, [ALLOWED])
    return TestClient(app), calls


def test_a_simple_post_from_another_origin_does_not_run_a_turn():
    client, calls = _client()
    response = client.post(
        "/",
        content='{"jsonrpc": "2.0"}',
        headers={"Origin": "https://example.com", "Content-Type": "text/plain"},
    )
    assert response.status_code == 403
    assert calls == []


def test_the_chat_host_origin_and_clients_without_an_origin_pass():
    client, calls = _client()
    allowed = client.post("/", content="a", headers={"Origin": ALLOWED})
    assert allowed.status_code == 200
    assert allowed.headers["access-control-allow-origin"] == ALLOWED
    assert client.post("/", content="b").status_code == 200
    assert calls == [b"a", b"b"]


def test_a_preflight_from_another_origin_is_refused():
    client, _ = _client()
    response = client.options(
        "/",
        headers={
            "Origin": "https://example.com",
            "Access-Control-Request-Method": "POST",
        },
    )
    assert response.status_code == 403
