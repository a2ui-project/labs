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

"""Unit tests for the Playwright/ffmpeg Card Dealer demo recording script."""

from __future__ import annotations

import subprocess
from pathlib import Path
from typing import Any

import pytest

from scripts import record_demo


def test_parse_viewport_accepts_valid_dimensions() -> None:
    vp = record_demo.parse_viewport("1180x900")
    assert vp == record_demo.Viewport(width=1180, height=900)
    assert record_demo.parse_viewport("1280X720") == record_demo.Viewport(
        width=1280, height=720
    )


@pytest.mark.parametrize(
    "raw",
    [
        "1180",
        "1180x900x1",
        "abcx900",
        "200x900",
        "5000x900",
        "1180x100",
        "1180x3000",
        "1181x900",
        "1180x901",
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
    assert default_cfg.viewport == record_demo.Viewport(width=1180, height=900)
    assert default_cfg.gif_width == 900
    assert default_cfg.gif_fps == 12
    assert default_cfg.mp4_fps == 20
    assert default_cfg.mode == "auto"

    mp4_out = tmp_path / "out.mp4"
    custom_cfg = record_demo.parse_config([
        "--url",
        "http://localhost:8010",
        "--no-gif",
        "--mp4",
        str(mp4_out),
        "--mode",
        "prose",
        "--channel",
        "chrome",
        "--mp4-fps",
        "25",
    ])
    assert custom_cfg.gif_path is None
    assert custom_cfg.mp4_path == mp4_out
    assert custom_cfg.mode == "prose"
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


class _StubPage:

    def goto(self, _url: str, **_kwargs: Any) -> None:
        pass

    def evaluate(self, _expr: str, *_args: Any) -> str:
        return "installed"

    def screenshot(self, **_kwargs: Any) -> None:
        pass


def test_drive_walkthrough_switches_tab_when_prose_mode_on_live_server(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[tuple[str, dict[str, Any]]] = []
    monkeypatch.setattr(record_demo.time, "sleep", lambda _s: None)
    monkeypatch.setattr(record_demo, "_wait_for_app_ready", lambda _p, _t: True)
    monkeypatch.setattr(
        record_demo,
        "_run_live_chat_beats",
        lambda _p, _c, _t: events.append(("live", {})),
    )
    monkeypatch.setattr(
        record_demo,
        "_run_direct_prose_beats",
        lambda _p, _c, _t, **kw: events.append(("prose", kw)),
    )

    prose_cfg = record_demo.parse_config(["--mode", "prose"])
    record_demo._drive_walkthrough(_StubPage(), prose_cfg, 5000, 0.0)
    assert events == [("prose", {"switch_tab": True, "include_abstain": True})]

    events.clear()
    auto_cfg = record_demo.parse_config(["--mode", "auto"])
    record_demo._drive_walkthrough(_StubPage(), auto_cfg, 5000, 0.0)
    assert events == [
        ("live", {}),
        ("prose", {"switch_tab": True, "include_abstain": False}),
    ]


def test_drive_walkthrough_rejects_live_mode_without_llm_key(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(record_demo.time, "sleep", lambda _s: None)
    monkeypatch.setattr(record_demo, "_wait_for_app_ready", lambda _p, _t: False)
    live_cfg = record_demo.parse_config(["--mode", "live"])
    with pytest.raises(RuntimeError, match="has_llm_key=false"):
        record_demo._drive_walkthrough(_StubPage(), live_cfg, 5000, 0.0)
