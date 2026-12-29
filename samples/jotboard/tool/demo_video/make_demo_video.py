#!/usr/bin/env python3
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
#
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///

"""Regenerates the narrated JotBoard demo video from two JSON files.

`narration.json` holds the voiceover lines. `storyboard.json` holds the UI
events on the phone and names the line that plays over each one. The tool runs
four stages:

1. `voice`: turns each line into a WAV clip with a Gemini speech model. Every
   clip is transcribed back and kept only if the words match the line. Clips
   are cached, so only edited lines are generated again.
2. `record`: drives the app on a connected Android device over `adb` and
   records the screen. Each step waits for its clip to finish, so the video is
   paced to the audio.
3. `merge`: trims the recording and lays each clip over the moment its UI
   event happened.
4. `verify`: writes one frame per line to contact sheets and checks a
   transcript of the final audio against the narration.

Requires `adb`, `ffmpeg`, and `ffprobe` on `PATH`. The `voice` and `verify`
stages read the API key from the `GEMINI_API_KEY` environment variable.

Example usage from `samples/jotboard/`:

    python3 tool/demo_video/make_demo_video.py
    python3 tool/demo_video/make_demo_video.py voice
    python3 tool/demo_video/make_demo_video.py merge verify --out build/demo_video
"""

from __future__ import annotations

import argparse
import base64
import dataclasses
import difflib
import hashlib
import json
import os
import pathlib
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
import wave
import xml.etree.ElementTree
from collections.abc import Callable, Mapping, Sequence
from typing import Any, TypeVar

STAGES = ("voice", "record", "merge", "verify")
API_ROOT = "https://generativelanguage.googleapis.com/v1beta/models"
# `screenrecord` stops on its own after this many seconds.
RECORDING_LIMIT_SECONDS = 180.0
REMOTE_RECORDING = "/sdcard/demo_video_recording.mp4"
REMOTE_UI_DUMP = "/sdcard/demo_video_window_dump.xml"
_BOUNDS = re.compile(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]")
_T = TypeVar("_T")


class DemoVideoError(Exception):
    """Raised when an input file is invalid or a stage cannot complete."""


# ---------------------------------------------------------------------------
# Input files
# ---------------------------------------------------------------------------


@dataclasses.dataclass(frozen=True)
class Clip:
    """One narration line."""

    id: str
    text: str


@dataclasses.dataclass(frozen=True)
class Voice:
    """Speech settings shared by every clip."""

    model: str
    name: str
    check_model: str
    style_prompt: str | None = None


@dataclasses.dataclass(frozen=True)
class Narration:
    voice: Voice
    clips: tuple[Clip, ...]

    def clip(self, clip_id: str) -> Clip:
        for clip in self.clips:
            if clip.id == clip_id:
                return clip
        raise DemoVideoError(f"narration has no clip with id {clip_id!r}")


@dataclasses.dataclass(frozen=True)
class Action:
    """One UI event.

    `kind` is `tap`, `swipe`, `wait`, or `key`. A tap targets either the first
    on-screen element whose label contains `label` (and whose class contains
    `cls`, when given) or a fixed `point`.
    """

    kind: str
    label: str | None = None
    cls: str | None = None
    point: tuple[int, int] | None = None
    swipe: tuple[int, int, int, int] | None = None
    duration_ms: int = 350
    seconds: float = 0.0
    keycode: int = 0
    at: float = 0.0


@dataclasses.dataclass(frozen=True)
class Step:
    """A narration line and the UI events around it."""

    say: str
    before: tuple[Action, ...] = ()
    during: tuple[Action, ...] = ()
    after: tuple[Action, ...] = ()
    wait_for: str | None = None
    wait_timeout: float = 25.0
    min_hold: float | None = None


@dataclasses.dataclass(frozen=True)
class Timing:
    """Pauses, in seconds, that shape the pacing."""

    lead: float = 0.3
    gap: float = 0.6
    min_hold: float = 3.0
    end_hold: float = 1.5


@dataclasses.dataclass(frozen=True)
class Storyboard:
    package: str
    activity: str
    reset_files: tuple[str, ...]
    launch_wait: float
    require_airplane_mode: bool
    timing: Timing
    marker: Action
    marker_undo: Action
    steps: tuple[Step, ...]


def _reject_unknown(where: str, raw: Mapping[str, Any], allowed: set[str]) -> None:
    unknown = sorted(set(raw) - allowed)
    if unknown:
        raise DemoVideoError(f"{where}: unknown keys {unknown}")


