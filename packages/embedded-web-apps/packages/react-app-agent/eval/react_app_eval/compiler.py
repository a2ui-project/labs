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

"""Client for the `@a2ui-labs/react-app-compiler` Node worker."""

from __future__ import annotations

from collections.abc import Mapping
import contextlib
from dataclasses import dataclass, field
import itertools
import json
import logging
import os
from pathlib import Path
import selectors
import shutil
import subprocess
import threading
import time
from types import TracebackType
from typing import Any, Literal, Protocol

from .catalog import AGENT_PACKAGE_ROOT

__all__ = [
    "BUNDLED_WORKER_PATH",
    "WORKER_ENV",
    "CompileDiagnostic",
    "CompileResult",
    "ReactAppCompiler",
    "ReactAppCompilerProtocol",
    "compiler_available",
    "default_compiler_entrypoint",
    "default_worker_path",
]

logger = logging.getLogger(__name__)

WORKER_ENV = "A2UI_REACT_APP_COMPILER"
"""Environment variable overriding the path to the stdio compile worker script."""

COMPILER_MODULE_ENV = "A2UI_REACT_APP_COMPILER_MODULE"
"""Environment variable overriding the ESM module imported by `compile_worker.mjs`."""

BUNDLED_WORKER_PATH = Path(__file__).resolve().parent / "compile_worker.mjs"
"""Stdio Node bridge bundled inside this package."""


def default_compiler_entrypoint() -> Path:
    """Built ESM entrypoint of `@a2ui-labs/react-app-compiler`."""
    configured = os.environ.get(COMPILER_MODULE_ENV)
    if configured:
        return Path(configured)
    return AGENT_PACKAGE_ROOT.parent / "react-app-compiler" / "dist" / "index.js"


def default_worker_path() -> Path:
    """Resolves the compile worker: `$A2UI_REACT_APP_COMPILER`, else bundled `compile_worker.mjs`."""
    configured = os.environ.get(WORKER_ENV)
    if configured:
        return Path(configured)
    return BUNDLED_WORKER_PATH


def compiler_available(worker_path: str | Path | None = None) -> bool:
    """Whether `node`, the worker script, and (for the bundled bridge) the built compiler exist."""
    if shutil.which("node") is None:
        return False
    path = Path(worker_path) if worker_path else default_worker_path()
    if not path.is_file():
        return False
    if path.resolve() == BUNDLED_WORKER_PATH.resolve():
        return default_compiler_entrypoint().is_file()
    return True


@dataclass(frozen=True)
class CompileDiagnostic:
    """One transpile or type diagnostic reported by the compiler (1-based line/column)."""

    phase: Literal["transpile", "type"]
    message: str
    line: int
    column: int
    code: int | None = None

    def describe(self) -> str:
        prefix = f"TS{self.code} " if self.code else ""
        return f"{self.line}:{self.column} {prefix}{self.message}"


@dataclass(frozen=True)
class CompileResult:
    """Result of transpiling and type-checking one ReactApp source."""

    ok: bool
    compiled: str | None
    diagnostics: tuple[CompileDiagnostic, ...] = field(default_factory=tuple)
    transpile_ms: int = 0
    typecheck_ms: int = 0
    round_trip_ms: int = 0

    @staticmethod
    def from_json(data: Mapping[str, Any], round_trip_ms: int) -> CompileResult:
        timings = data.get("timings") or {}
        return CompileResult(
            ok=bool(data.get("ok")),
            compiled=data.get("compiled"),
            diagnostics=tuple(
                CompileDiagnostic(
                    phase="transpile" if d.get("phase") == "transpile" else "type",
                    message=str(d.get("message", "")),
                    line=int(d.get("line", 1)),
                    column=int(d.get("column", 1)),
                    code=d.get("code"),
                )
                for d in data.get("diagnostics") or []
            ),
            transpile_ms=int(timings.get("transpileMs") or 0),
            typecheck_ms=int(timings.get("typecheckMs") or 0),
            round_trip_ms=round_trip_ms,
        )


class ReactAppCompilerProtocol(Protocol):
    """Minimal compiler contract used by transformers, solvers, and scorers."""

    def compile(
        self,
        source: str,
        *,
        bindings: str | None = None,
        skip_type_check: bool = False,
    ) -> CompileResult:
        ...


