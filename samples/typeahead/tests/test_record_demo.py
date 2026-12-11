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

"""Unit tests for the Playwright/ffmpeg Typeahead demo recording script."""

from __future__ import annotations

import builtins
import subprocess
import sys
import types
from pathlib import Path
from typing import Any

import pytest

from scripts import record_demo


def test_parse_viewport_accepts_valid_dimensions() -> None:
    vp = record_demo.parse_viewport("1180x840")
    assert vp == record_demo.Viewport(width=1180, height=840)
    assert record_demo.parse_viewport("1280X720") == record_demo.Viewport(
        width=1280, height=720
    )


@pytest.mark.parametrize(
    "raw",
    [
        "1180",
        "1180x840x1",
        "abcx840",
        "200x840",
        "5000x840",
        "1180x100",
        "1180x3000",
        "1181x840",
        "1180x841",
    ],
)
def test_parse_viewport_rejects_invalid_values(raw: str) -> None:
    with pytest.raises(ValueError):
        record_demo.parse_viewport(raw)


def test_validate_url_accepts_http_and_https() -> None:
    assert (
        record_demo.validate_url("http://127.0.0.1:8010/") == "http://127.0.0.1:8010/"
    )
    assert (
        record_demo.validate_url(" https://demo.example.com/app ")
        == "https://demo.example.com/app"
    )


@pytest.mark.parametrize(
    "raw",
    [
        "",
        "file:///etc/passwd",
        "ftp://example.com",
        "http://",
        "http://:8010",
        "http://user@",
        "http://127.0.0.1:99999",
    ],
)
def test_validate_url_rejects_non_http_or_empty_host(raw: str) -> None:
    with pytest.raises(ValueError):
        record_demo.validate_url(raw)


def test_parse_config_defaults_and_overrides(tmp_path: Path) -> None:
    default_cfg = record_demo.parse_config([])
    assert default_cfg.url == "http://127.0.0.1:8010/"
    assert default_cfg.gif_path == Path("assets/demo.gif")
    assert default_cfg.mp4_path is None
    assert default_cfg.webm_path is None
    assert default_cfg.viewport == record_demo.Viewport(width=1180, height=840)
    assert default_cfg.gif_width == 900
    assert default_cfg.gif_fps == 12
    assert default_cfg.mp4_fps == 20
    assert default_cfg.fallback == "auto"

    mp4_out = tmp_path / "out.mp4"
    custom_cfg = record_demo.parse_config([
        "--url",
        "http://localhost:8010",
        "--no-gif",
        "--mp4",
        str(mp4_out),
        "--fallback",
        "skip",
        "--channel",
        "chrome",
        "--mp4-fps",
        "25",
    ])
    assert custom_cfg.gif_path is None
    assert custom_cfg.mp4_path == mp4_out
    assert custom_cfg.fallback == "skip"
    assert custom_cfg.channel == "chrome"
    assert custom_cfg.mp4_fps == 25


def test_parse_config_requires_at_least_one_output() -> None:
    with pytest.raises(ValueError, match="At least one output"):
        record_demo.parse_config(["--no-gif"])


@pytest.mark.parametrize(
    "argv",
    [
        ["--gif-width", "0"],
        ["--gif-fps", "-1"],
        ["--mp4-fps", "0"],
        ["--timeout", "0"],
        ["--timeout", "nan"],
        ["--timeout", "inf"],
    ],
)
def test_parse_config_rejects_non_positive_numeric_flags(argv: list[str]) -> None:
    with pytest.raises(ValueError):
        record_demo.parse_config(argv)


def test_build_ffmpeg_commands_match_lanczos_two_pass_pipeline(tmp_path: Path) -> None:
    webm = tmp_path / "raw.webm"
    mp4 = tmp_path / "demo.mp4"
    palette = tmp_path / "palette.png"
    gif = tmp_path / "demo.gif"

    mp4_cmd = record_demo.build_mp4_command(
        webm, mp4, fps=20, trim_start_seconds=1.25, ffmpeg_bin="/usr/bin/ffmpeg"
    )
    assert mp4_cmd == [
        "/usr/bin/ffmpeg",
        "-y",
        "-ss",
        "1.25",
        "-i",
        str(webm),
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        "-crf",
        "22",
        "-r",
        "20",
        str(mp4),
    ]

    pal_cmd = record_demo.build_palette_command(
        mp4, palette, width=900, fps=12, ffmpeg_bin="/usr/bin/ffmpeg"
    )
    assert pal_cmd == [
        "/usr/bin/ffmpeg",
        "-y",
        "-i",
        str(mp4),
        "-vf",
        "fps=12,scale=900:-1:flags=lanczos,palettegen",
        str(palette),
    ]

    gif_cmd = record_demo.build_gif_command(
        mp4, palette, gif, width=900, fps=12, ffmpeg_bin="/usr/bin/ffmpeg"
    )
    assert gif_cmd == [
        "/usr/bin/ffmpeg",
        "-y",
        "-i",
        str(mp4),
        "-i",
        str(palette),
        "-filter_complex",
        "fps=12,scale=900:-1:flags=lanczos[x];[x][1:v]paletteuse",
        str(gif),
    ]


