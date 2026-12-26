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
# dependencies = [
#   "playwright>=1.50,<2",
# ]
# ///

"""Records a scripted Card Dealer walkthrough as MP4 and animated GIF.

Drives a running Card Dealer server in headless Chromium with Playwright,
renders a lightweight cursor overlay for visual clarity, and encodes the
capture with `ffmpeg` (H.264 MP4 and two-pass Lanczos palette GIF).

Example usage from `samples/card-dealer/`:

    uv run scripts/record_demo.py
    uv run scripts/record_demo.py --url http://127.0.0.1:8010 --gif assets/demo.gif
"""

from __future__ import annotations

import argparse
import math
import shutil
import subprocess
import sys
import tempfile
import time
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal
from urllib.parse import urlparse

DemoMode = Literal["auto", "live", "prose"]

DEFAULT_URL = "http://127.0.0.1:8010/"
DEFAULT_GIF_PATH = Path("assets/demo.gif")
DEFAULT_VIEWPORT = "1180x900"
DEFAULT_GIF_WIDTH = 900
DEFAULT_GIF_FPS = 12
DEFAULT_MP4_FPS = 20
DEFAULT_TIMEOUT_SECONDS = 45.0

MIN_VIEWPORT_WIDTH = 320
MAX_VIEWPORT_WIDTH = 3840
MIN_VIEWPORT_HEIGHT = 240
MAX_VIEWPORT_HEIGHT = 2160

# Visual cursor and shadow-DOM interaction helpers injected into the demo page.
# Uses inline `style.cssText` attributes only so Card Dealer's CSP
# (`style-src 'self'; style-src-attr 'unsafe-inline'`) stays intact.
_HELPER_JS = r"""
() => {
  if (window.__cardDealerDemo) return 'already-installed';

  const cursor = document.createElement('div');
  cursor.id = '__card_dealer_demo_cursor';
  cursor.style.cssText = [
    'position:fixed',
    'left:0',
    'top:0',
    'width:22px',
    'height:22px',
    'pointer-events:none',
    'z-index:2147483647',
    'transform:translate(-100px,-100px)',
    'filter:drop-shadow(0 2px 4px rgba(0,0,0,0.35))',
    'will-change:transform',
  ].join(';');

  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('width', '22');
  svg.setAttribute('height', '22');
  svg.setAttribute('viewBox', '0 0 24 24');
  const arrow = document.createElementNS(svgNS, 'path');
  arrow.setAttribute(
    'd',
    'M4 2 L4 20 L9.2 15.2 L12.6 22 L15.2 20.8 L11.8 14 L18.5 14 Z'
  );
  arrow.setAttribute('fill', '#131a2a');
  arrow.setAttribute('stroke', '#ffffff');
  arrow.setAttribute('stroke-width', '1.8');
  arrow.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(arrow);
  cursor.appendChild(svg);
  document.body.appendChild(cursor);

  let curX = Math.round(window.innerWidth * 0.82);
  let curY = Math.round(window.innerHeight * 0.52);
  const setPos = (x, y) => {
    curX = x;
    curY = y;
    cursor.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  };
  setPos(curX, curY);

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const queryShadow = (pathSteps) => {
    let root = document;
    let el = null;
    for (const selector of pathSteps) {
      el = root.querySelector(selector);
      if (!el) return null;
      root = el.shadowRoot || el;
    }
    return el;
  };

  const smoothScroll = async (targetY, durationMs = 450) => {
    const startY = window.scrollY;
    const maxScroll = Math.max(
      0,
      document.documentElement.scrollHeight - window.innerHeight
    );
    const destY = Math.max(0, Math.min(targetY, maxScroll));
    const delta = destY - startY;
    if (Math.abs(delta) < 2) return;
    const start = performance.now();
    await new Promise((resolve) => {
      const tick = (now) => {
        const t = Math.min(1, (now - start) / durationMs);
        const eased = t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t;
        window.scrollTo(0, startY + delta * eased);
        if (t < 1) requestAnimationFrame(tick);
        else resolve();
      };
      requestAnimationFrame(tick);
    });
  };

  const ripple = (x, y) => {
    const dot = document.createElement('div');
    dot.style.cssText = [
      'position:fixed',
      `left:${Math.round(x - 14)}px`,
      `top:${Math.round(y - 14)}px`,
      'width:28px',
      'height:28px',
      'border-radius:50%',
      'border:2.5px solid #1f4fd8',
      'background:rgba(31,79,216,0.18)',
      'pointer-events:none',
      'z-index:2147483646',
      'transform:scale(0.35)',
      'opacity:0.95',
      'transition:transform 320ms ease-out, opacity 320ms ease-out',
    ].join(';');
    document.body.appendChild(dot);
    requestAnimationFrame(() => {
      dot.style.transform = 'scale(1.6)';
      dot.style.opacity = '0';
    });
    setTimeout(() => dot.remove(), 360);
  };

  const animateCursorTo = async (tx, ty, durationMs = 420) => {
    const sx = curX;
    const sy = curY;
    const start = performance.now();
    await new Promise((resolve) => {
      const tick = (now) => {
        const t = Math.min(1, (now - start) / durationMs);
        const eased = 1 - Math.pow(1 - t, 3);
        setPos(sx + (tx - sx) * eased, sy + (ty - sy) * eased);
        if (t < 1) requestAnimationFrame(tick);
        else resolve();
      };
      requestAnimationFrame(tick);
    });
  };

  const clickShadow = async (pathSteps, moveMs = 420) => {
    const el = queryShadow(pathSteps);
    if (!el) throw new Error('Element not found: ' + JSON.stringify(pathSteps));
    const rect = el.getBoundingClientRect();
    if (rect.top < 40 || rect.bottom > window.innerHeight - 40) {
      const targetScroll = window.scrollY + rect.top - window.innerHeight * 0.35;
      await smoothScroll(targetScroll, 400);
    }
    const r = el.getBoundingClientRect();
    const tx = r.left + r.width * 0.5;
    const ty = r.top + r.height * 0.5;
    await animateCursorTo(tx, ty, moveMs);
    ripple(tx, ty);
    await sleep(90);
    el.click();
    await sleep(120);
    return 'clicked';
  };

  window.__cardDealerDemo = {
    queryShadow,
    smoothScroll,
    clickShadow,
    sleep,
    parkCursor: (x = Math.round(window.innerWidth * 0.93), y = 140, ms = 300) =>
      animateCursorTo(x, y, ms),
  };
  return 'installed';
}
"""