def parse_action(raw: Any, where: str) -> Action:
    """Parses one action object from the storyboard."""
    if not isinstance(raw, dict):
        raise DemoVideoError(f"{where}: an action must be an object, got {raw!r}")
    kinds = [k for k in ("tap", "swipe", "wait", "key") if k in raw]
    if len(kinds) != 1:
        raise DemoVideoError(
            f"{where}: an action needs exactly one of tap, swipe, wait, key"
        )
    kind = kinds[0]
    at = float(raw.get("at", 0.0))
    if kind == "tap":
        _reject_unknown(where, raw, {"tap", "class", "at"})
        target = raw["tap"]
        if isinstance(target, str) and target:
            return Action("tap", label=target, cls=raw.get("class"), at=at)
        if (
            isinstance(target, list)
            and len(target) == 2
            and all(isinstance(v, int) for v in target)
        ):
            return Action("tap", point=(target[0], target[1]), at=at)
        raise DemoVideoError(f"{where}: tap must be a label or [x, y], got {target!r}")
    if kind == "swipe":
        _reject_unknown(where, raw, {"swipe", "ms", "at"})
        points = raw["swipe"]
        if not (
            isinstance(points, list)
            and len(points) == 4
            and all(isinstance(v, int) for v in points)
        ):
            raise DemoVideoError(f"{where}: swipe must be [x1, y1, x2, y2]")
        return Action(
            "swipe",
            swipe=(points[0], points[1], points[2], points[3]),
            duration_ms=int(raw.get("ms", 350)),
            at=at,
        )
    if kind == "wait":
        _reject_unknown(where, raw, {"wait", "at"})
        return Action("wait", seconds=float(raw["wait"]), at=at)
    _reject_unknown(where, raw, {"key", "at"})
    return Action("key", keycode=int(raw["key"]), at=at)


def _parse_actions(raw: Any, where: str) -> tuple[Action, ...]:
    if not isinstance(raw, list):
        raise DemoVideoError(f"{where}: expected a list of actions")
    return tuple(parse_action(item, f"{where}[{i}]") for i, item in enumerate(raw))


def parse_narration(raw: Any) -> Narration:
    """Parses and validates the contents of `narration.json`."""
    if not isinstance(raw, dict):
        raise DemoVideoError("narration: expected an object")
    _reject_unknown("narration", raw, {"voice", "clips"})
    voice_raw = raw.get("voice")
    if not isinstance(voice_raw, dict):
        raise DemoVideoError("narration.voice: expected an object")
    _reject_unknown(
        "narration.voice", voice_raw, {"model", "name", "check_model", "style_prompt"}
    )
    for key in ("model", "name", "check_model"):
        if not isinstance(voice_raw.get(key), str) or not voice_raw[key]:
            raise DemoVideoError(f"narration.voice.{key}: expected a non-empty string")
    voice = Voice(
        model=voice_raw["model"],
        name=voice_raw["name"],
        check_model=voice_raw["check_model"],
        style_prompt=voice_raw.get("style_prompt") or None,
    )
    clips_raw = raw.get("clips")
    if not isinstance(clips_raw, list) or not clips_raw:
        raise DemoVideoError("narration.clips: expected a non-empty list")
    clips: list[Clip] = []
    for i, item in enumerate(clips_raw):
        where = f"narration.clips[{i}]"
        if not isinstance(item, dict):
            raise DemoVideoError(f"{where}: expected an object")
        _reject_unknown(where, item, {"id", "text"})
        clip_id, text = item.get("id"), item.get("text")
        if not isinstance(clip_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]+", clip_id):
            raise DemoVideoError(f"{where}.id: use letters, digits, '_' and '-' only")
        if not isinstance(text, str) or not text.strip():
            raise DemoVideoError(f"{where}.text: expected a non-empty string")
        if any(c.id == clip_id for c in clips):
            raise DemoVideoError(f"{where}.id: duplicate id {clip_id!r}")
        clips.append(Clip(clip_id, text.strip()))
    return Narration(voice, tuple(clips))


