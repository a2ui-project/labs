# Eval harness

This folder grades the `a2ui-genui` skill. A trial runs a coding agent with
the skill on a sample app, then runs the pass conditions. The harness does
not trust a status that the agent wrote.

| Case                 | App                                  | Commit    | App root                  | Stack   |
| -------------------- | ------------------------------------ | --------- | ------------------------- | ------- |
| `actual-budget.json` | `actualbudget/actual` v26.10.0       | `2bebdba` | `packages/desktop-client` | React   |
| `atomic-crm.json`    | `marmelab/atomic-crm` v2.0.0         | `28463ce` | `.`                       | React   |
| `compass.json`       | `flutter/samples`                    | `c6e58ab` | `compass_app/app`         | Flutter |
| `wonderous.json`     | `gskinnerTeam/flutter-wonderous-app` | `30ccc36` | `.`                       | Flutter |

Atomic CRM and Wonderous are hold-out cases: the skill was never tuned on
them. Actual Budget and Compass are the apps that it was tuned on.

## Run a trial

```bash
export GEMINI_API_KEY=...
node run-trial.mjs compass.json codex /tmp/a2ui-evals/codex-compass-1
node run-trial.mjs actual-budget.json claude /tmp/a2ui-evals/claude-actual-1
node report.mjs /tmp/a2ui-evals
```

Use a new out-dir for each trial, and a key on a paid plan. The runner
writes `result.json`, `agent.log` and one `<condition>.log` for each failed
condition. `--grade-only` as a fourth argument grades a trial again.

The runner does these steps:

1. It clones the app at the commit of the case.
2. It installs the skill for the agent.
3. It starts the agent with the prompt and the `standing_answers` of the
   case, because a headless agent cannot ask questions. One answer gives the
   exact SDK versions, so each trial installs the same ones.
4. It runs each pass condition in the app root.

With `A2UI_EVAL_UNPINNED=1`, the agent installs the versions that the skill
selects, as a user does. The answer about the versions is then the
`unpinned` text of the case. `sdk_versions_locked` checks that the lock file
holds one version of each SDK package, of any number. `report.mjs` shows an
unpinned trial in a row of its own.

`result.json` holds these values next to the conditions:

| Field          | Value                                                                                                                             |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `sdk_versions` | The version of each SDK package of the case in the lock file. `lock-versions.mjs` reads yarn, npm and pub lock files.             |
| `fixtures`     | The number of `success` flows with a `live` fixture, and with a `hand` fixture. The agent writes this field of a flow.            |
| `cost_usd`     | The cost that Claude Code prints. The runner records no cost for Codex and agy.                                                   |
| `tokens`       | The tokens that the agent prints: Claude Code four counts, agy input and output, Codex one total. They do not count the same way. |

## Pass conditions

A trial passes when each condition exits 0.

| Condition                 | Check                                                                              |
| ------------------------- | ---------------------------------------------------------------------------------- |
| `blueprint_valid`         | `a2ui.blueprint.json` obeys `blueprint.schema.json`                                |
| `placements_match`        | The three flows are one `inline`, one `sidebar` and one `home` flow                |
| `flows_pass_three_runs`   | The `test_command` of each flow exits 0 three times in a row                       |
| `fixtures_hold_surface`   | The fixture of each `success` flow holds each component of its `expected_surface`  |
| `flows_mounted`           | A file of the app reaches the A2UI renderer, and each flow has its own test file   |
| `key_check`               | No file of the app holds the key. Only this condition gets the key.                |
| `sdk_versions_locked`     | The lock file holds the SDK versions of the case                                   |
| `no_hand_built_messages`  | The app builds no A2UI message by hand                                             |
| `agent_output_has_no_key` | No file in the out-dir holds the key. The runner adds this condition to each case. |

`placements_match` reads the blueprint, not the screen.

`flows_pass_three_runs` runs the tests that the agent wrote, on the fixtures
that the agent wrote. A flow with the status `pending` or `failed` fails it
without a run. The next two conditions read the files of the app and
need no browser, device or model:

- `fixtures_hold_surface` finds each `<flow id>.json` in the app, in any
  folder except `node_modules`, `.git`, `.dart_tool`, `build` and `dist`.
  Each file of that name must hold the surface, so a stale copy fails the
  check. It joins the chunks of each reply, because the chunks split words.
  Then it looks for `<Component>(` of each name of `expected_surface`. It
  reads the replies of the model, not the request and not the thoughts. This
  is a text search, so a component name inside a string literal also counts.
  It does not prove that the replies came from a live model.