@dataclass(frozen=True)
class Viewport:
    """Browser viewport dimensions in CSS pixels."""

    width: int
    height: int


@dataclass(frozen=True)
class RecordingConfig:
    """Validated configuration for a demo recording run."""

    url: str
    gif_path: Path | None
    mp4_path: Path | None
    webm_path: Path | None
    screenshots_dir: Path | None
    viewport: Viewport
    gif_width: int
    gif_fps: int
    mp4_fps: int
    mode: DemoMode
    channel: str | None
    timeout_seconds: float
    headed: bool


def parse_viewport(raw: str) -> Viewport:
    """Parses a `WIDTHxHEIGHT` string into a validated `Viewport`.

    Raises `ValueError` when the format is invalid or dimensions fall outside
    supported bounds (`320x240` to `3840x2160`).
    """
    parts = raw.lower().split("x")
    if len(parts) != 2:
        raise ValueError(f"Viewport must use WIDTHxHEIGHT format, got {raw!r}.")
    try:
        width = int(parts[0].strip())
        height = int(parts[1].strip())
    except ValueError as exc:
        raise ValueError(f"Viewport dimensions must be integers, got {raw!r}.") from exc
    if not (MIN_VIEWPORT_WIDTH <= width <= MAX_VIEWPORT_WIDTH):
        raise ValueError(
            f"Viewport width must be between {MIN_VIEWPORT_WIDTH} and"
            f" {MAX_VIEWPORT_WIDTH}, got {width}."
        )
    if not (MIN_VIEWPORT_HEIGHT <= height <= MAX_VIEWPORT_HEIGHT):
        raise ValueError(
            f"Viewport height must be between {MIN_VIEWPORT_HEIGHT} and"
            f" {MAX_VIEWPORT_HEIGHT}, got {height}."
        )
    if width % 2 != 0 or height % 2 != 0:
        raise ValueError(
            "Viewport width and height must be even integers for yuv420p"
            f" H.264 encoding, got {width}x{height}."
        )
    return Viewport(width=width, height=height)


def validate_url(raw: str) -> str:
    """Validates that `raw` is an `http` or `https` URL with a host."""
    cleaned = raw.strip()
    parsed = urlparse(cleaned)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise ValueError(f"URL must use http:// or https:// with a host, got {raw!r}.")
    try:
        _ = parsed.port
    except ValueError as exc:
        raise ValueError(f"URL contains an invalid port: {raw!r}.") from exc
    return cleaned


