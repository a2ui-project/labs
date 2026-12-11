# Card Dealer (prose upgrader)

Card Dealer is a standalone demo for upgrading plain-text chat replies into A2UI v1.0 cards. A decision model selects the card after each reply without changing the agent's prompt.

![Card Dealer demo showing Live Chat card upgrades, abstention fallback to Markdown, and Direct Prose mode](assets/demo.gif)

## Overview

Many existing chat agents answer only in plain text. After each reply, Card Dealer runs one decision batch through `ProseSurfaceUpgrader`. The batch asks `gate:has_structured_content` and `select:template` to check whether the reply holds a concrete record.

When the decision passes, a typed field extractor lifts flat fields from the reply. Every extracted value must appear verbatim in the text before A2UI v1.0 messages are sent to the `@a2ui/lit` client.

The web UI has two modes sharing the same upgrade pipeline:

1. Live Chat queries an unmodified plain-text Gemini chat agent. The page displays the agent's full system prompt in a collapsible drawer so you can check that no UI or JSON instructions exist.
2. Direct Prose gives you canned replies and an editable textarea. Use it to test all three templates (`order_details`, `host_health`, `resort_status`), trigger abstention on general advice, or run offline without API keys.

```mermaid
flowchart LR
    Client["Lit v1.0 Client (@a2ui/lit)"] --> API["FastAPI (/api/chat, /api/prose, /api/config)"]
    API --> Chat["PlainTextChatAgent (unmodified prompt)"]
    API --> Pipe["UpgraderService (ProseSurfaceUpgrader)"]
    Pipe --> Model["DecisionModel (standin, gemini, or jev)"]
    Pipe --> Ext["FieldExtractor (Flash-Lite or Regex)"]
    Pipe --> Logs["logs/batches.jsonl"]
```

## Prerequisites