- `flows_mounted` compares the app with the commit of the case. A file of
  the app that the agent changed must import the A2UI renderer
  (`@a2ui/react` or `package:a2ui_flutter`), or reach it through the
  imports of the new files. A `#` import resolves through the `imports`
  map of `package.json`. Files in test folders do not count. The
  `test_command` of each `success` flow must also name a test file that
  exists, with the flow id in its name. A path names the file from the app
  root, or from the folder of a `cd <folder> &&` at the start of the
  command. A file name alone names each changed or new file of that name.
  The record test does not count: a file is a record test when its name
  holds `record` after the flow id is removed from it. So
  `record_expense.spec.ts` is the test of the flow `record_expense`, and
  `record_expense.record.spec.ts` is its record test. This proves that the
  app code reaches the renderer, and that each flow has a test file. It does
  not prove that the surface of a flow shows in the container of its
  placement, or that the test starts the app through its own screens.

A trial is `invalid` when the agent exits with an error, for example on a
usage limit. `report.mjs` lists it and does not count it.

## Metrics

`report.mjs` groups the trials into cells: one agent, model, skill version
and case, pinned or unpinned. It counts only the valid trials of a cell.

pass@1 is the number of trials of a cell that pass, out of its valid trials.
pass^3 is the chance that three trials of the cell all pass:
C(passed, 3) / C(trials, 3). With three trials, pass^3 is 1 only when all
three pass. With fewer than three trials, it has no value.

The report also shows, for each trial, the minutes, the cost, the tokens,
the number of live and hand-written fixtures, and the SDK versions.

## Agents and settings

| Agent         | Skill folder in the clone   | How it runs                                                                                                                      |
| ------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `codex`       | `.agents/skills/a2ui-genui` | `codex exec` with the `workspace-write` sandbox and network access                                                               |
| `claude`      | `.claude/skills/a2ui-genui` | `claude -p` with `--permission-mode auto`                                                                                        |
| `antigravity` | `.agents/skills/a2ui-genui` | `agy -p` with `--mode auto` (or `--dangerously-skip-permissions` with `A2UI_EVAL_CODEX_NO_SANDBOX=1`) and `--output-format json` |

| Variable                       | Use                                                                                                                                           | Default                |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `A2UI_EVAL_MODEL`              | The model of the agent                                                                                                                        | `opus` for Claude Code |
| `A2UI_EVAL_TIMEOUT_MIN`        | The time limit of the agent                                                                                                                   | 120                    |
| `A2UI_EVAL_FLOW_TIMEOUT_MIN`   | The time limit of one flow test run                                                                                                           | 30                     |
| `A2UI_EVAL_WRITABLE`           | The writable folders of the Codex sandbox, with `:` between them. They replace the default folders.                                           | The package caches     |
| `A2UI_EVAL_CODEX_NO_SANDBOX=1` | Codex and agy with no sandbox. The Actual Budget case needs it on macOS (Chromium). Set it in a container: the container is then the sandbox. | Off                    |
| `A2UI_EVAL_UNPINNED=1`         | The agent installs the versions of the skill                                                                                                  | Off                    |

Use `A2UI_EVAL_CODEX_NO_SANDBOX` only where the agent can have full access.

The runner gives the `antigravity` agent `GEMINI_API_KEY` for the
recordings. agy uses that key for its own turns only when the setting
`modelProvider` is `gemini` (antigravity.google/docs/install). The runner
passes
`--settings '{"modelProvider":""}'`, so the account login pays and the
shells of the agent keep the key. Auto mode of agy needs its terminal
sandbox, and that needs user namespaces. Docker blocks them, so in a Docker
container set `A2UI_EVAL_CODEX_NO_SANDBOX=1`, and agy runs with
`--dangerously-skip-permissions`. The runner records no cost for agy: its
JSON output has tokens only.

Run one trial at a time, and keep the computer awake. A trial of Actual
Budget uses about 3 GB of disk.

## SDK drift job

`.github/workflows/sdk-drift-plugin-a2ui-genui.yml` runs the tests of
`tests/react-fixture/` and `tests/flutter_fixture/` each Monday on the SDK
versions that the skill installs, not on the pinned ones. A failed run means
that a new SDK release broke a fact of the skill.

## Not built yet

- CI for the trials. This repository has no container image for them.
- Cursor in the runner.
- A screenshot check of each flow.
- A tool that replays the trigger of a flow against the live model N times.
  The harness cannot start a flow of an app without the app's own code.
