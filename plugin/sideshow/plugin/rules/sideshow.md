---
trigger: always_on
description: 'Route multi-question alignment, tradeoff comparisons, confirmation gates, item triage, live progress, rubrics, PR stacks, status grids, and high-signal quantitative charts to the sideshow skill and A2UI surfaces with a graceful cross-harness fallback.'
---

# sideshow Rule

Read and use the `sideshow` skill (`render_sideshow`) instead of plain prose or a modal question tool whenever you:

- Ask the user 2 or more questions at once, collect a batch of short decisions with per-item `options` (`decision_batch`), or verify a batch of inferred assumptions (`assumption_ledger`).
- Compare architectural options with blast-radius consequences (`consequence_cards` or `ChoiceCards`), compare 3 or more options on 3 or more criteria (`comparison_matrix`), or tune API or schema parameters (`contract_workbench`).
- Compose multi-concern surfaces with `sections: [{id?, block, data?}]` (combining `kpi_strip`, `diff_list`, `code_snippet`, `log_panel`, `tree_panel`, `chart_section`, `decision_group`, `status_grid`, `transition_tabs`, `wave_dag`) or improvise custom A2UI Express (`dsl` without `template`, calling `sideshow_instructions` first) whenever a turn combines two concerns, splits across orthogonal axes, previews candidate layouts in `Tabs`, tunes thresholds with `Slider`, or inspects diffs/logs/trees (`CodeDiff`, `CodeBlock`, `LogViewer`, `TreeView`, `KeyValueList`, `FilterBar`).
- Use the new developer templates (`patch_review`, `ci_failure_triage`, `pipeline_monitor`, `release_checklist`, `eval_comparison`, inline `chart_card`) for recurring engineering workflows instead of walls of Markdown.
- Gate a consequential action such as a PR action or branch deletion (`confirm_gate` in `mode: "inline"`).
- Present 3 or more items to triage (`triage_matrix`), sequence into waves (`sections[]` with `wave_dag`), walk through state transitions (`sections[]` with `transition_tabs`), or track live across phases (`progress_board`).
- Present a table of PRs or CLs with states and CI status (`stack_board`).
- Present an implementation plan's waves, PRs, and open questions (`plan_overview`).
- Present an evaluation rubric with 3 or more scored rows (`scorecard`).
- Present a test suite by platform or feature by SDK grid (`sections[]` with `status_grid`).
- Visualize quantitative series, distributions, or benchmarks with 4 or more data points (or 2 or more series across 3 or more categories) sharing a single unit axis (`Chart` in `mode: "inline"` when compact under 500px, or `metrics_dashboard` in `mode: "pane"` for larger or multi-part displays). Keep 1 to 3 scalar numbers, mixed-unit summaries, string lookup tables, and brief factual lookups or status checks in plain Markdown.

Use the host's interactive question tool (`ask_question` in Antigravity, `AskUserQuestion` in Claude Code) or a numbered chat prompt for a single self-contained choice. Also use it as the fallback when `render_sideshow` is unavailable. Always select a recommended option, list it first, and prefix it with `(Recommended)`.