def _validate_positive_int(value: int, name: str) -> int:
    if value <= 0:
        raise ValueError(f"{name} must be a positive integer, got {value}.")
    return value


def _validate_positive_float(value: float, name: str) -> float:
    if not math.isfinite(value) or value <= 0:
        raise ValueError(f"{name} must be a finite positive number, got {value}.")
    return value


def build_mp4_command(
    webm_path: Path,
    mp4_path: Path,
    *,
    fps: int,
    trim_start_seconds: float = 0.0,
    ffmpeg_bin: str = "ffmpeg",
) -> list[str]:
    """Builds the `ffmpeg` command to transcode a WebM recording to H.264 MP4."""
    _validate_positive_int(fps, "fps")
    cmd = [ffmpeg_bin, "-y"]
    if trim_start_seconds > 0.0:
        cmd.extend(["-ss", f"{trim_start_seconds:.2f}"])
    cmd.extend([
        "-i",
        str(webm_path),
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        "-crf",
        "22",
        "-r",
        str(fps),
        str(mp4_path),
    ])
    return cmd


def build_palette_command(
    input_path: Path,
    palette_path: Path,
    *,
    width: int,
    fps: int,
    ffmpeg_bin: str = "ffmpeg",
) -> list[str]:
    """Builds pass 1 of the Lanczos GIF palette generator command."""
    _validate_positive_int(width, "width")
    _validate_positive_int(fps, "fps")
    return [
        ffmpeg_bin,
        "-y",
        "-i",
        str(input_path),
        "-vf",
        f"fps={fps},scale={width}:-1:flags=lanczos,palettegen",
        str(palette_path),
    ]


def build_gif_command(
    input_path: Path,
    palette_path: Path,
    gif_path: Path,
    *,
    width: int,
    fps: int,
    ffmpeg_bin: str = "ffmpeg",
) -> list[str]:
    """Builds pass 2 of the Lanczos palette-applied animated GIF command."""
    _validate_positive_int(width, "width")
    _validate_positive_int(fps, "fps")
    return [
        ffmpeg_bin,
        "-y",
        "-i",
        str(input_path),
        "-i",
        str(palette_path),
        "-filter_complex",
        f"fps={fps},scale={width}:-1:flags=lanczos[x];[x][1:v]paletteuse",
        str(gif_path),
    ]


def _run_ffmpeg(cmd: list[str], step: str) -> None:
    """Runs an `ffmpeg` subprocess and surfaces stderr details on failure."""
    try:
        subprocess.run(cmd, check=True, capture_output=True, text=True)
    except subprocess.CalledProcessError as exc:
        details = (exc.stderr or exc.stdout or "").strip()
        tail = details.splitlines()[-6:] if details else []
        suffix = f": {' | '.join(tail)}" if tail else ""
        raise RuntimeError(
            f"ffmpeg {step} failed with exit code {exc.returncode}{suffix}"
        ) from exc


def resolve_ffmpeg_bin(ffmpeg_bin: str | None = None) -> str:
    """Returns an executable `ffmpeg` path or raises `RuntimeError`."""
    resolved = ffmpeg_bin or shutil.which("ffmpeg")
    if not resolved:
        raise RuntimeError(
            "ffmpeg is required on PATH to encode MP4 or GIF outputs. "
            "Install ffmpeg or pass --no-gif with --webm."
        )
    return resolved


