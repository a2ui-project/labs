# A2UI Labs Review Guidelines

A2UI Labs holds demos, experiments, starter projects, and agent plugins for [A2UI](https://a2ui.org/). The review bar here is lighter than the main [a2ui](https://github.com/a2ui-project/a2ui) repository. We do not require main-repo test coverage targets, strict API design reviews, or blueprint compliance, and we skip minor style nits. We do enforce practical guardrails so projects stay safe, runnable, and worth copying.

Most pull requests are bug fixes or updates to existing projects. For those, reviews focus on security, correctness, tests, and repo hygiene without re-evaluating whether the project belongs in A2UI Labs. Additional checks for ecosystem fit, overlap, full README metadata, and proof-it-runs apply only when adding a **new project**.

## Tier 1: Automated Guardrails

Contributors should run these checks before requesting review (CI enforces formatting, license headers, and unit tests):

- Formatting and Apache 2.0 headers pass `./scripts/fix_format.sh --check` and `python3 ./scripts/fix_licenses.py --check`.
- No hardcoded API keys or tokens, no committed `.env` files (provide `.env.example` instead), no private package registries, and no internal corporate URLs or hostnames.
- Changes stay within one project folder (`samples/<project>/`, `plugin/<project>/`, or `craft/`), plus optional index doc updates (`README.md`, `samples/README.md`, `plugin/README.md`, `AGENTS.md`), or within repository infrastructure paths (`scripts/`, `.github/`, `.agents/`, `.gemini/`). Never edit `third_party/a2ui`, and do not commit build outputs, `node_modules/`, or oversized binaries.
- Dependencies and bundled assets are compatible with Apache 2.0 (avoid copyleft GPL/AGPL/SSPL packages or unattributed media).
- Code changes include or maintain basic unit or smoke tests that pass offline in CI (`presubmit-test.yml`) without live LLM API keys or external network calls.

### Project README Metadata (New Projects & Setup Changes)

When adding a new project (or changing setup steps or external dependencies in an existing one), make sure its `README.md` covers:

- What the project demonstrates and how it uses A2UI.
- Target A2UI protocol and SDK version (for example, `v1.0`).
- Prerequisites and exact commands to install dependencies, run tests, and start the project locally.
- Environment variables needed (with a `.env.example` file when keys are required).
- Terms of Service links for any optional external APIs (such as the Gemini API), consistent with the root [README.md](README.md).
- Maintenance status: whether the project is an actively maintained starter/plugin or a point-in-time experiment.

## Tier 2: Pre-Review Agent Check

Authors should run the [`labs-review`](.agents/skills/labs-review/SKILL.md) skill in Self-Check mode before requesting human review, and reviewers can run it in PR Review mode on incoming PRs:

- Audit manifests, install/build hooks, scripts, and test files statically before executing any untrusted PR code locally.
- Check agent and UI safety: no unsanitized HTML or URL injection from LLM-generated A2UI payloads, no arbitrary shell or code execution from model outputs, and local dev servers bound to `localhost` by default.
- Check for real logic bugs (runtime crashes, broken error paths, and dead code) while skipping minor style nits.
- Check A2UI best practices in changed code: valid surface lifecycle, catalog/component schema usage, data binding, and published SDK dependencies rather than vendored forks (unless the lab explicitly prototypes a protocol extension).
- Keep changes and new projects focused without unnecessary boilerplate or complexity.
- Check local runnability by running offline test commands (and README install steps for new projects or setup changes), noting any setup friction.
- For new projects only: identify the closest existing project in A2UI Labs, if any, so human reviewers can judge uniqueness quickly.

## Tier 3: Human Reviewer Decisions

Once Tiers 1 and 2 are clear, human reviewers focus only on judgment calls that fit the change:

For all pull requests:

1. If the change introduces or modifies A2UI patterns, are they ones we are comfortable having developers copy?
2. What is the verdict: approve, request changes on specific blockers, or close as out of scope?

Additionally, for new projects only:

3. Does this demonstrate something useful that aligns with A2UI's open, model-agnostic ecosystem and is not already covered by another labs project?
4. For interactive apps or demos requiring live API keys, does the PR include sufficient proof that it runs (screenshot, short recording, or terminal output)?