class ReactAppCompiler:
    """Long-running Node worker client that transpiles with Sucrase and type-checks with tsc.

    Calls are serialized with a lock so one instance can be shared across worker threads.
    """

    def __init__(
        self,
        worker_path: str | Path | None = None,
        *,
        node: str | None = None,
        timeout: float = 30.0,
    ) -> None:
        self._worker_path = Path(worker_path) if worker_path else default_worker_path()
        self._node = node or shutil.which("node") or "node"
        self._timeout = timeout
        self._process: subprocess.Popen[bytes] | None = None
        self._read_buf = bytearray()
        self._lock = threading.Lock()
        self._ids = itertools.count(1)
        self.startup_ms: int | None = None

    def __enter__(self) -> ReactAppCompiler:
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        tb: TracebackType | None,
    ) -> None:
        self.close()

    def start(self) -> None:
        """Starts and warms the worker immediately instead of on the first compile."""
        with self._lock:
            self._ensure_process()

    def compile(
        self,
        source: str,
        *,
        bindings: str | None = None,
        skip_type_check: bool = False,
    ) -> CompileResult:
        """Transpiles and type-checks one ReactApp TSX source."""
        request: dict[str, Any] = {"op": "compile", "source": source}
        if bindings:
            request["bindings"] = bindings
        if skip_type_check:
            request["skipTypeCheck"] = True
        with self._lock:
            process = self._ensure_process()
            request_id = next(self._ids)
            started = time.perf_counter()
            data = self._exchange(process, {"id": request_id, **request}, request_id)
            round_trip_ms = round((time.perf_counter() - started) * 1000)
        if "error" in data:
            raise RuntimeError(f"The ReactApp compiler failed: {data['error']}")
        return CompileResult.from_json(data, round_trip_ms)

    def close(self) -> None:
        """Stops the worker and closes its pipes; a later call starts a fresh worker."""
        with self._lock:
            process = self._process
            if process is not None:
                self._kill(process)

    def _ensure_process(self) -> subprocess.Popen[bytes]:
        if self._process is not None and self._process.poll() is None:
            return self._process
        if self._process is not None:
            self._kill(self._process)
        if not self._worker_path.exists():
            raise RuntimeError(
                f"The ReactApp compile worker {self._worker_path} doesn't exist. Set"
                f" {WORKER_ENV} to a valid worker script or use the bundled"
                " compile_worker.mjs."
            )
        if self._worker_path.resolve() == BUNDLED_WORKER_PATH.resolve():
            entrypoint = default_compiler_entrypoint()
            if not entrypoint.is_file():
                raise RuntimeError(
                    f"The @a2ui-labs/react-app-compiler build {entrypoint} doesn't"
                    " exist. Run `yarn --cwd packages/embedded-web-apps build` first,"
                    f" or set {WORKER_ENV} to a custom compile worker."
                )
        started = time.perf_counter()
        self._read_buf.clear()
        process = subprocess.Popen(
            [self._node, str(self._worker_path)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
        )
        try:
            ready = self._read_line(process, time.monotonic() + self._timeout)
        except BaseException:
            self._kill(process)
            raise
        if not ready.get("ready"):
            self._kill(process)
            raise RuntimeError(f"The ReactApp compiler didn't start: {ready}")
        self._process = process
        self.startup_ms = round((time.perf_counter() - started) * 1000)
        logger.info("Started the ReactApp compiler in %d ms", self.startup_ms)
        return process

    def _exchange(
        self, process: subprocess.Popen[bytes], request: dict[str, Any], request_id: int
    ) -> dict[str, Any]:
        stdin = process.stdin
        assert stdin is not None
        deadline = time.monotonic() + self._timeout
        try:
            stdin.write((json.dumps(request) + "\n").encode("utf-8"))
            stdin.flush()
            while True:
                data = self._read_line(process, deadline)
                if data.get("id") == request_id:
                    return data
                if data.get("id") is None and "error" in data:
                    return data
        except (OSError, RuntimeError):
            self._kill(process)
            raise

    def _read_raw_line(
        self, process: subprocess.Popen[bytes], deadline: float
    ) -> bytes:
        stdout = process.stdout
        assert stdout is not None
        if os.name == "posix":
            fd = stdout.fileno()
            with selectors.DefaultSelector() as selector:
                selector.register(fd, selectors.EVENT_READ)
                while True:
                    newline = self._read_buf.find(b"\n")
                    if newline != -1:
                        raw = bytes(self._read_buf[: newline + 1])
                        del self._read_buf[: newline + 1]
                        return raw
                    remaining = deadline - time.monotonic()
                    if remaining <= 0 or not selector.select(remaining):
                        self._kill(process)
                        raise RuntimeError("The ReactApp compiler timed out.")
                    chunk = os.read(fd, 65536)
                    if not chunk:
                        self._kill(process)
                        raise RuntimeError("The ReactApp compiler exited unexpectedly.")
                    self._read_buf.extend(chunk)
        result: list[bytes] = []
        errors: list[BaseException] = []

        def _read() -> None:
            try:
                result.append(stdout.readline())
            except BaseException as exc:  # pylint: disable=broad-exception-caught
                errors.append(exc)

        reader = threading.Thread(target=_read, daemon=True)
        reader.start()
        reader.join(max(0.0, deadline - time.monotonic()))
        if errors:
            self._kill(process)
            raise RuntimeError(f"The ReactApp compiler read failed: {errors[0]}")
        if reader.is_alive() or not result or not result[0]:
            self._kill(process)
            raise RuntimeError("The ReactApp compiler exited or timed out.")
        return result[0]

    def _read_line(
        self, process: subprocess.Popen[bytes], deadline: float
    ) -> dict[str, Any]:
        raw = self._read_raw_line(process, deadline)
        try:
            line = raw.decode("utf-8")
            parsed = json.loads(line)
        except ValueError as exc:
            self._kill(process)
            raise RuntimeError(
                f"The ReactApp compiler returned invalid JSON: {raw!r}"
            ) from exc
        if not isinstance(parsed, dict):
            self._kill(process)
            raise RuntimeError(
                f"The ReactApp compiler returned a non-object JSON response: {parsed!r}"
            )
        return parsed

    def _kill(self, process: subprocess.Popen[bytes]) -> None:
        if self._process is process:
            self._process = None
            self._read_buf.clear()
        if process.poll() is None:
            with contextlib.suppress(OSError):
                process.kill()
        with contextlib.suppress(subprocess.TimeoutExpired, OSError):
            process.wait(timeout=5.0)
        for stream in (process.stdin, process.stdout):
            if stream is not None:
                with contextlib.suppress(OSError):
                    stream.close()