def parse_storyboard(raw: Any, narration: Narration) -> Storyboard:
    """Parses `storyboard.json` and checks it against the narration.

    Every step must name an existing clip, and every clip must be used exactly
    once, so an edit to one file that forgets the other is caught here.
    """
    if not isinstance(raw, dict):
        raise DemoVideoError("storyboard: expected an object")
    _reject_unknown(
        "storyboard", raw, {"app", "require", "timing", "sync_marker", "steps"}
    )
    app = raw.get("app")
    if not isinstance(app, dict):
        raise DemoVideoError("storyboard.app: expected an object")
    _reject_unknown(
        "storyboard.app", app, {"package", "activity", "reset_files", "launch_wait"}
    )
    for key in ("package", "activity"):
        if not isinstance(app.get(key), str) or not app[key]:
            raise DemoVideoError(f"storyboard.app.{key}: expected a non-empty string")
    require = raw.get("require", {})
    _reject_unknown("storyboard.require", require, {"airplane_mode"})
    timing_raw = raw.get("timing", {})
    _reject_unknown(
        "storyboard.timing", timing_raw, {"lead", "gap", "min_hold", "end_hold"}
    )
    timing = Timing(**{k: float(v) for k, v in timing_raw.items()})
    marker_raw = raw.get("sync_marker")
    if not isinstance(marker_raw, dict):
        raise DemoVideoError("storyboard.sync_marker: expected an object")
    _reject_unknown("storyboard.sync_marker", marker_raw, {"do", "undo"})
    marker = parse_action(marker_raw.get("do"), "storyboard.sync_marker.do")
    marker_undo = parse_action(marker_raw.get("undo"), "storyboard.sync_marker.undo")

    steps_raw = raw.get("steps")
    if not isinstance(steps_raw, list) or not steps_raw:
        raise DemoVideoError("storyboard.steps: expected a non-empty list")
    steps: list[Step] = []
    for i, item in enumerate(steps_raw):
        where = f"storyboard.steps[{i}]"
        if not isinstance(item, dict):
            raise DemoVideoError(f"{where}: expected an object")
        _reject_unknown(
            where,
            item,
            {
                "say",
                "before",
                "during",
                "after",
                "wait_for",
                "wait_timeout",
                "min_hold",
            },
        )
        say = item.get("say")
        if not isinstance(say, str):
            raise DemoVideoError(f"{where}.say: expected a clip id")
        narration.clip(say)
        if any(s.say == say for s in steps):
            raise DemoVideoError(f"{where}.say: clip {say!r} is used twice")
        min_hold = item.get("min_hold")
        steps.append(
            Step(
                say=say,
                before=_parse_actions(item.get("before", []), f"{where}.before"),
                during=_parse_actions(item.get("during", []), f"{where}.during"),
                after=_parse_actions(item.get("after", []), f"{where}.after"),
                wait_for=item.get("wait_for"),
                wait_timeout=float(item.get("wait_timeout", 25.0)),
                min_hold=None if min_hold is None else float(min_hold),
            )
        )
    unused = [c.id for c in narration.clips if all(s.say != c.id for s in steps)]
    if unused:
        raise DemoVideoError(f"storyboard.steps: no step says clips {unused}")
    return Storyboard(
        package=app["package"],
        activity=app["activity"],
        reset_files=tuple(app.get("reset_files", [])),
        launch_wait=float(app.get("launch_wait", 6.0)),
        require_airplane_mode=bool(require.get("airplane_mode", False)),
        timing=timing,
        marker=marker,
        marker_undo=marker_undo,
        steps=tuple(steps),
    )


def load_inputs(
    narration_path: pathlib.Path, storyboard_path: pathlib.Path
) -> tuple[Narration, Storyboard]:
    """Reads and validates both input files."""
    narration = parse_narration(json.loads(narration_path.read_text()))
    storyboard = parse_storyboard(json.loads(storyboard_path.read_text()), narration)
    return narration, storyboard


# ---------------------------------------------------------------------------
# Pure helpers
# ---------------------------------------------------------------------------


def spoken_words(text: str) -> list[str]:
    """Lowercases text and strips punctuation so transcripts can be compared."""
    cleaned = re.sub(r"[^a-z0-9 ]", "", text.lower().replace("-", " "))
    return cleaned.split()


def transcript_matches(
    expected: str, heard: str, min_ratio: float = 0.92, max_extra_words: int = 2
) -> tuple[bool, float]:
    """Returns whether a transcript says the expected line, and the match ratio.

    The word-count limit rejects a clip that reads its prompt aloud or says its
    line twice, which a ratio alone can miss on short lines.
    """
    want, got = spoken_words(expected), spoken_words(heard)
    ratio = difflib.SequenceMatcher(None, want, got).ratio()
    return ratio >= min_ratio and abs(len(want) - len(got)) <= max_extra_words, ratio


def clip_cache_key(voice: Voice, clip: Clip) -> str:
    """Returns a hash that changes when a clip has to be generated again."""
    payload = json.dumps(
        [voice.model, voice.name, voice.style_prompt, clip.text], ensure_ascii=False
    )
    return hashlib.sha256(payload.encode()).hexdigest()