def convert_webm_to_outputs(
    webm_path: Path,
    *,
    gif_path: Path | None,
    mp4_path: Path | None,
    gif_width: int,
    gif_fps: int,
    mp4_fps: int,
    trim_start_seconds: float = 0.0,
    ffmpeg_bin: str | None = None,
) -> None:
    """Encodes a recorded WebM file to MP4 and/or a two-pass Lanczos GIF."""
    if gif_path is None and mp4_path is None:
        return
    resolved_ffmpeg = resolve_ffmpeg_bin(ffmpeg_bin)

    with tempfile.TemporaryDirectory(prefix="card_dealer_encode_") as tmp_dir:
        tmp_root = Path(tmp_dir)
        encoded_mp4 = mp4_path if mp4_path is not None else tmp_root / "capture.mp4"
        encoded_mp4.parent.mkdir(parents=True, exist_ok=True)
        _run_ffmpeg(
            build_mp4_command(
                webm_path,
                encoded_mp4,
                fps=mp4_fps,
                trim_start_seconds=trim_start_seconds,
                ffmpeg_bin=resolved_ffmpeg,
            ),
            "MP4 encode",
        )

        if gif_path is not None:
            gif_path.parent.mkdir(parents=True, exist_ok=True)
            palette_path = tmp_root / "palette.png"
            _run_ffmpeg(
                build_palette_command(
                    encoded_mp4,
                    palette_path,
                    width=gif_width,
                    fps=gif_fps,
                    ffmpeg_bin=resolved_ffmpeg,
                ),
                "GIF palette pass",
            )
            _run_ffmpeg(
                build_gif_command(
                    encoded_mp4,
                    palette_path,
                    gif_path,
                    width=gif_width,
                    fps=gif_fps,
                    ffmpeg_bin=resolved_ffmpeg,
                ),
                "GIF encode pass",
            )


def _capture_shot(page: Any, shots_dir: Path | None, name: str) -> None:
    if shots_dir is None:
        return
    shots_dir.mkdir(parents=True, exist_ok=True)
    page.screenshot(path=str(shots_dir / name))


def _click_shadow(page: Any, path_steps: Sequence[str], move_ms: int = 420) -> None:
    page.evaluate(
        "async ([steps, ms]) => window.__cardDealerDemo.clickShadow(steps, ms)",
        [list(path_steps), move_ms],
    )


def _wait_for_app_ready(page: Any, timeout_ms: int) -> bool:
    """Waits for `/api/config` and fonts to finish loading; returns Live Chat support."""
    page.wait_for_function(
        """
        () => {
          const shell = document.querySelector('card-dealer-shell');
          const root = shell?.shadowRoot;
          if (!root) return false;
          const err = root.querySelector('[data-testid="config-error"]');
          if (err) throw new Error('Config failed: ' + err.textContent);
          return Boolean(root.querySelector('[data-testid="model-pill"]'));
        }
        """,
        timeout=timeout_ms,
    )
    page.evaluate("() => document.fonts.ready")
    chat_btn_disabled = page.evaluate("""
        () => {
          const shell = document.querySelector('card-dealer-shell');
          const btn = shell?.shadowRoot?.querySelector('[data-testid="mode-chat-btn"]');
          return !btn || btn.hasAttribute('disabled');
        }
        """)
    return not bool(chat_btn_disabled)


def _wait_for_chat_turn(page: Any, expected_turns: int, timeout_ms: int) -> None:
    """Waits until `expected_turns` model turns finish rendering, failing on errors."""
    page.wait_for_function(
        """
        (expected) => {
          const shell = document.querySelector('card-dealer-shell');
          const root = shell?.shadowRoot;
          if (!root) return false;
          const err = root.querySelector('[data-testid="chat-error"]');
          if (err) throw new Error('Chat request failed: ' + err.textContent);
          const turns = root.querySelectorAll('[data-testid="chat-model-turn"]');
          const sendBtn = root.querySelector('[data-testid="chat-send-btn"]');
          return (
            turns.length >= expected &&
            Boolean(sendBtn) &&
            !sendBtn.textContent.includes('Sending')
          );
        }
        """,
        arg=expected_turns,
        timeout=timeout_ms,
    )


def _wait_for_prose_result(
    page: Any,
    *,
    expect_text: str | None,
    expect_abstained: bool = False,
    timeout_ms: int,
) -> None:
    """Waits for a Direct Prose card or abstention message to finish rendering."""
    page.wait_for_function(
        """
        ([expectedText, expectAbstained]) => {
          const shell = document.querySelector('card-dealer-shell');
          const root = shell?.shadowRoot;
          if (!root) return false;
          const err = root.querySelector('[data-testid="prose-error"]');
          if (err) throw new Error('Prose request failed: ' + err.textContent);
          if (expectAbstained) {
            return Boolean(root.querySelector('[data-testid="prose-abstained"]'));
          }
          const surface = root.querySelector('[data-testid="prose-output"] a2ui-surface');
          if (!surface) return false;
          if (!expectedText) return true;
          const trace = root.querySelector('decision-trace-panel');
          const txt = trace?.shadowRoot?.textContent || '';
          return txt.includes(expectedText);
        }
        """,
        arg=[expect_text, expect_abstained],
        timeout=timeout_ms,
    )


