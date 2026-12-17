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

"""Unit tests for the JotBoard demo video tool.

None of these tests need a phone, ffmpeg, or network access. The record stage
runs against a fake device and a fake clock.
"""

from __future__ import annotations

import json
import pathlib
import wave
from typing import Any

import pytest

import make_demo_video as tool

TOOL_DIR = pathlib.Path(tool.__file__).resolve().parent

NARRATION = {
    "voice": {"model": "tts-model", "name": "Voice", "check_model": "asr-model"},
    "clips": [
        {"id": "one", "text": "First line."},
        {"id": "two", "text": "Second line."},
    ],
}

STORYBOARD = {
    "app": {"package": "com.example.app", "activity": ".Main"},
    "sync_marker": {"do": {"tap": "Notes"}, "undo": {"tap": "Home"}},
    "steps": [
        {"say": "one"},
        {"say": "two", "before": [{"tap": "Notes", "class": "Button"}]},
    ],
}


def _narration() -> tool.Narration:
    return tool.parse_narration(NARRATION)


# --- Input files -----------------------------------------------------------


def test_shipped_inputs_are_valid_and_consistent() -> None:
    narration, storyboard = tool.load_inputs(
        TOOL_DIR / "narration.json", TOOL_DIR / "storyboard.json"
    )
    assert [step.say for step in storyboard.steps] == [c.id for c in narration.clips]
    assert storyboard.require_airplane_mode


def test_parse_narration_rejects_duplicate_ids_and_unknown_keys() -> None:
    duplicate = {**NARRATION, "clips": [NARRATION["clips"][0]] * 2}
    with pytest.raises(tool.DemoVideoError, match="duplicate id 'one'"):
        tool.parse_narration(duplicate)
    with pytest.raises(tool.DemoVideoError, match="unknown keys"):
        tool.parse_narration({**NARRATION, "voices": {}})


def test_parse_storyboard_checks_steps_against_narration() -> None:
    narration = _narration()
    parsed = tool.parse_storyboard(STORYBOARD, narration)
    assert parsed.steps[1].before == (tool.Action("tap", label="Notes", cls="Button"),)

    missing = {**STORYBOARD, "steps": [{"say": "one"}]}
    with pytest.raises(tool.DemoVideoError, match=r"no step says clips \['two'\]"):
        tool.parse_storyboard(missing, narration)

    twice = {**STORYBOARD, "steps": [{"say": "one"}, {"say": "one"}]}
    with pytest.raises(tool.DemoVideoError, match="used twice"):
        tool.parse_storyboard(twice, narration)

    unknown = {**STORYBOARD, "steps": [{"say": "one"}, {"say": "three"}]}
    with pytest.raises(tool.DemoVideoError, match="no clip with id 'three'"):
        tool.parse_storyboard(unknown, narration)


@pytest.mark.parametrize(
    "raw",
    [
        {"tap": "Notes", "swipe": [0, 0, 1, 1]},
        {"tap": [10]},
        {"swipe": [1, 2, 3]},
        {"tap": "Notes", "klass": "Button"},
        {},
    ],
)
def test_parse_action_rejects_malformed_actions(raw: dict[str, Any]) -> None:
    with pytest.raises(tool.DemoVideoError):
        tool.parse_action(raw, "step")


def test_parse_action_accepts_each_kind() -> None:
    assert tool.parse_action({"tap": [5, 6]}, "s").point == (5, 6)
    swipe = tool.parse_action({"swipe": [1, 2, 3, 4], "ms": 200}, "s")
    assert (swipe.swipe, swipe.duration_ms) == ((1, 2, 3, 4), 200)
    assert tool.parse_action({"wait": 0.5}, "s").seconds == 0.5
    assert tool.parse_action({"key": 4, "at": 1.5}, "s") == tool.Action(
        "key", keycode=4, at=1.5
    )


# --- Transcript check and cache key ---------------------------------------


def test_transcript_matches_ignores_case_and_punctuation() -> None:
    ok, ratio = tool.transcript_matches(
        "Conference Trip gets a different layout. A schedule, and two hotels.",
        "conference trip gets a different layout: a schedule and two hotels",
    )
    assert ok and ratio == 1.0


def test_transcript_rejects_prompt_read_aloud_and_repeats() -> None:
    line = "Again, just two notes."
    assert not tool.transcript_matches(
        line, "Say in a warm conversational tone. Again, just two notes."
    )[0]
    assert not tool.transcript_matches(line, f"{line} {line}")[0]
    assert not tool.transcript_matches(line, "Something else entirely.")[0]


