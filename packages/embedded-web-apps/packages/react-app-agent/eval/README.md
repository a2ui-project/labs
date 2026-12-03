# ReactApp evals

Two Inspect AI evaluation suites for `@a2ui-labs/react-app-agent` (A2UI v1.0, Express strategy):

1. `react_app_v1_0`: fifteen `ReactApp` requests covering the loan explorer, drag-to-reorder itinerary (`estimateTravelTime` agent function), sales brush and ChoicePicker integration (`querySales` agent function), retirement and orbital physics simulations, plus a stopwatch, a color picker, and a sortable table calling a local function.
2. `express_multiline_v1_0`: eight samples testing code snippets, Markdown, regexes, quotes, and `<a2ui>` sentinel tags inside Express string values, plus one `ReactApp` source.

Both suites run an Express solver chain (`format_system_prompt`, `react_app_system_prompt`, `measured_generate`, `compile_format_payload`, plus `react_app_server_compile` for `react_app_v1_0`) and score compiled payloads with `a2ui_scorer` (Stage 1 schema/topology validation and Stage 2 assertions), a suite-specific scorer, and `measured_model_graded_qa` (the LLM judge):

| Suite                    | Checks (each reported with its own pass rate)                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `react_app_v1_0`         | `present` (a `ReactApp` exists), `compiles` (Sucrase, as the frame runtime does), `typechecks` (TypeScript against `a2ui.d.ts` and `@types/react`; reported, not required), `paths` (the app reads or writes every path the sample expects), `functions` (it calls every function the sample expects), `imports` (only allowed modules, a default export, no `"""`), `styling` (primitives, `theme` or `var(--a2ui-*)`, and no color literals) |
| `express_multiline_v1_0` | `parses`, `raw_strings` (every value of three or more lines that can be raw was written `r"""..."""`), `literals` (the expected strings appear verbatim), `roundtrip` (decompiling and recompiling keeps every string byte for byte)                                                                                                                                                                                                           |

A sample passes when Stage 1/2 pass, every hard check passes, and the judge grades it `C`. The default generator and judge model is `google/gemini-3.5-flash`.

## Running

This directory is a standalone `uv` project depending only on public PyPI packages (`a2ui-core`, `a2ui-agent-sdk`, `inspect-ai`). It reads the bundled catalog, `a2ui` typings, and worked examples directly from `../src/assets/`.

Unit tests run offline without API keys or a built Node compiler:

```bash
cd packages/embedded-web-apps/packages/react-app-agent/eval
uv run --with pytest pytest
```

To run the full Inspect AI suites with server-side Sucrase/TypeScript compilation, build `@a2ui-labs/react-app-compiler` first (from `packages/embedded-web-apps/`, run `yarn install && yarn build`); the bundled `react_app_eval/compile_worker.mjs` bridge automatically loads `packages/react-app-compiler/dist/index.js` (or set `A2UI_REACT_APP_COMPILER` to override the worker script):

```bash
cd packages/embedded-web-apps/packages/react-app-agent/eval
export GEMINI_API_KEY=...
uv run python -m react_app_eval.run --suite all --epochs 3   # writes logs/report.md
uv run python -m react_app_eval.run --suite react_app --epochs 1 --limit 2
uv run python -m react_app_eval.run --suite react_app --bindings --repair
uv run inspect view start --log-dir logs                     # browse traces
```

`--epochs` runs every sample that many times; the generated report summarizes overall and per-epoch pass rates, per-check pass rates, judge grades, per-sample pass rates, server compile/repair stats, and top failure modes.

## Datasets

Datasets live in [`datasets/`](datasets/) as plain-text YAML files using the A2UI evaluation dataset structure plus an `expect` block (`paths`, `functions`, `literals`, `multiline`, `allow_color_literals`) documented in [`react_app_eval/dataset.py`](react_app_eval/dataset.py).

The eval agent functions (`estimateTravelTime`, `querySales`) are declared in [`catalogs/agent_functions.json`](catalogs/agent_functions.json).