def _run_live_chat_beats(page: Any, config: RecordingConfig, timeout_ms: int) -> None:
    """Records Live Chat: prompt drawer, Order card upgrade, and Markdown abstain."""
    # Beat 1: Peek at unmodified plain-text system prompt.
    _click_shadow(page, ["card-dealer-shell", "system-prompt-drawer", "summary"])
    time.sleep(1.3)
    _click_shadow(page, ["card-dealer-shell", "system-prompt-drawer", "summary"], 340)
    time.sleep(0.3)

    # Beat 2: Order status -> A2UI card upgrade + grounded field diagnostics.
    _click_shadow(page, ["card-dealer-shell", '[data-chat-sample="order"]'], 440)
    _wait_for_chat_turn(page, expected_turns=1, timeout_ms=timeout_ms)
    page.evaluate("() => window.__cardDealerDemo.parkCursor()")
    _capture_shot(page, config.screenshots_dir, "01_chat_order_card.png")
    time.sleep(1.4)

    has_fields = page.evaluate("""
        () => Boolean(window.__cardDealerDemo.queryShadow([
          'card-dealer-shell',
          'decision-trace-panel',
          '[data-testid="extracted-fields-drawer"] summary'
        ]))
        """)
    if has_fields:
        fields_path = [
            "card-dealer-shell",
            "decision-trace-panel",
            '[data-testid="extracted-fields-drawer"] summary',
        ]
        _click_shadow(page, fields_path, 440)
        time.sleep(1.6)
        _click_shadow(page, fields_path, 320)
        time.sleep(0.3)

    # Beat 3: Linux advice -> gate abstains, then scroll to Markdown fallback reply.
    _click_shadow(page, ["card-dealer-shell", '[data-chat-sample="linux_advice"]'], 440)
    _wait_for_chat_turn(page, expected_turns=2, timeout_ms=timeout_ms)
    page.evaluate("() => window.__cardDealerDemo.parkCursor()")
    _capture_shot(page, config.screenshots_dir, "02a_chat_abstain_trace.png")
    time.sleep(1.7)

    page.evaluate("""
        async () => {
          const shell = document.querySelector('card-dealer-shell');
          const turns = shell?.shadowRoot?.querySelectorAll(
            '[data-testid="chat-model-turn"]'
          );
          const lastTurn = turns && turns[turns.length - 1];
          if (lastTurn) {
            const rect = lastTurn.getBoundingClientRect();
            const targetY = Math.max(0, window.scrollY + rect.top - 120);
            await window.__cardDealerDemo.smoothScroll(targetY, 550);
          }
        }
        """)
    _capture_shot(page, config.screenshots_dir, "02b_chat_markdown_reply.png")
    time.sleep(2.1)


def _run_direct_prose_beats(
    page: Any,
    config: RecordingConfig,
    timeout_ms: int,
    *,
    switch_tab: bool,
    include_abstain: bool,
) -> None:
    """Records Direct Prose mode card upgrades (and abstention in prose-only mode)."""
    if switch_tab:
        page.evaluate("() => window.__cardDealerDemo.smoothScroll(0, 420)")
        _click_shadow(
            page, ["card-dealer-shell", '[data-testid="mode-prose-btn"]'], 440
        )
    _wait_for_prose_result(page, expect_text=None, timeout_ms=timeout_ms)
    time.sleep(1.1)

    if include_abstain:
        _capture_shot(page, config.screenshots_dir, "01_prose_order_card.png")
        _click_shadow(page, ["card-dealer-shell", '[data-sample-id="linux_advice"]'])
        _wait_for_prose_result(
            page, expect_text=None, expect_abstained=True, timeout_ms=timeout_ms
        )
        page.evaluate("() => window.__cardDealerDemo.parkCursor()")
        _capture_shot(page, config.screenshots_dir, "02_prose_abstained.png")
        time.sleep(1.6)

    _click_shadow(page, ["card-dealer-shell", '[data-sample-id="resort"]'], 420)
    _wait_for_prose_result(page, expect_text="resort_status", timeout_ms=timeout_ms)
    time.sleep(0.25)
    page.evaluate("() => window.__cardDealerDemo.parkCursor()")
    _capture_shot(page, config.screenshots_dir, "03_direct_prose_resort.png")
    time.sleep(2.1)