def test_convert_webm_to_outputs_runs_mp4_and_two_pass_gif(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    webm = tmp_path / "capture.webm"
    webm.write_bytes(b"webm")
    mp4_out = tmp_path / "nested" / "demo.mp4"
    gif_out = tmp_path / "assets" / "demo.gif"
    recorded_cmds: list[list[str]] = []

    def fake_run(cmd: list[str], **kwargs: Any) -> subprocess.CompletedProcess[str]:
        assert kwargs.get("check") is True
        assert kwargs.get("stdin") is subprocess.DEVNULL
        assert kwargs.get("errors") == "replace"
        assert kwargs.get("timeout", 0) > 0
        recorded_cmds.append(cmd)
        Path(cmd[-1]).write_bytes(b"out")
        return subprocess.CompletedProcess(cmd, 0, "", "")

    monkeypatch.setattr(record_demo.subprocess, "run", fake_run)
    record_demo.convert_webm_to_outputs(
        webm,
        gif_path=gif_out,
        mp4_path=mp4_out,
        gif_width=900,
        gif_fps=12,
        mp4_fps=20,
        trim_start_seconds=0.5,
        ffmpeg_bin="/usr/bin/ffmpeg",
    )

    assert len(recorded_cmds) == 3
    assert "-ss" in recorded_cmds[0]
    assert recorded_cmds[0][-1] == str(mp4_out)
    assert "palettegen" in recorded_cmds[1][5]
    assert "paletteuse" in recorded_cmds[2][7]
    assert recorded_cmds[2][-1] == str(gif_out)
    assert mp4_out.is_file()
    assert gif_out.is_file()


def test_convert_webm_to_outputs_fails_cleanly_without_ffmpeg(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(record_demo.shutil, "which", lambda _: None)
    with pytest.raises(RuntimeError, match="ffmpeg is required"):
        record_demo.convert_webm_to_outputs(
            tmp_path / "capture.webm",
            gif_path=tmp_path / "demo.gif",
            mp4_path=None,
            gif_width=900,
            gif_fps=12,
            mp4_fps=20,
        )


def test_convert_webm_surfaces_ffmpeg_stderr_on_failure(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    webm = tmp_path / "capture.webm"
    webm.write_bytes(b"webm")

    def fail_run(cmd: list[str], **_kwargs: Any) -> subprocess.CompletedProcess[str]:
        raise subprocess.CalledProcessError(
            1, cmd, output="", stderr="[libx264] width not divisible by 2\n"
        )

    monkeypatch.setattr(record_demo.subprocess, "run", fail_run)
    with pytest.raises(RuntimeError, match="width not divisible by 2"):
        record_demo.convert_webm_to_outputs(
            webm,
            gif_path=tmp_path / "demo.gif",
            mp4_path=None,
            gif_width=900,
            gif_fps=12,
            mp4_fps=20,
            ffmpeg_bin="/usr/bin/ffmpeg",
        )


def test_convert_webm_output_modes_and_subprocess_errors(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    webm = tmp_path / "capture.webm"
    webm.write_bytes(b"webm")
    cmds: list[list[str]] = []

    def fake_run(cmd: list[str], **_kwargs: Any) -> subprocess.CompletedProcess[str]:
        cmds.append(cmd)
        Path(cmd[-1]).write_bytes(b"ok")
        return subprocess.CompletedProcess(cmd, 0, "", "")

    monkeypatch.setattr(record_demo.subprocess, "run", fake_run)

    # No-op when neither GIF nor MP4 is requested.
    record_demo.convert_webm_to_outputs(
        webm, gif_path=None, mp4_path=None, gif_width=900, gif_fps=12, mp4_fps=20
    )
    assert cmds == []

    # Default GIF-only uses a temporary MP4 and writes only the GIF.
    gif_only = tmp_path / "only.gif"
    record_demo.convert_webm_to_outputs(
        webm,
        gif_path=gif_only,
        mp4_path=None,
        gif_width=900,
        gif_fps=12,
        mp4_fps=20,
        ffmpeg_bin="/usr/bin/ffmpeg",
    )
    assert len(cmds) == 3
    assert gif_only.is_file()
    assert not Path(cmds[0][-1]).exists()

    # MP4-only runs just the H.264 encode pass.
    cmds.clear()
    mp4_only = tmp_path / "only.mp4"
    record_demo.convert_webm_to_outputs(
        webm,
        gif_path=None,
        mp4_path=mp4_only,
        gif_width=900,
        gif_fps=12,
        mp4_fps=20,
        ffmpeg_bin="/usr/bin/ffmpeg",
    )
    assert len(cmds) == 1
    assert mp4_only.is_file()

    # TimeoutExpired and OSError are wrapped into RuntimeError.
    def timeout_run(cmd: list[str], **_kwargs: Any) -> subprocess.CompletedProcess[str]:
        raise subprocess.TimeoutExpired(cmd, 300.0)

    monkeypatch.setattr(record_demo.subprocess, "run", timeout_run)
    with pytest.raises(RuntimeError, match="timed out"):
        record_demo._run_ffmpeg(["/usr/bin/ffmpeg"], "MP4 encode", timeout_seconds=5.0)

    def oserror_run(
        _cmd: list[str], **_kwargs: Any
    ) -> subprocess.CompletedProcess[str]:
        raise PermissionError("permission denied")

    monkeypatch.setattr(record_demo.subprocess, "run", oserror_run)
    with pytest.raises(RuntimeError, match="could not start"):
        record_demo._run_ffmpeg(["/usr/bin/ffmpeg"], "MP4 encode")


def test_run_recording_webm_only_skips_ffmpeg_and_copies_file(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    temp_dir = tmp_path / "pw_video_dir"
    temp_dir.mkdir()
    temp_webm = temp_dir / "capture.webm"
    temp_webm.write_bytes(b"webm-payload")
    out_webm = tmp_path / "out" / "demo.webm"

    monkeypatch.setattr(record_demo.shutil, "which", lambda _: None)
    monkeypatch.setattr(
        record_demo, "record_walkthrough", lambda _cfg: (temp_webm, 0.3)
    )
    cfg = record_demo.parse_config(["--no-gif", "--webm", str(out_webm)])
    record_demo.run_recording(cfg)

    assert out_webm.read_bytes() == b"webm-payload"
    assert not temp_dir.exists()


def test_run_recording_checks_ffmpeg_before_launching_browser_and_cleans_up(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    launched = False

    def fail_if_launched(_config: record_demo.RecordingConfig) -> tuple[Path, float]:
        nonlocal launched
        launched = True
        return tmp_path / "x.webm", 0.0

    monkeypatch.setattr(record_demo.shutil, "which", lambda _: None)
    monkeypatch.setattr(record_demo, "record_walkthrough", fail_if_launched)
    cfg = record_demo.parse_config(["--gif", str(tmp_path / "demo.gif")])
    with pytest.raises(RuntimeError, match="ffmpeg is required"):
        record_demo.run_recording(cfg)
    assert not launched

    temp_dir = tmp_path / "pw_video_dir"
    temp_dir.mkdir()
    temp_webm = temp_dir / "capture.webm"
    temp_webm.write_bytes(b"webm")
    monkeypatch.setattr(record_demo.shutil, "which", lambda _: "/usr/bin/ffmpeg")
    monkeypatch.setattr(
        record_demo, "record_walkthrough", lambda _cfg: (temp_webm, 0.2)
    )

    def fail_convert(*_args: Any, **_kwargs: Any) -> None:
        raise RuntimeError("encode failed")

    monkeypatch.setattr(record_demo, "convert_webm_to_outputs", fail_convert)
    with pytest.raises(RuntimeError, match="encode failed"):
        record_demo.run_recording(cfg)
    assert not temp_dir.exists()


def test_main_returns_exit_code_2_on_validation_error(
    capsys: pytest.CaptureFixture[str],
) -> None:
    code = record_demo.main(["--url", "file:///etc/passwd"])
    assert code == 2
    assert "http://" in capsys.readouterr().err


def test_main_returns_exit_code_1_on_runtime_error(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    def boom(_config: record_demo.RecordingConfig) -> None:
        raise RuntimeError("Browser walkthrough failed: timeout")

    monkeypatch.setattr(record_demo, "run_recording", boom)
    code = record_demo.main([])
    assert code == 1
    assert "Browser walkthrough failed: timeout" in capsys.readouterr().err


class _StubPage:

    def __init__(self) -> None:
        self.goto_calls: list[tuple[str, dict[str, Any]]] = []
        self.evaluated: list[str] = []
        self.shots: list[str] = []

    def goto(self, url: str, **kwargs: Any) -> None:
        self.goto_calls.append((url, kwargs))

    def evaluate(self, expr: str, *_args: Any) -> str:
        self.evaluated.append(expr)
        return "installed"

    def screenshot(self, **kwargs: Any) -> None:
        self.shots.append(str(kwargs.get("path", "")))


def test_drive_walkthrough_routes_fallback_modes(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[tuple[str, dict[str, Any]]] = []
    monkeypatch.setattr(record_demo.time, "sleep", lambda _s: None)
    monkeypatch.setattr(
        record_demo,
        "_run_meeting_and_validation_beats",
        lambda _p, _c, _t: events.append(("meeting", {})),
    )
    monkeypatch.setattr(
        record_demo,
        "_run_text_only_beat",
        lambda _p, _c, _t: events.append(("text_only", {})),
    )
    monkeypatch.setattr(
        record_demo,
        "_run_fallback_beat",
        lambda _p, _c, _t, **kw: events.append(("fallback", kw)),
    )

    # Auto mode with live Express fallback enabled.
    monkeypatch.setattr(record_demo, "_wait_for_app_ready", lambda _p, _t: True)
    auto_cfg = record_demo.parse_config(["--fallback", "auto"])
    page = _StubPage()
    trim = record_demo._drive_walkthrough(page, auto_cfg, 5000, 0.0)
    assert trim >= 0.0
    assert page.goto_calls == [
        ("http://127.0.0.1:8010/", {"wait_until": "networkidle", "timeout": 5000})
    ]
    assert events == [
        ("meeting", {}),
        ("text_only", {}),
        ("fallback", {"expect_express_surface": True}),
    ]

    # Require mode succeeds when fallbackAvailable=True.
    events.clear()
    req_cfg = record_demo.parse_config(["--fallback", "require"])
    record_demo._drive_walkthrough(_StubPage(), req_cfg, 5000, 0.0)
    assert events == [
        ("meeting", {}),
        ("text_only", {}),
        ("fallback", {"expect_express_surface": True}),
    ]

    # Auto mode offline (no GEMINI_API_KEY) records pruning without waiting for Express.
    events.clear()
    monkeypatch.setattr(record_demo, "_wait_for_app_ready", lambda _p, _t: False)
    record_demo._drive_walkthrough(_StubPage(), auto_cfg, 5000, 0.0)
    assert events == [
        ("meeting", {}),
        ("text_only", {}),
        ("fallback", {"expect_express_surface": False}),
    ]

    # Skip mode omits Beat 4 altogether.
    events.clear()
    skip_cfg = record_demo.parse_config(["--fallback", "skip"])
    record_demo._drive_walkthrough(_StubPage(), skip_cfg, 5000, 0.0)
    assert events == [("meeting", {}), ("text_only", {})]


def test_drive_walkthrough_rejects_require_fallback_when_unavailable(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(record_demo.time, "sleep", lambda _s: None)
    monkeypatch.setattr(record_demo, "_wait_for_app_ready", lambda _p, _t: False)
    req_cfg = record_demo.parse_config(["--fallback", "require"])
    with pytest.raises(RuntimeError, match="fallbackAvailable=false"):
        record_demo._drive_walkthrough(_StubPage(), req_cfg, 5000, 0.0)


def _install_fake_playwright(
    monkeypatch: pytest.MonkeyPatch,
    *,
    video_path: Path | None,
    drive_behavior: Any,
    fail_context_close: bool = False,
) -> dict[str, Any]:
    """Installs a fake `playwright.sync_api` module and returns recorded calls."""
    state: dict[str, Any] = {
        "launch_kwargs": None,
        "timeout_ms": None,
        "closed": [],
        "video_dir": None,
    }

    class FakePlaywrightError(Exception):
        pass

    class FakeVideo:

        def path(self) -> str:
            assert video_path is not None
            return str(video_path)

    class FakePage:

        def __init__(self) -> None:
            self.video = FakeVideo() if video_path is not None else None

        def close(self) -> None:
            state["closed"].append("page")

    class FakeContext:

        def new_page(self) -> FakePage:
            return FakePage()

        def close(self) -> None:
            state["closed"].append("context")
            if fail_context_close:
                raise FakePlaywrightError("Target closed")

    class FakeBrowser:

        def new_context(self, **kwargs: Any) -> FakeContext:
            state["video_dir"] = Path(kwargs["record_video_dir"])
            return FakeContext()

        def close(self) -> None:
            state["closed"].append("browser")

    class FakeChromium:

        def launch(self, **kwargs: Any) -> FakeBrowser:
            state["launch_kwargs"] = kwargs
            return FakeBrowser()

    class FakePlaywrightCM:
        chromium = FakeChromium()

        def __enter__(self) -> FakePlaywrightCM:
            return self

        def __exit__(self, *_exc: Any) -> None:
            return None

    fake_pkg = types.ModuleType("playwright")
    fake_sync = types.ModuleType("playwright.sync_api")
    fake_sync.Error = FakePlaywrightError  # type: ignore[attr-defined]
    fake_sync.sync_playwright = lambda: FakePlaywrightCM()  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "playwright", fake_pkg)
    monkeypatch.setitem(sys.modules, "playwright.sync_api", fake_sync)

    def _fake_drive(
        page: Any, config: Any, timeout_ms: int, context_start: float
    ) -> float:
        state["timeout_ms"] = timeout_ms
        return drive_behavior(
            page, config, timeout_ms, context_start, FakePlaywrightError
        )

    monkeypatch.setattr(record_demo, "_drive_walkthrough", _fake_drive)
    state["error_cls"] = FakePlaywrightError
    return state


def test_record_walkthrough_missing_playwright_raises_runtime_error(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    real_import = builtins.__import__

    def fake_import(name: str, *args: Any, **kwargs: Any) -> Any:
        if name == "playwright.sync_api":
            raise ImportError("No module named 'playwright'")
        return real_import(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", fake_import)
    cfg = record_demo.parse_config([])
    with pytest.raises(RuntimeError, match="Playwright is required"):
        record_demo.record_walkthrough(cfg)


def test_record_walkthrough_clamps_timeout_and_wraps_playwright_errors(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    # Happy path: sub-ms timeout clamps to 1 ms and channel/headed kwargs pass through.
    webm_file = tmp_path / "captured.webm"
    webm_file.write_bytes(b"webm")
    state = _install_fake_playwright(
        monkeypatch,
        video_path=webm_file,
        drive_behavior=lambda _p, _c, _t, _s, _err: 0.4,
    )
    cfg = record_demo.parse_config(
        ["--timeout", "0.0001", "--channel", "chrome", "--headed"]
    )
    recorded, trim = record_demo.record_walkthrough(cfg)
    assert recorded == webm_file
    assert trim == 0.4
    assert state["timeout_ms"] == 1
    assert state["launch_kwargs"] == {"headless": False, "channel": "chrome"}
    assert "browser" in state["closed"]
    if state["video_dir"] is not None and state["video_dir"].exists():
        state["video_dir"].rmdir()

    # PlaywrightError during walkthrough is wrapped into RuntimeError and caught by main(),
    # even when context.close() also raises PlaywrightError during teardown.
    def raise_pw(
        _p: Any, _c: Any, _t: int, _s: float, err_cls: type[Exception]
    ) -> float:
        raise err_cls("Timeout 45000ms exceeded")

    state2 = _install_fake_playwright(
        monkeypatch,
        video_path=webm_file,
        drive_behavior=raise_pw,
        fail_context_close=True,
    )
    monkeypatch.setattr(record_demo.shutil, "which", lambda _: "/usr/bin/ffmpeg")
    code = record_demo.main([])
    assert code == 1
    assert (
        "Playwright recording failed: Timeout 45000ms exceeded"
        in capsys.readouterr().err
    )
    assert state2["video_dir"] is not None
    assert not state2["video_dir"].exists()
    assert "browser" in state2["closed"]


def test_record_walkthrough_cleans_up_temp_dir_on_interrupt_and_missing_video(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def raise_interrupt(*_args: Any) -> float:
        raise KeyboardInterrupt()

    state_int = _install_fake_playwright(
        monkeypatch,
        video_path=tmp_path / "x.webm",
        drive_behavior=raise_interrupt,
    )
    with pytest.raises(KeyboardInterrupt):
        record_demo.record_walkthrough(record_demo.parse_config([]))
    assert state_int["video_dir"] is not None
    assert not state_int["video_dir"].exists()
    assert "browser" in state_int["closed"]

    state_novid = _install_fake_playwright(
        monkeypatch,
        video_path=None,
        drive_behavior=lambda *_args: 0.0,
    )
    with pytest.raises(RuntimeError, match="did not produce a video"):
        record_demo.record_walkthrough(record_demo.parse_config([]))
    assert state_novid["video_dir"] is not None
    assert not state_novid["video_dir"].exists()
