# sideshow

A plugin for Antigravity and compatible agent hosts that renders agent-generated A2UI surfaces in the AuxPane or inline in chat via `<agent-embed>`. It also ships the `sideshow` skill to guide when and how agents use these surfaces.

## Overview

`sideshow` gives AI coding agents a visual interface across five components:

| Component              | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| :--------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AuxPane UI             | A live side pane that renders multi-surface A2UI layouts, applies incremental updates (`updateComponents`, `updateDataModel`), and routes user actions back to the agent as chat turns.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Inline Chat Cards      | Self-contained `<agent-embed>` HTML cards rendered inline in conversation history for compact decisions.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| A2UI Express Authoring | `render_sideshow` compiles [A2UI Express](https://github.com/a2ui-project/a2ui/tree/main/specification/proposals/express) (`dsl`) or named templates (`template` + `dsl`) through a persistent Python worker. Raw JSON `messages` also work.                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Validating MCP Server  | Checks every batch against the bundled catalogs (`basic`, `charts`, and `sideshow`, which includes `Badge`, `ProgressBar`, `Collapsible`, `Table`, `Stepper`, `ChoiceCards`, `CodeDiff`, `CodeBlock`, `LogViewer`, `TreeView`, `KeyValueList`, and `FilterBar`) before saving. Express parse errors return line and column numbers, and compiler errors include component signature hints for self-correction.                                                                                                                                                                                                                                                                            |
| `sideshow` Skill       | Routes visual output across chat Markdown, artifacts, inline cards, the side pane, HTML widgets, or host question tools, with composable `sections[]` blocks (`kpi_strip`, `diff_list`, `code_snippet`, `log_panel`, `tree_panel`, `chart_section`, `decision_group`, `status_grid`, `transition_tabs`, `wave_dag`) and ready-made templates (`patch_review`, `ci_failure_triage`, `pipeline_monitor`, `release_checklist`, `eval_comparison`, `chart_card`, `assumption_ledger`, `contract_workbench`, `consequence_cards`, `triage_matrix`, `confirm_gate`, `progress_board`, `plan_overview`, `metrics_dashboard`, `decision_batch`, `scorecard`, `stack_board`, `comparison_matrix`). |

## Repository Structure

- `packages/protocol`: Shared types for the message store, SSE stream events, and action formatting.
- `packages/theme`: CSS token mapping between host design systems and A2UI.
- `packages/renderer`: Lit renderer library wrapping `@a2ui/lit` and `@a2ui/web_core`.
- `packages/app`: Vite application served in the AuxPane iframe.
- `packages/embed`: Self-contained IIFE bundle for inline `<agent-embed>` cards.
- `packages/sidecar`: Node HTTP server serving the pane app, SSE updates, and action dispatching.
- `packages/mcp-server`: Stdio MCP server exposing `render_sideshow`, `sideshow_instructions`, and `await_sideshow_action`, plus `python/express_worker.py` for Express compilation.
- `plugin/`: Installable plugin folder containing manifests, build outputs, the `sideshow` skill and templates, and the `sideshow` rule.
- `catalogs/`: Bundled A2UI component catalog schemas.

## Quick Install (Pre-built Release)

Install or update the latest pre-built plugin release (`sideshow-v*` release tags in [`a2ui-project/labs`](https://github.com/a2ui-project/labs)) directly without cloning the repository or building from source:

```bash
curl -fsSL https://raw.githubusercontent.com/a2ui-project/labs/main/plugin/sideshow/scripts/install-remote.sh | bash
```

Prerequisites: `node` (>= 20), `curl` or `wget`, and [`uv`](https://docs.astral.sh/uv/) for A2UI Express authoring. The installer creates a plugin-owned Python environment under `<plugin>/mcp/.venv` with the published `a2ui-agent-sdk` pinned in `mcp/requirements.txt`. Without `uv` (or with `--no-agent-sdk`), the plugin renders raw A2UI JSON messages only.

To update to the latest release at any time, re-run the install command.

---

## Development & Building from Source

For contributors developing `sideshow` under `plugin/sideshow/` in [`a2ui-project/labs`](https://github.com/a2ui-project/labs):

### Requirements

- Node.js >= 22.0.0
- Yarn 4.x (managed via Corepack)
- For A2UI Express authoring: [`uv`](https://docs.astral.sh/uv/) and a local checkout of the [a2ui](https://github.com/a2ui-project/a2ui) repository containing `python/a2ui_agent`.

```bash
# Install dependencies
yarn install

# Build all packages
yarn build

# Run unit tests
yarn test

# Lint and format
yarn lint
yarn format:check

# Package release archives locally
yarn package
```

### Local Source Installation

Run the install script from your local checkout to build packages, stage the plugin, and symlink it into your host plugins directory:

```bash
./scripts/install.sh
```

By default the Express worker runs in a plugin-owned environment (`plugin/mcp/.venv`) with the published `a2ui-agent-sdk` pinned in [`plugin/mcp/requirements.txt`](plugin/mcp/requirements.txt). That pin is coupled to the `@a2ui/web_core` and `@a2ui/lit` versions in `packages/*/package.json`: the Python compiler writes the component envelope the TypeScript renderer reads, and the a2ui repository publishes PyPI and npm packages separately, so bump the renderer packages before or together with the Python pin.

Other modes:

| Invocation                                         | Compiler (Python)             | Renderer (`@a2ui/*`)                  | Use when                                                          |
| :------------------------------------------------- | :---------------------------- | :------------------------------------ | :---------------------------------------------------------------- |
| `./scripts/install.sh`                             | Pinned PyPI release           | Pinned npm release                    | Normal use.                                                       |
| `./scripts/install.sh --dogfood <checkout>`        | The checkout's `uv` workspace | Built from and linked to the checkout | Testing unreleased a2ui changes end to end ("dogfooding" `main`). |
| `./scripts/install.sh --agent-sdk-path <checkout>` | The checkout's `uv` workspace | Pinned npm release                    | Rarely; the two sides can disagree on the wire format.            |
| `./scripts/install.sh --no-agent-sdk`              | None (raw `messages` only)    | Pinned npm release                    | No `uv` available.                                                |

Dogfood mode builds `@a2ui/web_core`, `@a2ui/lit`, and `@a2ui/markdown-it` in the checkout and symlinks them into `node_modules` before building the plugin. Re-running without `--dogfood` removes the links and restores the published packages.

The script writes these into `plugin/mcp_config.json`:

| Variable                    | Meaning                                                                                                                           |
| :-------------------------- | :-------------------------------------------------------------------------------------------------------------------------------- |
| `SIDESHOW_PYTHON`           | Interpreter that can import `a2ui.inference_formats.express` (the pinned venv, or the checkout's `uv` workspace in dogfood mode). |
| `SIDESHOW_AGENT_SDK_PATH`   | The a2ui checkout (dogfood and `--agent-sdk-path` modes); used with `uv run --project` if `SIDESHOW_PYTHON` is unset.             |
| `SIDESHOW_PROTOCOL_VERSION` | Target protocol version for compiled Express (default `1.0`).                                                                     |

User templates: drop `.a2ui` files into `${PLUGIN_DATA}/templates/`. They shadow built-in templates with the same id.

To remove the plugin:

```bash
./scripts/uninstall.sh
```

## License

Apache 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