def _drive_walkthrough(
    page: Any, config: RecordingConfig, timeout_ms: int, context_start: float
) -> float:
    """Navigates to the app, runs the configured walkthrough beats, and returns trim offset."""
    page.goto(config.url, wait_until="networkidle", timeout=timeout_ms)
    live_chat_available = _wait_for_app_ready(page, timeout_ms)
    page.evaluate(_HELPER_JS)
    trim_start = max(0.0, time.monotonic() - context_start)
    _capture_shot(page, config.screenshots_dir, "00_initial.png")
    time.sleep(0.8)

    if config.mode == "live" and not live_chat_available:
        raise RuntimeError(
            "Live Chat mode requested (--mode live), but the server reported "
            "has_llm_key=false. Set GEMINI_API_KEY or pass --mode prose."
        )

    use_live = config.mode == "live" or (config.mode == "auto" and live_chat_available)
    if use_live:
        _run_live_chat_beats(page, config, timeout_ms)
    _run_direct_prose_beats(
        page,
        config,
        timeout_ms,
        switch_tab=live_chat_available,
        include_abstain=not use_live,
    )
    return trim_start


def record_walkthrough(config: RecordingConfig) -> tuple[Path, float]:
    """Runs the Playwright walkthrough and returns `(webm_path, trim_start_seconds)`.

    The caller owns the returned temporary WebM directory unless `config.webm_path`
    is set; use `run_recording` to handle encoding and cleanup automatically.
    """
    try:
        from playwright.sync_api import sync_playwright
    except ImportError as exc:
        raise RuntimeError(
            "Playwright is required to record the demo. Run with "
            "`uv run scripts/record_demo.py` or install `playwright`."
        ) from exc

    timeout_ms = int(config.timeout_seconds * 1000)
    video_dir = Path(tempfile.mkdtemp(prefix="card_dealer_pw_"))
    launch_kwargs: dict[str, Any] = {"headless": not config.headed}
    if config.channel:
        launch_kwargs["channel"] = config.channel

    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(**launch_kwargs)
            context_start = time.monotonic()
            context = browser.new_context(
                viewport={
                    "width": config.viewport.width,
                    "height": config.viewport.height,
                },
                record_video_dir=str(video_dir),
                record_video_size={
                    "width": config.viewport.width,
                    "height": config.viewport.height,
                },
            )
            page = context.new_page()
            context_closed = False
            try:
                trim_start = _drive_walkthrough(page, config, timeout_ms, context_start)
                video = page.video
                if video is None:
                    raise RuntimeError("Playwright did not produce a video recording.")
                page.close()
                context.close()
                context_closed = True
                recorded_webm = Path(video.path())
            finally:
                if not page.is_closed():
                    page.close()
                if not context_closed:
                    context.close()
                browser.close()
    except BaseException as exc:
        shutil.rmtree(video_dir, ignore_errors=True)
        if not isinstance(exc, Exception) or isinstance(exc, RuntimeError):
            raise
        if "Executable doesn't exist" in str(exc):
            raise RuntimeError(
                f"{exc}\nInstall Playwright browser binaries first:\n"
                "  uv run --with playwright playwright install chromium ffmpeg"
            ) from exc
        raise RuntimeError(f"Browser walkthrough failed: {exc}") from exc

    return recorded_webm, trim_start


def run_recording(config: RecordingConfig) -> None:
    """Records the demo walkthrough, encodes requested outputs, and cleans up temps."""
    ffmpeg_bin: str | None = None
    if config.gif_path is not None or config.mp4_path is not None:
        ffmpeg_bin = resolve_ffmpeg_bin()
    recorded_webm, trim_start = record_walkthrough(config)
    video_dir = recorded_webm.parent
    try:
        if config.webm_path is not None:
            config.webm_path.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(recorded_webm, config.webm_path)
        convert_webm_to_outputs(
            recorded_webm,
            gif_path=config.gif_path,
            mp4_path=config.mp4_path,
            gif_width=config.gif_width,
            gif_fps=config.gif_fps,
            mp4_fps=config.mp4_fps,
            trim_start_seconds=trim_start,
            ffmpeg_bin=ffmpeg_bin,
        )
    finally:
        shutil.rmtree(video_dir, ignore_errors=True)