1. Python 3.11 or newer and [uv](https://docs.astral.sh/uv/).
2. Node.js 22 or newer with Corepack enabled (`yarn` 4.5.0 is pinned in [client/package.json](client/package.json)).
3. Optional for live backends and Live Chat: `GEMINI_API_KEY` (or `JEV_API_KEY` for hosted Jev).

## Quick start (no API key)

Run the launcher from this directory to build the client bundle and start the local server on `http://127.0.0.1:8010`:

```bash
./run.sh
```

Without an API key, the server runs on a clearly labelled `RuleStandIn` decision backend and `RegexFieldExtractor`. Direct Prose mode works immediately across all built-in samples, while Live Chat stays disabled with an inline setup hint.

For active frontend development with hot reload, run the backend and Vite dev server in two terminals:

```bash
# Terminal 1 (API on http://127.0.0.1:8010)
uv run uvicorn server.app:app --host 127.0.0.1 --port 8010 --reload

# Terminal 2 (Vite dev server on http://127.0.0.1:5173 proxying /api)
cd client && yarn install --immutable && yarn dev
```

## Running on real decision models

Set `DECISION_BACKEND` and the matching credentials before launching `./run.sh`. When a real backend fails, the server returns HTTP 502 rather than falling back to `RuleStandIn`.

### Gemini Decisions API and Live Chat

```bash
export DECISION_BACKEND=gemini
export GEMINI_API_KEY="your-api-key"
./run.sh
```

### Hosted Jev backend

```bash
export DECISION_BACKEND=jev
export JEV_API_KEY="your-jev-key"
export GEMINI_API_KEY="your-gemini-key"  # optional: enables Flash-Lite extraction and Live Chat
./run.sh
```

### Environment variables

| Variable                     | Default                          | Purpose                                                                                                                                                       |
| :--------------------------- | :------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DECISION_BACKEND`           | `standin`                        | Decision backend (`standin`, `gemini`, `jev`, `systemone`, `step0`, `mock`). Falls back to `A2UI_DECISION_BACKEND` when unset.                                |
| `DECISION_THRESHOLD`         | `0.70`                           | Minimum `select:template` confidence required to upgrade prose into a card. The gate threshold is `0.50`.                                                     |
| `PROSE_EXTRACTOR_MODEL`      | `gemini-3.5-flash-lite`          | Model used by `StructuredOutputExtractor` when live credentials are set. Uses `ThinkingLevel.MINIMAL` (automatically raised to `LOW` for non-lite overrides). |
| `CHAT_MODEL_NAME`            | `gemini-4-hydrogen`              | Model used by `PlainTextChatAgent` in Live Chat mode (`ThinkingLevel.LOW`).                                                                                   |
| `CARD_DEALER_LOG_PATH`       | `logs/batches.jsonl`             | Path where per-batch JSONL decision and extraction telemetry is appended.                                                                                     |
| `CARD_DEALER_RATE_LIMIT_RPM` | `60`                             | Per-client sliding-window request limit on `/api/prose` and `/api/chat`.                                                                                      |
| `CARD_DEALER_ALLOWED_HOSTS`  | `127.0.0.1,localhost,testserver` | Comma-separated `Host` header allowlist enforced by `TrustedHostMiddleware`.                                                                                  |
| `PORT`                       | `8010`                           | Localhost port used by [run.sh](run.sh).                                                                                                                      |

## Measuring latency and abstention rates

Every `/api/prose` and `/api/chat` batch appends one JSON line to `logs/batches.jsonl`. Summarize per-backend p50 and p95 decision latency, median extraction latency, upgrade share, and abstention breakdown with [scripts/report_latency.py](scripts/report_latency.py):

```bash
uv run python scripts/report_latency.py --log logs/batches.jsonl
```

By default, the report excludes `standin`, `mock`, and `regex` rows so synthetic offline timings are never mixed into real benchmarks. Pass `--include-standin` only when checking local log wiring, or `--json` for machine-readable output.

### Sample live benchmark

Measured on 2026-12-10 across the 5 built-in prose samples plus 1 Live Chat turn on `DECISION_BACKEND=gemini` (`gemini-decision-1`). Field extraction used `gemini-3.5-flash-lite` at `ThinkingLevel.MINIMAL`, and Live Chat used `gemini-4-hydrogen` at `ThinkingLevel.LOW`. Real timings vary by region and network.

| Backend                        | Batches | Upgrade rate | Decision p50 | Decision p95 | Extraction p50 |  Chat p50 | Abstentions              |
| :----------------------------- | ------: | -----------: | -----------: | -----------: | -------------: | --------: | :----------------------- |
| `gemini` (`gemini-decision-1`) |       6 |        66.7% |     373.4 ms |     617.6 ms |      1539.7 ms | 3602.1 ms | `gate_below_threshold=2` |

## Running tests

Run the backend test suite and linter from `samples/card-dealer/`:

```bash
uv run pytest -v
uv run ruff check server scripts tests
```

Run the client typecheck, Vitest DOM tests, and production bundle from `samples/card-dealer/client/`:

```bash
yarn install --immutable
yarn typecheck
yarn test
yarn build
```

## Regenerating the demo GIF

With the server running on `http://127.0.0.1:8010` and `ffmpeg` on `PATH`, re-record [assets/demo.gif](assets/demo.gif) using [scripts/record_demo.py](scripts/record_demo.py):

```bash
uv run --with playwright playwright install chromium ffmpeg
uv run scripts/record_demo.py
```

By default, the script records both Live Chat and Direct Prose when Live Chat is enabled. When running offline without an API key, it records Direct Prose alone. Pass `--mp4 demo.mp4` to keep the H.264 video encode, or `--channel chrome` to reuse a local Chrome installation.

## Terms of service

Card Dealer makes no AI or model API calls in its default `standin` mode. The page loads Manrope, IBM Plex Mono, and Material Symbols from Google Fonts with local system fallbacks. Optional use of the Gemini API (`DECISION_BACKEND=gemini`, `StructuredOutputExtractor`, or Live Chat) is subject to the [Gemini API Additional Terms of Service](https://ai.google.dev/gemini-api/terms).