def test_clip_cache_key_changes_with_text_and_voice() -> None:
    narration = _narration()
    clip = narration.clips[0]
    key = tool.clip_cache_key(narration.voice, clip)
    assert key == tool.clip_cache_key(narration.voice, tool.Clip("renamed", clip.text))
    assert key != tool.clip_cache_key(narration.voice, tool.Clip("one", "Edited."))
    other_voice = tool.Voice("tts-model", "Other", "asr-model")
    assert key != tool.clip_cache_key(other_voice, clip)


# --- Timing ----------------------------------------------------------------


def test_step_hold_uses_clip_length_or_minimum() -> None:
    timing = tool.Timing(gap=0.6, min_hold=3.0)
    assert tool.step_hold(tool.Step("a"), 10.0, timing) == pytest.approx(10.6)
    assert tool.step_hold(tool.Step("a"), 1.0, timing) == 3.0
    assert tool.step_hold(tool.Step("a", min_hold=2.0), 1.0, timing) == 2.0


def test_recording_offset_uses_first_scene_change() -> None:
    assert tool.recording_offset(3.6, [2.8, 4.3, 9.0]) == pytest.approx(0.8)
    with pytest.raises(tool.DemoVideoError, match="no abrupt screen change"):
        tool.recording_offset(3.6, [])
    with pytest.raises(tool.DemoVideoError, match="implausible"):
        tool.recording_offset(3.6, [20.0])


def test_place_clips_converts_script_times_to_video_times() -> None:
    cut, length, placements = tool.place_clips(
        [{"id": "one", "start": 8.0}, {"id": "two", "start": 14.0}],
        {"one": 5.0, "two": 4.0},
        offset=1.0,
        story_start=7.5,
        story_end=20.0,
    )
    assert cut == pytest.approx(6.0)
    assert length == pytest.approx(13.0)
    assert [(p.id, p.start) for p in placements] == [
        ("one", pytest.approx(1.0)),
        ("two", pytest.approx(7.0)),
    ]


def test_place_clips_rejects_overlap_and_overrun() -> None:
    starts = [{"id": "one", "start": 8.0}, {"id": "two", "start": 10.0}]
    with pytest.raises(tool.DemoVideoError, match="before the previous clip"):
        tool.place_clips(starts, {"one": 5.0, "two": 1.0}, 1.0, 7.5, 30.0)
    with pytest.raises(tool.DemoVideoError, match="runs past the end"):
        tool.place_clips(starts[:1], {"one": 50.0}, 1.0, 7.5, 20.0)


# --- Audio files -----------------------------------------------------------