def build_parser() -> argparse.ArgumentParser:
    """Builds the CLI argument parser for demo recording."""
    parser = argparse.ArgumentParser(
        description=(
            "Record a scripted walkthrough of a running Card Dealer server as "
            "an animated GIF and/or H.264 MP4."
        )
    )
    parser.add_argument(
        "--url",
        default=DEFAULT_URL,
        help=f"URL of the running Card Dealer server (default: {DEFAULT_URL}).",
    )
    parser.add_argument(
        "--gif",
        type=Path,
        default=DEFAULT_GIF_PATH,
        help=f"Output path for the animated GIF (default: {DEFAULT_GIF_PATH}).",
    )
    parser.add_argument(
        "--no-gif",
        action="store_true",
        help="Skip animated GIF generation.",
    )
    parser.add_argument(
        "--mp4",
        type=Path,
        default=None,
        help="Optional output path to keep the H.264 MP4 encode.",
    )
    parser.add_argument(
        "--webm",
        type=Path,
        default=None,
        help="Optional output path to keep the raw Playwright WebM capture.",
    )
    parser.add_argument(
        "--screenshots-dir",
        type=Path,
        default=None,
        help="Optional directory to save PNG checkpoint screenshots.",
    )
    parser.add_argument(
        "--viewport",
        default=DEFAULT_VIEWPORT,
        help=f"Browser viewport size as WIDTHxHEIGHT (default: {DEFAULT_VIEWPORT}).",
    )
    parser.add_argument(
        "--gif-width",
        type=int,
        default=DEFAULT_GIF_WIDTH,
        help=f"Output GIF width in pixels (default: {DEFAULT_GIF_WIDTH}).",
    )
    parser.add_argument(
        "--gif-fps",
        type=int,
        default=DEFAULT_GIF_FPS,
        help=f"Output GIF frame rate (default: {DEFAULT_GIF_FPS}).",
    )
    parser.add_argument(
        "--mp4-fps",
        type=int,
        default=DEFAULT_MP4_FPS,
        help=f"Output MP4 frame rate (default: {DEFAULT_MP4_FPS}).",
    )
    parser.add_argument(
        "--mode",
        choices=("auto", "live", "prose"),
        default="auto",
        help=(
            "Walkthrough mode: 'auto' uses Live Chat when enabled on the server, "
            "'live' requires Live Chat, and 'prose' records Direct Prose only."
        ),
    )
    parser.add_argument(
        "--channel",
        default=None,
        help=(
            "Optional Playwright browser channel (for example 'chrome') to use "
            "an existing browser instead of Playwright's bundled Chromium."
        ),
    )
    parser.add_argument(
        "--timeout",
        type=float,
        default=DEFAULT_TIMEOUT_SECONDS,
        help=(
            "Per-step timeout in seconds while waiting for replies "
            f"(default: {DEFAULT_TIMEOUT_SECONDS})."
        ),
    )
    parser.add_argument(
        "--headed",
        action="store_true",
        help="Launch a visible browser window instead of headless Chromium.",
    )
    return parser


def parse_config(argv: Sequence[str] | None = None) -> RecordingConfig:
    """Parses and validates CLI arguments into a `RecordingConfig`."""
    args = build_parser().parse_args(argv)
    gif_path = None if args.no_gif else args.gif
    if gif_path is None and args.mp4 is None and args.webm is None:
        raise ValueError(
            "At least one output must be enabled (--gif, --mp4, or --webm)."
        )
    return RecordingConfig(
        url=validate_url(args.url),
        gif_path=gif_path,
        mp4_path=args.mp4,
        webm_path=args.webm,
        screenshots_dir=args.screenshots_dir,
        viewport=parse_viewport(args.viewport),
        gif_width=_validate_positive_int(args.gif_width, "gif_width"),
        gif_fps=_validate_positive_int(args.gif_fps, "gif_fps"),
        mp4_fps=_validate_positive_int(args.mp4_fps, "mp4_fps"),
        mode=args.mode,
        channel=args.channel,
        timeout_seconds=_validate_positive_float(args.timeout, "timeout"),
        headed=bool(args.headed),
    )


def main(argv: Sequence[str] | None = None) -> int:
    """CLI entrypoint."""
    try:
        config = parse_config(argv)
    except ValueError as exc:
        sys.stderr.write(f"Error: {exc}\n")
        return 2
    try:
        run_recording(config)
    except (RuntimeError, subprocess.CalledProcessError) as exc:
        sys.stderr.write(f"Error: {exc}\n")
        return 1
    outputs = [
        str(path)
        for path in (config.gif_path, config.mp4_path, config.webm_path)
        if path is not None
    ]
    sys.stdout.write(f"Saved demo recording: {', '.join(outputs)}\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
