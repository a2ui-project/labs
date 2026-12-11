---
name: labs-review
description: >-
  Reviews a2ui-project/labs pull requests and local contributor branches against
  REVIEW_GUIDELINES.md using a five-stage static preflight, security audit,
  semantic review, scrubbed local test run, and scorecard workflow. Use when
  reviewing a labs PR by number or URL in PR Review mode, or running a pre-PR
  local self-check on the current working branch. Flags: --self. Do not use for
  main a2ui repository PRs or for auto-merging PRs.
---

# A2UI Labs review skill

This skill runs the lightweight review process defined in [REVIEW_GUIDELINES.md](../../../REVIEW_GUIDELINES.md) for the `a2ui-project/labs` repository. It shares one rubric and one static Python checker (`.agents/skills/labs-review/scripts/check_labs.py`) across two modes: maintainer PR Review mode and contributor Self-Check mode.

Keep the `labs` bar lighter than the main `a2ui` repository. Do not enforce main-repo coverage targets, strict API design reviews, blueprint compliance, or minor style nits. Focus on safety, repository hygiene, real bugs, valid A2UI usage, local runnability, and leaving human maintainers with at most four judgment questions.

## Core invariants

1. Always run `check_labs.py` and read `third_party/a2ui/specification/` from the trusted primary checkout, never from an untrusted PR worktree.
2. Never run package installs, build tools, repo formatters, or tests on untrusted PR code before clearance. Wait until Stage 1 returns `safe_to_execute: true` and Stage 2 finishes with zero security blockers.
3. Never call `gh pr review` or `gh pr comment` without explicit human approval of the verdict and exact comment text.
4. Always remove any temporary PR worktree, run `git worktree prune`, and remove any temporary `HOME` directory on both normal exit and error exit.

## Mode detection and workspace setup

Pick the mode from the user request:

- PR Review mode runs when the user supplies a pull request number or URL (such as `98` or `https://github.com/a2ui-project/labs/pull/98`).
- Self-Check mode runs when the user asks to check the current working branch with no PR target, or passes `--self`.

### PR Review mode setup

Execute these steps from the trusted primary checkout before starting Stage 1:

1. Record the trusted primary checkout root:

   ```bash
   PRIMARY_ROOT="$(git rev-parse --show-toplevel)"
   ```

2. Fetch PR metadata and CI check status with `gh`:

   ```bash
   gh pr view <num> --repo a2ui-project/labs \
     --json number,title,body,author,baseRefName,baseRefOid,headRefOid,url
   gh pr checks <num> --repo a2ui-project/labs
   ```

   Read `presubmit-lint` and `presubmit-test` outcomes from `gh pr checks`. Do not run `scripts/fix_format.sh` or `scripts/fix_licenses.py` locally against untrusted PR code.

3. Find the `a2ui-project/labs` git remote by inspecting `git remote -v` URLs for `github.com[:/]a2ui-project/labs(\.git)?$`. If no local remote matches, use the read-only URL `https://github.com/a2ui-project/labs.git`.

4. Clean up stale worktree metadata, fetch the PR head and base commit, and create a detached temporary worktree:

   ```bash
   git -C "$PRIMARY_ROOT" worktree prune
   git -C "$PRIMARY_ROOT" fetch "$LABS_REMOTE" "refs/pull/<num>/head"
   PR_HEAD_OID="$(git -C "$PRIMARY_ROOT" rev-parse FETCH_HEAD)"

   if git -C "$PRIMARY_ROOT" fetch "$LABS_REMOTE" "<baseRefOid>"; then
     BASE_REF="<baseRefOid>"
   else
     git -C "$PRIMARY_ROOT" fetch "$LABS_REMOTE" "<baseRefName>"
     BASE_REF="$(git -C "$PRIMARY_ROOT" rev-parse FETCH_HEAD)"
   fi

   TMP_WT="$(mktemp -d /tmp/labs-review-pr-<num>-XXXXXX)"
   git -C "$PRIMARY_ROOT" worktree add --detach "$TMP_WT" "$PR_HEAD_OID"
   ```

5. Do not initialize or update `third_party/a2ui` inside `$TMP_WT`.

### Self-Check mode setup

Run directly against the current repository working tree (`.`). Do not create a temporary worktree and never post to GitHub. To dry-run the static checker on an already committed project directory instead of a branch diff, pass `--path <subdir>` (for example, `--path samples/travel-a2ui`).

## Stage 1: Static preflight and hygiene

Run `check_labs.py` from the trusted primary checkout. It uses only the Python 3 standard library, confines reads to `--root` without following escaping symlinks, and never executes PR code.