def test_write_wav_keeps_complete_wav_files(tmp_path: pathlib.Path) -> None:
    source = tmp_path / "source.wav"
    with wave.open(str(source), "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(48000)
        out.writeframes(b"\x00\x00" * 480)
    target = tmp_path / "target.wav"
    tool.write_wav(target, "audio/wav", source.read_bytes())
    assert target.read_bytes() == source.read_bytes()


def test_write_wav_wraps_raw_pcm_at_the_stated_rate(tmp_path: pathlib.Path) -> None:
    target = tmp_path / "pcm.wav"
    tool.write_wav(target, "audio/L16;codec=pcm;rate=16000", b"\x00\x00" * 160)
    with wave.open(str(target), "rb") as wav:
        assert (wav.getframerate(), wav.getnframes()) == (16000, 160)


# --- Record stage, against a fake device and clock -------------------------


class FakeClock:

    def __init__(self) -> None:
        self.now = 100.0

    def monotonic(self) -> float:
        return self.now

    def sleep(self, seconds: float) -> None:
        self.now += max(seconds, 0.0)


class FakeDevice(tool.Device):
    """Reports a fixed screen and logs every adb command."""

    POINTS = {
        "Notes": (10, 10),
        "Home": (20, 20),
        "Over budget by $83": (30, 30),
    }

    def __init__(self, clock: FakeClock, airplane_mode: str = "1") -> None:
        self.clock = clock
        self.airplane_mode = airplane_mode
        self.commands: list[tuple[str, ...]] = []

    def adb(self, *args: str, check: bool = True) -> str:
        self.commands.append(args)
        return ""

    def setting(self, namespace: str, name: str) -> str:
        return self.airplane_mode if name == "airplane_mode_on" else "0"

    def labels(self) -> list[tuple[str, str, tuple[int, int]]]:
        self.clock.sleep(1.2)  # A UI dump is slow on a real device.
        return [("android.widget.Button", k, v) for k, v in self.POINTS.items()]

    def taps(self) -> list[tuple[str, str]]:
        return [
            (c[3], c[4]) for c in self.commands if c[:3] == ("shell", "input", "tap")
        ]


class FakeRecorder:

    def wait(self, timeout: float | None = None) -> int:
        return 0

    def terminate(self) -> None:
        pass


@pytest.fixture
def recording(
    monkeypatch: pytest.MonkeyPatch, tmp_path: pathlib.Path
) -> tuple[FakeClock, pathlib.Path]:
    clock = FakeClock()
    monkeypatch.setattr(tool.time, "monotonic", clock.monotonic)
    monkeypatch.setattr(tool.time, "sleep", clock.sleep)
    monkeypatch.setattr(tool.subprocess, "Popen", lambda *a, **k: FakeRecorder())
    monkeypatch.setattr(tool, "media_duration", lambda path: 42.0)
    monkeypatch.setattr(
        tool, "clip_durations", lambda narration, out: {"one": 5.0, "two": 1.0}
    )
    return clock, tmp_path


def test_run_record_paces_steps_to_clips_and_restores_settings(
    recording: tuple[FakeClock, pathlib.Path],
) -> None:
    clock, out = recording
    narration = _narration()
    board = {
        **STORYBOARD,
        "require": {"airplane_mode": True},
        "steps": [
            {"say": "one", "wait_for": "Over budget"},
            {"say": "two", "before": [{"tap": "Notes"}]},
        ],
    }
    storyboard = tool.parse_storyboard(board, narration)
    device = FakeDevice(clock)

    tool.run_record(narration, storyboard, out, device)

    timeline = json.loads((out / "timeline.json").read_text())
    assert timeline["ok"]
    assert [c["id"] for c in timeline["clips"]] == ["one", "two"]
    first, second = (c["start"] for c in timeline["clips"])
    # The second line starts only after the first clip and its gap are over.
    assert second - first >= 5.0 + storyboard.timing.gap
    assert timeline["marker"] < timeline["story_start"] < first
    # Marker tap, marker undo, then the step's own tap on "Notes".
    assert device.taps() == [("10", "10"), ("20", "20"), ("10", "10")]
    assert ("shell", "cmd", "notification", "set_dnd", "priority") in device.commands
    assert ("shell", "cmd", "notification", "set_dnd", "off") in device.commands
    assert device.commands[-2][:2] == ("pull", tool.REMOTE_RECORDING)


def test_run_record_refuses_without_required_airplane_mode(
    recording: tuple[FakeClock, pathlib.Path],
) -> None:
    clock, out = recording
    narration = _narration()
    board = {**STORYBOARD, "require": {"airplane_mode": True}}
    storyboard = tool.parse_storyboard(board, narration)
    device = FakeDevice(clock, airplane_mode="0")
    with pytest.raises(tool.DemoVideoError, match="airplane mode"):
        tool.run_record(narration, storyboard, out, device)
    assert device.taps() == []


def test_run_record_fails_when_awaited_label_never_appears(
    recording: tuple[FakeClock, pathlib.Path],
) -> None:
    clock, out = recording
    narration = _narration()
    board = {
        **STORYBOARD,
        "steps": [{"say": "one", "wait_for": "Never shown"}, {"say": "two"}],
    }
    storyboard = tool.parse_storyboard(board, narration)
    device = FakeDevice(clock)
    with pytest.raises(tool.DemoVideoError, match="'Never shown' never appeared"):
        tool.run_record(narration, storyboard, out, device)
    # The failed run is marked so the merge stage refuses to use it, and the
    # phone's settings are still restored.
    assert not json.loads((out / "timeline.json").read_text())["ok"]
    assert ("shell", "cmd", "notification", "set_dnd", "off") in device.commands


def test_run_record_rejects_storyboards_longer_than_the_recording_limit(
    recording: tuple[FakeClock, pathlib.Path], monkeypatch: pytest.MonkeyPatch
) -> None:
    clock, out = recording
    monkeypatch.setattr(
        tool, "clip_durations", lambda narration, out: {"one": 120.0, "two": 90.0}
    )
    narration = _narration()
    storyboard = tool.parse_storyboard(STORYBOARD, narration)
    device = FakeDevice(clock)
    with pytest.raises(tool.DemoVideoError, match="screen recording limit"):
        tool.run_record(narration, storyboard, out, device)
    assert device.commands == []
