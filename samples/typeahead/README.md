# Typeahead decision-model demo

Typeahead is a standalone [A2UI](https://a2ui.org/) v1.0 sample that assembles an interactive meeting card at typing speed using small decision models. As you type or speak, a FastAPI backend asks structured questions through `a2ui-agent-experimental`. It then streams incremental A2UI wire messages to a Lit web client.

![Typeahead demo showing incremental meeting card assembly, server-side agenda validation, plain-text abstention, and A2UI Express fallback](assets/demo.gif)

A live trace panel beside the card displays every decision the model makes, its calibrated probability, and the batch latency. The demo starts with a clearly labeled keyword-rule stand-in (`RuleStandIn`) for keyless local runs. You can swap in a real decision model with one environment variable.

## Architecture

Typeahead uses a two-phase pipeline ([`server/pipeline.py`](server/pipeline.py)) paired with a Lit shell ([`client/src/typeahead-shell.ts`](client/src/typeahead-shell.ts)) that renders A2UI v1.0 surfaces with `@a2ui/lit` and `@a2ui/web_core`.

```mermaid
flowchart LR
  Input["Typing or voice input"] --> Debounce["40 ms debounce + AbortController"]
  Debounce --> Api["POST /api/typeahead"]
  Api --> Lock{"Template locked?"}
  Lock -- "No" --> Router["DecisionCascadeRouter (Gate, Template, Pruning)"]
  Lock -- "Yes" --> Parallel["Parallel binder + gated template"]
  Router -- "meeting >= threshold" --> Parallel
  Router -- "text_only" --> TextOnly["No card rendered"]
  Router -- "pruned_catalog" --> Fallback["Optional POST /api/fallback (Express LLM)"]
  Parallel --> Projector["SurfaceProjector (incremental v1.0 wire ops)"]
  Projector --> Client["Lit Surface + Trace panel"]
  Client -- "agenda_on_topic @call" --> Rpc["POST /api/a2ui/function (server-side predicate)"]
  Rpc --> Client
```

1. First, `DecisionCascadeRouter` runs a single batch answering `gate:needs_ui`, `route:template`, and per-component `prune:*` questions. Short incomplete prefixes (such as `"Sched"`) and factual questions (such as `"What is the baggage fee?"`) return `text_only` with no card rendered.
2. Once the user types a meeting request (such as `"Schedule a meeting"`), the router locks the `meeting` template and mounts the `typeahead_card` surface. Subsequent keystrokes that extend the locked prefix skip the router and run `ToolPointerBinder` and `GatedTemplateEvaluator` in parallel, emitting incremental `updateDataModel` and conditional `updateComponents` patches.
3. The agenda `TextField` attaches a v1.0 `@checks` rule that calls the server-side predicate `agenda_on_topic` via `POST /api/a2ui/function`. The rubric prompt lives only on the server ([`server/surfaces.py`](server/surfaces.py)) and is never sent to the browser.
4. Unmatched UI requests (such as `"Split the dinner bill with Sam"`) prune the 18-component A2UI Basic catalog. After a 600 ms typing pause, the client calls `POST /api/fallback` when `GEMINI_API_KEY` is configured.

## Prerequisites

1. Python 3.12 or later with [`uv`](https://docs.astral.sh/uv/).
2. Node.js 22 or later with `npm` (see [`client/.nvmrc`](client/.nvmrc)).
3. Optional API keys if you want to run real decision models, Express fallback generation, or Gemini Live voice transcription.

## Running the sample

From `samples/typeahead/`, run the launcher script:

```bash
./run.sh
```

The script syncs Python dependencies (including the optional `extract` extra for local GLiNER2), installs client packages if needed, and builds the Vite bundle into `client/dist/`. On Linux, `uv` pulls CPU-only PyTorch wheels from the `pytorch-cpu` index to avoid multi-gigabyte CUDA wheels. First startup downloads the `fastino/gliner2-base-v1` checkpoint from Hugging Face Hub and serves both the API and static UI at `http://127.0.0.1:8010`. By default it runs on `RuleStandIn` with no API keys required.

To run without installing or loading GLiNER2 (restoring deterministic regex extraction immediately, even when `GEMINI_API_KEY` is exported):

```bash
./run.sh --no-extract
```

`--no-extract` runs `uv sync --inexact` so it does not uninstall an existing local PyTorch installation. When developing the frontend with hot reload (`./run.sh --dev`), Uvicorn's `--reload` reloads the GLiNER2 model whenever Python files change; pass `./run.sh --no-extract --dev` if you want instant server reloads without GLiNER2.

To develop the frontend with hot reload against a local backend in separate terminals:

```bash
# Terminal 1: FastAPI backend on 127.0.0.1:8010
uv run uvicorn server.app:app --host 127.0.0.1 --port 8010 --reload

# Terminal 2: Vite dev server on 127.0.0.1:5173 (proxies /api and /ws)
cd client && npm run dev
```

Click Play example or type these inputs into the composer bar:

1. `Sched` (stays text-only while the prefix is incomplete).
2. `Schedule a meeting` (mounts the meeting card and locks the template).
3. `Schedule a meeting with Priya Tuesday at 3pm for 30 min on video` (binds slots incrementally and reveals the gated `Video` row).
4. Enter `Team offsite ideas` in the Agenda field (rejected by `agenda_on_topic`), then `Launch checklist review` (accepted and enables Send invite).
5. `What is the baggage fee?` (clears the card and returns text-only).
6. `Split the dinner bill with Sam` (routes to pruned-catalog fallback).

## Switching decision backends

`RuleStandIn` is a deterministic keyword-rule stand-in for keyless local runs. It is not a decision model, and its badge in the UI states this explicitly. Set `DECISION_BACKEND` to run a real decision model:

| Backend             | Required environment variables                                             | Default model               |
| :------------------ | :------------------------------------------------------------------------- | :-------------------------- |
| `standin` (default) | None                                                                       | Keyword rules (not a model) |
| `gemini`            | `GEMINI_API_KEY`                                                           | `gemini-decision-1`         |
| `jev`               | `JEV_API_KEY`                                                              | `jev-1.14.0`                |
| `step0`             | `A2UI_DECISION_URL` (optional `A2UI_DECISION_MODEL`, `A2UI_DECISION_AUTH`) | Configured server model     |

Example using Gemini Decisions:

```bash
DECISION_BACKEND=gemini GEMINI_API_KEY=... ./run.sh
```

Optional tuning environment variables:

1. `DECISION_THRESHOLD`: minimum calibrated probability required to accept a template lock, slot binding, or gated component (default `0.70`, range `0.0` to `1.0`).
2. `A2UI_DECISION_MODEL`: overrides the default model name for the active backend.
3. `EXTRACTOR_BACKEND`: selects candidate extraction (`auto` default resolves `gliner2 -> flash-lite -> regex` at startup; explicit `gliner2`, `flash-lite`, or `regex` fail loudly if dependencies or keys are missing).
4. `GLINER_MODEL`: overrides the local GLiNER2 span checkpoint (default `fastino/gliner2-base-v1`; must be a span checkpoint supported by `GLiNER2`).
5. `EXTRACTOR_FLASH_MODEL`: overrides the Gemini model used when Flash-Lite candidate extraction is active (default `gemini-3.5-flash-lite`). When Flash-Lite runs, the header pill turns amber, header and footer copy disclose LLM extraction, and uncached turns increment the `LLM calls` counter.
6. `FALLBACK_MODEL_NAME`: Gemini model used by `POST /api/fallback` when `GEMINI_API_KEY` is set (default `gemini-4-hydrogen`).
7. `VOICE_MODEL`: Gemini Live model used by `/ws/voice` when `GEMINI_API_KEY` is set (default `gemini-3.8-live`).

## Voice input modes

The composer bar supports three voice input modes:

1. Gemini Live streaming (`/ws/voice`): active when `GEMINI_API_KEY` is configured on the server. Browser microphone audio is downsampled to 16 kHz PCM in [`client/src/pcm-worklet.ts`](client/src/pcm-worklet.ts), streamed over a loopback WebSocket, and transcribed live into the input box.
2. Browser Web Speech API: automatic fallback when `GEMINI_API_KEY` is not set and the browser exposes `SpeechRecognition` or `webkitSpeechRecognition`.
3. Scripted voice playback: click the Play voice button to replay the example sentence incrementally without a microphone.

## External services and terms of service

This sample runs locally with no external API calls under the default `standin` backend. Optional backends and features call external APIs when you configure their credentials:

1. Setting `GEMINI_API_KEY` enables optional calls to the Gemini API (for `DECISION_BACKEND=gemini`, Flash-Lite candidate extraction when GLiNER2 is unavailable or `EXTRACTOR_BACKEND=flash-lite`, Express fallback generation via `POST /api/fallback`, and Gemini Live voice transcription via `/ws/voice`). Any optional use of the Gemini API is subject to the [Gemini API Additional Terms of Service](https://ai.google.dev/gemini-api/terms).
2. Setting `JEV_API_KEY` or `A2UI_DECISION_URL` sends request text to the corresponding third-party or self-hosted endpoint under that provider's terms.
3. Running with the `extract` extra downloads the Apache-2.0 `fastino/gliner2-base-v1` checkpoint from Hugging Face Hub on first startup and runs inference locally on CPU with no per-turn network calls.

## Measured latency

The table below reports measured decision-batch latency from [`scripts/benchmark.py`](scripts/benchmark.py) (`--repeats 3`, 30 batches per backend across the 10-step scenario). [`scripts/report_latency.py`](scripts/report_latency.py) generates the summary and excludes `RuleStandIn` by default.

| Backend                    | Batches | p50 (ms) | p95 (ms) | Median Qs | Below Threshold | Fallback | Router Skips (Saved Qs) |
| :------------------------- | ------: | -------: | -------: | --------: | --------------: | -------: | :---------------------- |
| gemini (gemini-decision-1) |      30 |    427.8 |    803.1 |       5.0 |           20.0% |    10.0% | 12 (-16.2 Qs)           |
| jev (jev-1.14.0)           |      30 |    113.2 |    220.9 |       5.0 |           20.0% |    10.0% | 12 (-16.2 Qs)           |

All 30 batches on both backends matched the expected outcome at every step (short-prefix abstention, template lock, incremental slot binding, video-row gating, off-topic vs. on-topic agenda validation, factual text-only abstention, and pruned-catalog fallback). The 20.0% `Below Threshold` share reflects the two intentional `text_only` abstentions (`"Sched"` and `"What is the baggage fee?"`) out of 10 turns per run.

## Testing and benchmarks

Run the backend test suite and linter from `samples/typeahead/`:

```bash
uv run --with pytest pytest
uv run ruff check server/ tests/ scripts/
```

Run the frontend typecheck, Vitest suite, and production build from `samples/typeahead/client/`:

```bash
npm ci
npm run typecheck
npm test
npm run build
```

Reproduce the live latency benchmark and Markdown summary table from `samples/typeahead/`:

```bash
DECISION_BACKEND=gemini uv run python scripts/benchmark.py --repeats 3
DECISION_BACKEND=jev uv run python scripts/benchmark.py --repeats 3
DECISION_BACKEND=jev EXTRACTOR_BACKEND=gliner2 uv run python scripts/benchmark.py --repeats 2
uv run python scripts/report_latency.py
```

## Regenerating the demo GIF

With the server running on `http://127.0.0.1:8010` and `ffmpeg` on `PATH`, re-record [`assets/demo.gif`](assets/demo.gif) using [`scripts/record_demo.py`](scripts/record_demo.py):

```bash
uv run --no-project --with 'playwright>=1.50,<2' playwright install chromium
uv run scripts/record_demo.py
```

By default, the script records incremental meeting card assembly, off-topic and on-topic agenda validation, plain-text abstention, and catalog pruning. When `GEMINI_API_KEY` is configured on the server (`/api/health` reports `fallbackAvailable: true`), it also waits for the live A2UI Express fallback card. Pass `--mp4 demo.mp4` to keep the H.264 video encode, `--fallback skip` to omit the fallback beat, or `--channel chrome` to reuse a local Chrome installation.