In PR Review mode:

```bash
python3 "$PRIMARY_ROOT/.agents/skills/labs-review/scripts/check_labs.py" \
  --mode pr --phase all --root "$TMP_WT" --base "$BASE_REF" --json
```

In Self-Check mode:

```bash
python3 .agents/skills/labs-review/scripts/check_labs.py \
  --mode self --phase all --root . --include-working-tree --json
```

### Canonical v1 check registry

| Check ID                   | Phase       | Severity   | On finding | `--all-files`         |
| :------------------------- | :---------- | :--------- | :--------- | :-------------------- |
| `preflight.install_hooks`  | `preflight` | `blocker`  | `fail`     | no                    |
| `preflight.symlinks`       | `preflight` | `blocker`  | `fail`     | no                    |
| `preflight.repo_control`   | `preflight` | `blocker`  | `fail`     | no (`--mode pr` only) |
| `preflight.shell_hazards`  | `preflight` | `blocker`  | `fail`     | no                    |
| `preflight.audit_required` | `preflight` | `advisory` | `warn`     | no                    |
| `hygiene.secrets`          | `hygiene`   | `blocker`  | `fail`     | yes                   |
| `hygiene.repo_footprint`   | `hygiene`   | `blocker`  | `fail`     | no                    |
| `hygiene.apache_headers`   | `hygiene`   | `advisory` | `warn`     | yes                   |
| `hygiene.dep_licenses`     | `hygiene`   | `advisory` | `warn`     | yes                   |
| `hygiene.readme_metadata`  | `hygiene`   | `advisory` | `warn`     | no                    |

What each check covers:

1. `preflight.install_hooks` flags `package.json` lifecycle scripts (`preinstall`, `install`, `postinstall`, `prepare`) and package manager configs (`.npmrc`, `uv.toml`, `pip.conf`). It flags Yarn hooks (`.yarnrc.yml` `yarnPath` or `plugins`, `.yarn/releases/*`, `.yarn/plugins/*`, `.yarn/patches/*`, `yarn.config.*`) and `setup.py` or `pyproject.toml` build hooks (`cmdclass`, `backend-path`, `subprocess`, or non-standard `build-backend`). It also flags `build.rs`, Dart `hook/build.dart`, and VCS, URL, or path dependencies in `pyproject.toml`, `requirements*`, or `pubspec.yaml`.
2. `preflight.symlinks` flags added or modified symlinks outside `.agents/skills/` or pointing outside `--root`.
3. `preflight.repo_control` flags any touched path under `scripts/` or `.agents/skills/` in `--mode pr`.
4. `preflight.shell_hazards` flags download-and-execute pipes (`curl` or `wget` piped to a shell, ignoring Markdown fenced code blocks) and base64 or `eval` obfuscation. It also flags writes to home or system paths and reads of credential paths (`~/.ssh`, `~/.aws`, `~/.env`, `~/.config/gh`).
5. `preflight.audit_required` flags standard executable files for Stage 2 manual review: `conftest.py`, `Package.swift`, `Makefile`, `justfile`, `gradlew`, `build.gradle.kts`, and newly added `pubspec.yaml` dependencies.
6. `hygiene.secrets` flags known API key prefixes and committed `.env` files (excluding `.env.example` and `.env.template`). It also flags private registries (`us-python.pkg.dev` and internal package URLs) and internal corporate hostnames or paths.
7. `hygiene.repo_footprint` checks that touched paths stay inside one project directory (`samples/<project>/`, `plugin/<project>/`, or `craft/`, optionally plus `README.md`, `samples/README.md`, `plugin/README.md`, or `AGENTS.md`). Repository infrastructure paths (`scripts/`, `.github/`, `.agents/`, `.gemini/`, root docs) are also allowed. It flags cross-project edits, `third_party/a2ui` edits, committed `node_modules/` or build directories, and files over `--max-file-mb` (default 5 MB).
8. `hygiene.apache_headers` checks added source files for Apache 2.0 headers using ignore globs synced with `scripts/fix_licenses.py`.
9. `hygiene.dep_licenses` checks manifest and lockfile license fields for copyleft (`GPL`, `AGPL`, `SSPL`), missing, or proprietary licenses while exempting `"private": true` workspace packages.
10. `hygiene.readme_metadata` checks that changed project directories have a `README.md` with an A2UI version and setup commands. It also checks for Terms of Service links when known external APIs appear in code.

### Interpreting `check_labs.py` output

Inspect `status`, `safe_to_execute`, `checks`, and the exit code:

1. If `status` is `"empty"`, zero files matched the diff or path filter. Report the empty diff and stop.
2. `safe_to_execute` is tri-state:
   - `true` means all required `preflight` blocker checks for the active `--mode` ran and passed.
   - `false` means one or more `preflight` blocker checks failed.
   - `null` means preflight did not run (for example, `--phase hygiene` or a `--checks` subset that omits preflight).
3. Exit code `0` means no executed check returned `fail` and `safe_to_execute` is not `false`. Exit code `1` means at least one check failed or `safe_to_execute` is `false`. Exit code `2` means invalid arguments or a git error.

## Stage 2: Mandatory static security audit

Complete this static read-only audit before running any local install, build, formatter, or test command.

1. Read every file reported under `preflight.audit_required` in Stage 1.
2. Read all diffed manifests and lockfile additions (`package.json`, `pyproject.toml`, `requirements*`, `pubspec.yaml`, `Package.swift`, `build.gradle.kts`), build configs, shell scripts, test entrypoints, and source modules imported by tests.
3. Check for LLM-to-UI and agent safety hazards:
   - Unsanitized HTML, script, or `javascript:` URL injection when rendering LLM-generated A2UI surfaces.
   - Arbitrary shell commands, `eval`, or code execution driven by model output.
   - Local development servers bound to `0.0.0.0` or non-`localhost` interfaces by default.
   - Hidden network calls, credential reads, or writes outside the workspace during import or test startup.
4. Apply the execution gate: if `safe_to_execute !== true` or this audit finds any security blocker, mark Stage 2 as `FAIL`, set `local_run = skipped_unsafe`, and skip Stage 4. Still run Stage 3 and Stage 5 so the reviewer receives a complete static report.

## Stage 3: Labs-calibrated semantic review

Review the diff against Tier 2 of [REVIEW_GUIDELINES.md](../../../REVIEW_GUIDELINES.md). Suppress minor style nits, naming bikesheds, and main-repo rigor that does not apply to `labs`.

1. Inspect code changes for real logic bugs: runtime crashes, broken error paths, dead code, and broken imports. Also check whether README commands match the project files.
2. Check A2UI usage against `$PRIMARY_ROOT/third_party/a2ui/specification/`: valid surface lifecycle, catalog and component schema conformance, and data binding. Check that projects depend on published A2UI SDKs rather than vendored forks unless the project explicitly prototypes a protocol extension.
3. Check offline tests to see that they exercise real behavior without live LLM API keys or external network calls, rather than empty stubs.
4. Check size and complexity so the project stays proportionate to what it demonstrates without unnecessary boilerplate.
5. For new projects only: check `samples/`, `plugin/`, and `craft/` (plus their `README.md` indexes) to find the closest existing project, if any, and note how this new project overlaps or differs. Skip overlap checks for fixes and updates to existing projects.

## Stage 4: Best-effort non-blocking local run

Run Stage 4 only when Stage 2 passed with zero security blockers and Stage 1 returned `safe_to_execute === true`.

### PR Review mode execution

1. Run only non-blocking install, build, and offline unit-test commands inside `$TMP_WT` (from the project README or `scripts/find_test_projects.py`). Never start foreground dev servers or interactive launchers (such as `quickstart.sh`, `npm run dev`, or `flutter run`).
2. Enforce a `180s` timeout per command, killing the entire process group if a command times out (for example, `timeout -k 5 180s ...` or a process-group timeout in Python).
3. Create a clean temporary `HOME` and scrub the subprocess environment with `env -i`:

   ```bash
   TMP_HOME="$(mktemp -d /tmp/labs-review-home-XXXXXX)"
   env -i \
     PATH="$PATH" \
     HOME="$TMP_HOME" \
     ${TMPDIR:+TMPDIR="$TMPDIR"} \
     ${COREPACK_HOME:+COREPACK_HOME="$COREPACK_HOME"} \
     COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
     ${SSL_CERT_FILE:+SSL_CERT_FILE="$SSL_CERT_FILE"} \
     ${SSL_CERT_DIR:+SSL_CERT_DIR="$SSL_CERT_DIR"} \
     ${REQUESTS_CA_BUNDLE:+REQUESTS_CA_BUNDLE="$REQUESTS_CA_BUNDLE"} \
     ${NODE_EXTRA_CA_CERTS:+NODE_EXTRA_CA_CERTS="$NODE_EXTRA_CA_CERTS"} \
     ${HTTP_PROXY:+HTTP_PROXY="$HTTP_PROXY"} \
     ${HTTPS_PROXY:+HTTPS_PROXY="$HTTPS_PROXY"} \
     ${NO_PROXY:+NO_PROXY="$NO_PROXY"} \
     ${http_proxy:+http_proxy="$http_proxy"} \
     ${https_proxy:+https_proxy="$https_proxy"} \
     ${no_proxy:+no_proxy="$no_proxy"} \
     npm_config_ignore_scripts=true \
     YARN_ENABLE_SCRIPTS=false \
     UV_NO_BUILD=1 \
     PIP_ONLY_BINARY=:all: \
     <command>
   ```

