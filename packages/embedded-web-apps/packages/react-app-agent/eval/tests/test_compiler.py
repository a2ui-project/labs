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

"""Unit tests for `ReactAppCompiler`, `compiler_available()`, and `compile_worker.mjs`."""

from __future__ import annotations

import json
from pathlib import Path
import shutil
import subprocess
import sys
import textwrap
import time

import pytest

from react_app_eval import (
    BUNDLED_WORKER_PATH,
    ReactAppCompiler,
    compiler_available,
    default_compiler_entrypoint,
    default_worker_path,
)


def test_default_worker_and_compiler_available_checks(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("A2UI_REACT_APP_COMPILER", raising=False)
    monkeypatch.delenv("A2UI_REACT_APP_COMPILER_MODULE", raising=False)

    assert default_worker_path() == BUNDLED_WORKER_PATH
    assert BUNDLED_WORKER_PATH.name == "compile_worker.mjs"
    assert BUNDLED_WORKER_PATH.is_file()
    assert (
        default_compiler_entrypoint()
        .as_posix()
        .endswith("packages/react-app-compiler/dist/index.js")
    )

    # Without a built @a2ui-labs/react-app-compiler entrypoint, default availability is False.
    missing_entry = tmp_path / "missing" / "index.js"
    monkeypatch.setenv("A2UI_REACT_APP_COMPILER_MODULE", str(missing_entry))
    assert not compiler_available()
    with pytest.raises(
        RuntimeError, match="yarn --cwd packages/embedded-web-apps build"
    ):
        ReactAppCompiler().compile("export default function App() {}")

    # Once the compiler entrypoint exists (and node is on PATH), default availability is True.
    built_entry = tmp_path / "index.js"
    built_entry.write_text(
        "export function createReactAppCompiler() {}\n", encoding="utf-8"
    )
    monkeypatch.setenv("A2UI_REACT_APP_COMPILER_MODULE", str(built_entry))
    if shutil.which("node") is not None:
        assert compiler_available()

    # If node is not on PATH, availability is False even with a built entrypoint.
    monkeypatch.setattr(shutil, "which", lambda _name: None)
    assert not compiler_available()
    monkeypatch.undo()

    # Custom A2UI_REACT_APP_COMPILER bypasses the bundled entrypoint check.
    custom_worker = tmp_path / "custom_worker.mjs"
    custom_worker.write_text("// custom\n", encoding="utf-8")
    monkeypatch.setenv("A2UI_REACT_APP_COMPILER", str(custom_worker))
    monkeypatch.setenv("A2UI_REACT_APP_COMPILER_MODULE", str(missing_entry))
    assert default_worker_path() == custom_worker
    if shutil.which("node") is not None:
        assert compiler_available()
        assert not compiler_available(tmp_path / "nope.mjs")


def test_compiler_subprocess_jsonrpc_protocol(tmp_path: Path) -> None:
    worker = tmp_path / "mock_worker.py"
    worker.write_text(
        textwrap.dedent("""\
            import json, sys
            print(json.dumps({"ready": True}), flush=True)
            for line in sys.stdin:
                req = json.loads(line)
                source = req["source"]
                if "SYNTAX_ERR" in source:
                    resp = {
                        "id": req["id"],
                        "ok": False,
                        "compiled": None,
                        "diagnostics": [{
                            "phase": "transpile",
                            "message": "Unexpected token",
                            "line": 1,
                            "column": 5,
                        }],
                        "timings": {"transpileMs": 1, "typecheckMs": 0},
                    }
                elif "TYPE_ERR" in source:
                    resp = {
                        "id": req["id"],
                        "ok": False,
                        "compiled": "export default function App() {}",
                        "diagnostics": [{
                            "phase": "type",
                            "message": "Type mismatch",
                            "line": 2,
                            "column": 3,
                            "code": 2322,
                        }],
                        "timings": {"transpileMs": 1, "typecheckMs": 2},
                    }
                else:
                    resp = {
                        "id": req["id"],
                        "ok": True,
                        "compiled": f"/* bindings={bool(req.get('bindings'))} */",
                        "diagnostics": [],
                        "timings": {"transpileMs": 1, "typecheckMs": 3},
                    }
                print(json.dumps(resp), flush=True)
        """),
        encoding="utf-8",
    )

    with ReactAppCompiler(worker, node=sys.executable) as compiler:
        compiler.start()
        assert compiler.startup_ms is not None
        good = compiler.compile("export default function App() {}", bindings="dts")
        wrong_type = compiler.compile("TYPE_ERR")
        broken = compiler.compile("SYNTAX_ERR")

    assert good.ok and good.compiled == "/* bindings=True */"
    assert good.transpile_ms == 1 and good.typecheck_ms == 3
    assert wrong_type.compiled is not None and not wrong_type.ok
    assert wrong_type.diagnostics[0].line == 2
    assert wrong_type.diagnostics[0].describe() == "2:3 TS2322 Type mismatch"
    assert (
        broken.compiled is None and "Unexpected token" in broken.diagnostics[0].message
    )

    missing = tmp_path / "does_not_exist.js"
    with pytest.raises(RuntimeError, match="doesn't exist"):
        ReactAppCompiler(missing).compile("export default function App() {}")


def test_compiler_timeout_crash_error_and_respawn(tmp_path: Path) -> None:
    worker = tmp_path / "flaky_worker.py"
    worker.write_text(
        textwrap.dedent("""\
            import json, sys, time
            print(json.dumps({"ready": True}), flush=True)
            for line in sys.stdin:
                req = json.loads(line)
                src = req["source"]
                if src == "SLEEP":
                    time.sleep(5)
                elif src == "CRASH":
                    sys.exit(1)
                elif src == "BAD_JSON":
                    print("not-json", flush=True)
                elif src == "NULL_ERR":
                    print(json.dumps({"id": None, "error": "Invalid JSON request."}), flush=True)
                else:
                    print(json.dumps({"id": req["id"], "ok": True, "compiled": "ok", "diagnostics": []}), flush=True)
        """),
        encoding="utf-8",
    )

    with ReactAppCompiler(worker, node=sys.executable, timeout=0.3) as compiler:
        started = time.monotonic()
        with pytest.raises(RuntimeError, match="timed out"):
            compiler.compile("SLEEP")
        assert time.monotonic() - started < 2.0

        assert compiler.compile("OK").ok

        with pytest.raises(RuntimeError, match="exited"):
            compiler.compile("CRASH")
        assert compiler.compile("OK").ok

        with pytest.raises(RuntimeError, match="invalid JSON"):
            compiler.compile("BAD_JSON")
        assert compiler.compile("OK").ok

        started = time.monotonic()
        with pytest.raises(RuntimeError, match="Invalid JSON request"):
            compiler.compile("NULL_ERR")
        assert time.monotonic() - started < 1.0


def test_bundled_compile_worker_mjs_protocol_and_dispose(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    node = shutil.which("node")
    if node is None:
        pytest.skip("node not installed")

    disposed_marker = tmp_path / "disposed.txt"
    stub_compiler = tmp_path / "stub_compiler.mjs"
    stub_compiler.write_text(
        textwrap.dedent(f"""\
            import {{writeFileSync}} from 'node:fs';
            export function createReactAppCompiler() {{
              return {{
                compile(source, options = {{}}) {{
                  if (source === 'THROW') {{
                    throw new Error('boom');
                  }}
                  return {{
                    ok: true,
                    compiled: `js:${{source}}|b=${{Boolean(options.bindings)}}|skip=${{Boolean(options.skipTypeCheck)}}`,
                    diagnostics: [],
                    timings: {{transpileMs: 1, typecheckMs: options.skipTypeCheck ? 0 : 2, totalMs: 3}},
                  }};
                }},
                dispose() {{
                  writeFileSync({json.dumps(str(disposed_marker))}, 'disposed');
                }},
              }};
            }}
        """),
        encoding="utf-8",
    )
    monkeypatch.setenv("A2UI_REACT_APP_COMPILER_MODULE", str(stub_compiler))

    # Exercise ReactAppCompiler directly against the bundled compile_worker.mjs.
    with ReactAppCompiler() as compiler:
        res = compiler.compile("App", bindings="declare module 'a2ui:bindings' {}")
        assert res.ok
        assert res.compiled == "js:App|b=true|skip=false"
        assert res.transpile_ms == 1 and res.typecheck_ms == 2

        res_skip = compiler.compile("App", skip_type_check=True)
        assert res_skip.compiled == "js:App|b=false|skip=true"
        assert res_skip.typecheck_ms == 0

        with pytest.raises(RuntimeError, match="boom"):
            compiler.compile("THROW")

    # Exercise malformed JSON, unknown op, ping, and clean EOF disposal.
    proc = subprocess.run(
        [node, str(BUNDLED_WORKER_PATH)],
        input=(
            "not-json\n"
            + json.dumps({"id": 7, "op": "ping"})
            + "\n"
            + json.dumps({"id": 8, "op": "unknown"})
            + "\n"
        ),
        capture_output=True,
        text=True,
        check=True,
        timeout=10,
    )
    lines = [json.loads(line) for line in proc.stdout.strip().splitlines()]
    assert lines[0]["ready"] is True
    assert lines[1] == {"id": None, "error": "Invalid JSON request."}
    assert lines[2] == {"id": 7, "ok": True}
    assert lines[3]["id"] == 8 and "error" in lines[3]
    assert disposed_marker.read_text(encoding="utf-8") == "disposed"