def step_hold(step: Step, clip_seconds: float, timing: Timing) -> float:
    """Returns how long a step holds the screen after its line starts."""
    floor = timing.min_hold if step.min_hold is None else step.min_hold
    return max(clip_seconds + timing.gap, floor)


def recording_offset(marker_time: float, scene_changes: Sequence[float]) -> float:
    """Returns when the recording started, on the script clock.

    The sync marker is the first abrupt screen change in the recording, so the
    gap between its script time and its video time is the start offset.
    """
    if not scene_changes:
        raise DemoVideoError("the recording has no abrupt screen change to sync on")
    offset = marker_time - scene_changes[0]
    if not 0.0 <= offset <= 5.0:
        raise DemoVideoError(f"implausible recording start offset of {offset:.2f}s")
    return offset


@dataclasses.dataclass(frozen=True)
class Placement:
    """Where one clip sits in the final video."""

    id: str
    start: float
    duration: float


def place_clips(
    clip_starts: Sequence[Mapping[str, Any]],
    durations: Mapping[str, float],
    offset: float,
    story_start: float,
    story_end: float,
    pre_roll: float = 0.5,
) -> tuple[float, float, list[Placement]]:
    """Converts script-clock clip times into positions in the trimmed video.

    Returns the trim point in the raw recording, the length of the final
    video, and one placement per clip.
    """
    cut = story_start - offset - pre_roll
    length = story_end - story_start + pre_roll
    placements: list[Placement] = []
    previous_end = 0.0
    for entry in clip_starts:
        clip_id = entry["id"]
        start = float(entry["start"]) - offset - cut
        if start < previous_end:
            raise DemoVideoError(
                f"clip {clip_id!r} starts before the previous clip has finished"
            )
        previous_end = start + durations[clip_id]
        placements.append(Placement(clip_id, start, durations[clip_id]))
    if previous_end > length:
        raise DemoVideoError("the narration runs past the end of the recording")
    return cut, length, placements


# ---------------------------------------------------------------------------
# Shell and API helpers
# ---------------------------------------------------------------------------


def _run(
    command: Sequence[str], check: bool = True
) -> subprocess.CompletedProcess[str]:
    result = subprocess.run(command, capture_output=True, text=True)
    if check and result.returncode != 0:
        raise DemoVideoError(
            f"{' '.join(command[:3])} failed: {result.stderr.strip()[-400:]}"
        )
    return result


def media_duration(path: pathlib.Path) -> float:
    out = _run([
        "ffprobe",
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "csv=p=0",
        str(path),
    ]).stdout
    return float(out.strip())


def _api_key() -> str:
    key = os.environ.get("GEMINI_API_KEY")
    if not key:
        raise DemoVideoError("set GEMINI_API_KEY to run the voice and verify stages")
    return key


def _post(model: str, body: Mapping[str, Any]) -> Any:
    request = urllib.request.Request(
        f"{API_ROOT}/{model}:generateContent",
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json", "x-goog-api-key": _api_key()},
    )
    with urllib.request.urlopen(request, timeout=180) as response:
        return json.load(response)


def _with_retries(call: Callable[[], _T], what: str, attempts: int = 5) -> _T:
    """Retries transient API failures; client errors fail straight away."""
    for attempt in range(1, attempts + 1):
        try:
            return call()
        except urllib.error.HTTPError as error:
            detail = error.read().decode(errors="replace")[:300]
            if error.code in (400, 401, 403, 404):
                raise DemoVideoError(f"{what}: HTTP {error.code}: {detail}") from error
            print(f"  {what}: HTTP {error.code}, retrying", flush=True)
        except (urllib.error.URLError, TimeoutError, KeyError, IndexError) as error:
            print(f"  {what}: {type(error).__name__}, retrying", flush=True)
        time.sleep(4 * attempt)
    raise DemoVideoError(f"{what}: gave up after {attempts} attempts")


def synthesize(voice: Voice, text: str) -> tuple[str, bytes]:
    """Returns the MIME type and audio bytes for one spoken line."""
    prompt = f"{voice.style_prompt} {text}" if voice.style_prompt else text
    data = _post(
        voice.model,
        {
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {
                "responseModalities": ["AUDIO"],
                "speechConfig": {
                    "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": voice.name}}
                },
            },
        },
    )
    part = data["candidates"][0]["content"]["parts"][0]["inlineData"]
    return part.get("mimeType", ""), base64.b64decode(part["data"])