4. If the PR adds new dependencies to any `pubspec.yaml`, skip `flutter pub get` and `dart test`. Dart has no `--ignore-scripts` flag to block transitive `hook/build.dart` hooks. Record the Dart run as `skipped` and rely on `presubmit-test.yml` CI plus Stage 2 review.
5. Skip any project step that needs missing live LLM API keys. Do not fail Stage 4 for missing keys; note the gap for Stage 5 human question 3.
6. Record command exit codes, test counts, and any setup friction found in the README instructions.

### PR Review mode cleanup

Run cleanup unconditionally after Stage 4 finishes, fails, or is skipped:

```bash
git -C "$PRIMARY_ROOT" worktree remove --force "$TMP_WT"
git -C "$PRIMARY_ROOT" worktree prune
[ -n "${TMP_HOME:-}" ] && rm -rf "$TMP_HOME"
```

### Self-Check mode execution

1. Run the affected project's offline unit tests in the local checkout with a `180s` per-command timeout, skipping steps that require live API keys.
2. Run optional local license and format checks only after checking that their prerequisites exist:
   - Before running `./scripts/fix_licenses.py --check`, check that `third_party/a2ui/scripts/fix_licenses.py` exists and `command -v addlicense` succeeds. If either is missing, mark this check `"skipped"` with a hint to initialize `third_party/a2ui` (`git submodule update --init --remote`) or install `addlicense`.
   - Before running `./scripts/fix_format.sh --check`, check that `third_party/a2ui/.prettierrc` exists, `command -v npx` succeeds, and (when Python files are present) `command -v uv` succeeds. If any prerequisite is missing, mark this check `"skipped"` with a hint to initialize the submodule or install the missing tool.

## Stage 5: Output and handoff

Emit a compact Pass/Warn/Fail scorecard summarizing every stage:

| Check                                                   | Status                                          | Notes                                                       |
| :------------------------------------------------------ | :---------------------------------------------- | :---------------------------------------------------------- |
| Stage 1: Preflight (`safe_to_execute`)                  | PASS / FAIL / SKIPPED                           | Summary of `preflight.*` checks                             |
| Stage 1: Hygiene (secrets, footprint, licenses, README) | PASS / WARN / FAIL                              | Summary of `hygiene.*` checks                               |
| CI / Local format and license checks                    | PASS / WARN / FAIL / SKIPPED                    | `gh pr checks` in PR mode; local scripts in Self-Check mode |
| Stage 2: Static security audit                          | PASS / FAIL                                     | Audited files and LLM-to-UI safety notes                    |
| Stage 3: Semantic review                                | PASS / WARN / FAIL                              | Bugs, A2UI spec alignment, offline tests, complexity        |
| Stage 4: Local run                                      | PASS / WARN / FAIL / SKIPPED / `skipped_unsafe` | Offline test results and setup friction                     |

### PR Review mode handoff

1. Provide pre-drafted GitHub review comments for `FAIL` items only. State the defect, file path, line number, and fix clearly in a few sentences. Do not draft comments for advisory `WARN` items unless the user asks for them.
2. Ask the human reviewer only the questions from Tier 3 of [REVIEW_GUIDELINES.md](../../../REVIEW_GUIDELINES.md) that apply to the change:
   - For all PRs:
     1. A2UI example quality (when A2UI code changed): ask whether any new or modified A2UI patterns are ones maintainers want developers to copy.
     2. Final verdict: ask whether to approve, request changes on the listed blockers, or close as out of scope.
   - Additionally, for new projects only: 3. Value and uniqueness: state the closest existing project in `a2ui-labs` (or note none) and ask whether this new project adds distinct value aligned with A2UI's open, model-agnostic goals. 4. Live or visual proof: ask whether the PR's screenshots, recordings, or terminal output adequately demonstrate interactive or live-API behavior.
3. Stop and wait for the human to approve or edit the verdict and comment text. Only after explicit human approval, post the batched review with `gh pr review`.

### Self-Check mode handoff

1. Output the scorecard followed by a prioritized fix list separated into Blockers (fix before opening a PR) and Advisory Warnings (worth addressing, not blocking).
2. Include exact file paths, line numbers, and local commands to re-run each check.
3. Do not post anything to GitHub.