def write_wav(path: pathlib.Path, mime_type: str, audio: bytes) -> None:
    """Writes speech-model output as a WAV file.

    Some models return a complete WAV file and others return raw 16-bit PCM
    with the sample rate in the MIME type.
    """
    if audio[:4] == b"RIFF":
        path.write_bytes(audio)
        return
    match = re.search(r"rate=(\d+)", mime_type)
    with wave.open(str(path), "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(int(match.group(1)) if match else 24000)
        out.writeframes(audio)


def transcribe(model: str, path: pathlib.Path) -> str:
    """Returns a word-for-word transcript of an audio file."""
    data = _post(
        model,
        {
            "contents": [{
                "parts": [
                    {
                        "inlineData": {
                            "mimeType": "audio/wav",
                            "data": base64.b64encode(path.read_bytes()).decode(),
                        }
                    },
                    {
                        "text": (
                            "Transcribe this audio word for word. Output only the"
                            " transcript."
                        )
                    },
                ]
            }],
            "generationConfig": {"temperature": 0},
        },
    )
    parts = data["candidates"][0]["content"]["parts"]
    return " ".join(part.get("text", "") for part in parts).strip()


# ---------------------------------------------------------------------------
# Stage 1: voice
# ---------------------------------------------------------------------------


def run_voice(narration: Narration, out: pathlib.Path, max_attempts: int = 5) -> None:
    """Generates and checks one WAV clip per narration line."""
    clips_dir = out / "clips"
    clips_dir.mkdir(parents=True, exist_ok=True)
    voice = narration.voice
    total = 0.0
    for clip in narration.clips:
        wav = clips_dir / f"{clip.id}.wav"
        meta = clips_dir / f"{clip.id}.json"
        key = clip_cache_key(voice, clip)
        cached = (
            wav.exists()
            and meta.exists()
            and json.loads(meta.read_text()).get("key") == key
        )
        if not cached:
            for attempt in range(1, max_attempts + 1):
                mime_type, audio = _with_retries(
                    lambda: synthesize(voice, clip.text), f"speech for {clip.id}"
                )
                write_wav(wav, mime_type, audio)
                heard = _with_retries(
                    lambda: transcribe(voice.check_model, wav),
                    f"transcript for {clip.id}",
                )
                ok, ratio = transcript_matches(clip.text, heard)
                if ok:
                    meta.write_text(json.dumps({"key": key, "heard": heard}, indent=1))
                    break
                print(
                    f"  {clip.id}: attempt {attempt} rejected (match {ratio:.2f}),"
                    f" heard: {heard[:100]}",
                    flush=True,
                )
            else:
                wav.unlink(missing_ok=True)
                raise DemoVideoError(
                    f"clip {clip.id!r} never matched its line in {max_attempts}"
                    " attempts"
                )
        seconds = media_duration(wav)
        total += seconds
        state = "cached" if cached else "new"
        print(f"{clip.id:24} {seconds:6.2f}s  {state}", flush=True)
    print(f"narration: {total:.1f}s of speech in {len(narration.clips)} clips")


def clip_durations(narration: Narration, out: pathlib.Path) -> dict[str, float]:
    """Returns the length of every clip, checking that each one is current."""
    durations: dict[str, float] = {}
    for clip in narration.clips:
        wav = out / "clips" / f"{clip.id}.wav"
        meta = out / "clips" / f"{clip.id}.json"
        key = clip_cache_key(narration.voice, clip)
        if not (
            wav.exists()
            and meta.exists()
            and json.loads(meta.read_text()).get("key") == key
        ):
            raise DemoVideoError(
                f"clip {clip.id!r} is missing or out of date; run the voice stage"
            )
        durations[clip.id] = media_duration(wav)
    return durations


# ---------------------------------------------------------------------------
# Stage 2: record
# ---------------------------------------------------------------------------


class Device:
    """Drives one Android device over adb."""

    def adb(self, *args: str, check: bool = True) -> str:
        return _run(["adb", *args], check=check).stdout

    def setting(self, namespace: str, name: str) -> str:
        return self.adb("shell", "settings", "get", namespace, name).strip()

    def labels(self) -> list[tuple[str, str, tuple[int, int]]]:
        """Returns the class, label, and center point of each on-screen element."""
        self.adb("shell", "uiautomator", "dump", REMOTE_UI_DUMP)
        root = xml.etree.ElementTree.fromstring(
            self.adb("shell", "cat", REMOTE_UI_DUMP)
        )
        found = []
        for node in root.iter("node"):
            match = _BOUNDS.match(node.attrib.get("bounds", ""))
            label = node.attrib.get("content-desc") or node.attrib.get("text") or ""
            if match and label:
                x1, y1, x2, y2 = (int(v) for v in match.groups())
                center = ((x1 + x2) // 2, (y1 + y2) // 2)
                found.append((node.attrib.get("class", ""), label, center))
        return found

    def find(self, action: Action) -> tuple[int, int] | None:
        """Returns where a tap action should land, or None if it is not on screen."""
        if action.point is not None:
            return action.point
        if action.label is None:
            return None
        for cls, label, center in self.labels():
            if action.label in label and (action.cls is None or action.cls in cls):
                return center
        return None

    def perform(self, action: Action, point: tuple[int, int] | None = None) -> None:
        if action.kind == "tap":
            target = point or self.find(action)
            if target is None:
                raise DemoVideoError(f"nothing on screen is labeled {action.label!r}")
            self.adb("shell", "input", "tap", str(target[0]), str(target[1]))
        elif action.kind == "swipe":
            assert action.swipe is not None
            self.adb(
                "shell",
                "input",
                "swipe",
                *(str(v) for v in action.swipe),
                str(action.duration_ms),
            )
        elif action.kind == "wait":
            time.sleep(action.seconds)
        else:
            self.adb("shell", "input", "keyevent", str(action.keycode))


def _first_tap(actions: Sequence[Action]) -> Action | None:
    """Returns the leading tap of an action list, if it can be located early."""
    if actions and actions[0].kind == "tap" and actions[0].label is not None:
        return actions[0]
    return None


def run_record(
    narration: Narration, storyboard: Storyboard, out: pathlib.Path, device: Device
) -> None:
    """Records the storyboard on the device, paced to the narration clips.

    Writes `raw.mp4` and `timeline.json`. The timeline holds the real time of
    every clip start, so the merge stays in sync when adb calls run slow.
    """
    durations = clip_durations(narration, out)
    timing = storyboard.timing
    planned = 8.0 + sum(
        step_hold(step, durations[step.say], timing) + 1.5 for step in storyboard.steps
    )
    if planned > RECORDING_LIMIT_SECONDS - 5:
        raise DemoVideoError(
            f"the storyboard needs about {planned:.0f}s, more than the"
            f" {RECORDING_LIMIT_SECONDS:.0f}s screen recording limit"
        )
    if storyboard.require_airplane_mode:
        if device.setting("global", "airplane_mode_on") != "1":
            raise DemoVideoError("the storyboard requires airplane mode to be on")

    for path in storyboard.reset_files:
        device.adb("shell", f"run-as {storyboard.package} rm -f {path}")
    device.adb("shell", "am", "force-stop", storyboard.package)
    device.adb(
        "shell", "am", "start", "-n", f"{storyboard.package}/{storyboard.activity}"
    )
    time.sleep(storyboard.launch_wait)
    marker_point = device.find(storyboard.marker)
    undo_point = device.find(storyboard.marker_undo)

    # Silence notification banners while recording, then restore.
    previous_dnd = device.setting("global", "zen_mode")
    device.adb("shell", "cmd", "notification", "set_dnd", "priority")
    device.adb("shell", "settings", "put", "system", "show_touches", "1")
    device.adb("shell", "rm", "-f", REMOTE_RECORDING)
    recorder = subprocess.Popen([
        "adb",
        "shell",
        "screenrecord",
        "--bit-rate",
        "8000000",
        "--time-limit",
        str(int(RECORDING_LIMIT_SECONDS)),
        REMOTE_RECORDING,
    ])
    started = time.monotonic()

    def now() -> float:
        return time.monotonic() - started

    def wait_until(deadline: float) -> None:
        if deadline > now():
            time.sleep(deadline - now())

    timeline: dict[str, Any] = {"ok": False, "clips": []}
    try:
        # One abrupt screen change at a known time lets the merge stage work
        # out when the recording started. It is trimmed from the final video.
        time.sleep(3.0)
        device.perform(storyboard.marker, marker_point)
        timeline["marker"] = round(now(), 3)
        time.sleep(1.5)
        device.perform(storyboard.marker_undo, undo_point)
        time.sleep(2.0)
        timeline["story_start"] = round(now(), 3)

        located: tuple[int, int] | None = None
        for index, step in enumerate(storyboard.steps):
            for position, action in enumerate(step.before):
                device.perform(action, located if position == 0 else None)
            located = None
            start = now() + timing.lead
            timeline["clips"].append({"id": step.say, "start": round(start, 3)})
            print(f"{start:7.2f}s  {step.say}", flush=True)
            end = start + step_hold(step, durations[step.say], timing)

            for action in step.during:
                point = device.find(action) if action.kind == "tap" else None
                wait_until(start + action.at)
                device.perform(action, point)
            if step.wait_for is not None:
                deadline = now() + step.wait_timeout
                while not any(
                    step.wait_for in label for _, label, _ in device.labels()
                ):
                    if now() > deadline:
                        raise DemoVideoError(
                            f"{step.wait_for!r} never appeared during {step.say!r}"
                        )
            # Locate the next step's first tap while this line is still
            # playing, so the tap lands the moment the line ends.
            following = storyboard.steps[index + 1 : index + 2]
            if following and not step.after:
                next_tap = _first_tap(following[0].before)
                if next_tap is not None:
                    located = device.find(next_tap)
            wait_until(end)
            for action in step.after:
                device.perform(action)

        time.sleep(timing.end_hold)
        timeline["story_end"] = round(now(), 3)
        if now() > RECORDING_LIMIT_SECONDS - 2:
            raise DemoVideoError("the recording hit the screen recording time limit")
        timeline["ok"] = True
    finally:
        device.adb("shell", "pkill", "-2", "screenrecord", check=False)
        try:
            recorder.wait(timeout=10)
        except subprocess.TimeoutExpired:
            recorder.terminate()
        time.sleep(2.0)
        device.adb(
            "shell", "settings", "put", "system", "show_touches", "0", check=False
        )
        if previous_dnd in ("0", "", "null"):
            device.adb("shell", "cmd", "notification", "set_dnd", "off", check=False)
        (out / "timeline.json").write_text(json.dumps(timeline, indent=1))

    device.adb("pull", REMOTE_RECORDING, str(out / "raw.mp4"))
    device.adb("shell", "rm", "-f", REMOTE_RECORDING, check=False)
    print(f"recorded {media_duration(out / 'raw.mp4'):.1f}s to {out / 'raw.mp4'}")


# ---------------------------------------------------------------------------
# Stage 3: merge
# ---------------------------------------------------------------------------


def find_scene_changes(video: pathlib.Path, threshold: float = 0.10) -> list[float]:
    """Returns the times of abrupt screen changes in a video."""
    log = _run([
        "ffmpeg",
        "-hide_banner",
        "-i",
        str(video),
        "-vf",
        f"select='gt(scene,{threshold})',showinfo",
        "-an",
        "-f",
        "null",
        "-",
    ]).stderr
    return [float(t) for t in re.findall(r"pts_time:([0-9.]+)", log)]


def run_merge(narration: Narration, out: pathlib.Path, video: pathlib.Path) -> None:
    """Trims the raw recording and mixes the narration clips over it."""
    timeline_path, raw = out / "timeline.json", out / "raw.mp4"
    if not timeline_path.exists() or not raw.exists():
        raise DemoVideoError("no recording found; run the record stage first")
    timeline = json.loads(timeline_path.read_text())
    if not timeline.get("ok"):
        raise DemoVideoError("the last recording did not finish; record again")
    durations = clip_durations(narration, out)
    offset = recording_offset(timeline["marker"], find_scene_changes(raw))
    cut, length, placements = place_clips(
        timeline["clips"],
        durations,
        offset,
        timeline["story_start"],
        timeline["story_end"],
    )

    command = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y"]
    command += ["-ss", f"{cut:.3f}", "-i", str(raw)]
    # The screen recorder only writes a frame when the screen changes, so the
    # raw video ends at the last change. Hold the final frame to the end.
    filters = ["[0:v]tpad=stop_mode=clone:stop_duration=60[video]"]
    for number, placement in enumerate(placements, start=1):
        command += ["-i", str(out / "clips" / f"{placement.id}.wav")]
        delay = int(round(placement.start * 1000))
        filters.append(
            f"[{number}:a]aresample=48000,aformat=channel_layouts=mono,"
            f"adelay={delay}:all=1[a{number}]"
        )
    mixed = "".join(f"[a{n}]" for n in range(1, len(placements) + 1))
    filters.append(
        f"{mixed}amix=inputs={len(placements)}:normalize=0:dropout_transition=0,"
        f"apad=whole_dur={length:.3f}[audio]"
    )
    command += ["-filter_complex", ";".join(filters), "-map", "[video]"]
    command += ["-map", "[audio]", "-c:v", "libx264", "-preset", "medium", "-crf", "18"]
    command += ["-pix_fmt", "yuv420p", "-fps_mode", "cfr", "-r", "30", "-c:a", "aac"]
    command += ["-b:a", "160k", "-t", f"{length:.3f}", "-movflags", "+faststart"]
    video.parent.mkdir(parents=True, exist_ok=True)
    _run([*command, str(video)])
    (out / "placements.json").write_text(
        json.dumps([dataclasses.asdict(p) for p in placements], indent=1)
    )
    print(f"recording started {offset:.2f}s into the script clock")
    print(f"wrote {video} ({media_duration(video):.1f}s)")


# ---------------------------------------------------------------------------
# Stage 4: verify
# ---------------------------------------------------------------------------


def run_verify(narration: Narration, out: pathlib.Path, video: pathlib.Path) -> None:
    """Writes one frame per line and checks the final audio against the script.

    The frames are for a person to look at: each one is taken 80% of the way
    through its line, so it should show what that line describes.
    """
    placements_path = out / "placements.json"
    if not placements_path.exists() or not video.exists():
        raise DemoVideoError("no merged video found; run the merge stage first")
    placements = [Placement(**p) for p in json.loads(placements_path.read_text())]
    frames: list[pathlib.Path] = []
    for index, placement in enumerate(placements):
        frame = out / f"cue_{index:02d}.png"
        at = placement.start + 0.8 * placement.duration
        _run([
            "ffmpeg",
            "-loglevel",
            "error",
            "-y",
            "-ss",
            f"{at:.3f}",
            "-i",
            str(video),
            "-frames:v",
            "1",
            "-vf",
            "scale=330:-1",
            str(frame),
        ])
        frames.append(frame)
    for sheet, first in enumerate(range(0, len(frames), 6), start=1):
        row = frames[first : first + 6]
        command = ["ffmpeg", "-loglevel", "error", "-y"]
        for frame in row:
            command += ["-i", str(frame)]
        if len(row) > 1:
            command += ["-filter_complex", f"hstack=inputs={len(row)}"]
        _run([*command, str(out / f"cues_{sheet}.png")])
        names = ", ".join(p.id for p in placements[first : first + 6])
        print(f"cues_{sheet}.png: {names}")
    for frame in frames:
        frame.unlink()

    audio = out / "final_audio.wav"
    _run(
        ["ffmpeg", "-loglevel", "error", "-y", "-i", str(video), "-vn", "-ac", "1"]
        + ["-ar", "16000", str(audio)]
    )
    heard = _with_retries(
        lambda: transcribe(narration.voice.check_model, audio), "final transcript"
    )
    audio.unlink()
    script = " ".join(clip.text for clip in narration.clips)
    ok, ratio = transcript_matches(script, heard, min_ratio=0.9, max_extra_words=12)
    print(f"final audio matches the narration: {ok} (match {ratio:.2f})")
    if not ok:
        raise DemoVideoError("the final audio does not match the narration")


# ---------------------------------------------------------------------------
# Command line
# ---------------------------------------------------------------------------


def main(argv: Sequence[str] | None = None) -> int:
    here = pathlib.Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(
        description="Regenerates the narrated JotBoard demo video."
    )
    parser.add_argument(
        "stages",
        nargs="*",
        metavar="stage",
        help=f"stages to run: {', '.join(STAGES)} (default: all, in that order)",
    )
    parser.add_argument(
        "--narration", type=pathlib.Path, default=here / "narration.json"
    )
    parser.add_argument(
        "--storyboard", type=pathlib.Path, default=here / "storyboard.json"
    )
    parser.add_argument(
        "--out",
        type=pathlib.Path,
        default=pathlib.Path("build/demo_video"),
        help="working folder for clips, the raw recording, and check images",
    )
    parser.add_argument(
        "--video",
        type=pathlib.Path,
        help="final video path (default: <out>/jotboard_demo.mp4)",
    )
    args = parser.parse_args(argv)
    unknown = [s for s in args.stages if s not in STAGES]
    if unknown:
        parser.error(f"unknown stages {unknown}; choose from {', '.join(STAGES)}")
    stages = [s for s in STAGES if not args.stages or s in args.stages]
    video = args.video or args.out / "jotboard_demo.mp4"
    try:
        narration, storyboard = load_inputs(args.narration, args.storyboard)
        args.out.mkdir(parents=True, exist_ok=True)
        if "voice" in stages:
            run_voice(narration, args.out)
        if "record" in stages:
            run_record(narration, storyboard, args.out, Device())
        if "merge" in stages:
            run_merge(narration, args.out, video)
        if "verify" in stages:
            run_verify(narration, args.out, video)
    except DemoVideoError as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
