# A2UI Labs agent guide

This repository holds starter projects, samples, and tools for [A2UI](https://a2ui.org).
Each top-level folder is a separate area or project:

1. `plugin/`: Gen UI plugins for coding agents:
   - `plugin/sideshow/`: Sideshow, the A2UI viewer plugin and `sideshow` skill (`README.md`).
   - `plugin/a2ui-genui/`: the `a2ui-genui` skill, its evals and fixtures (`README.md`).
2. `craft/`: Craft, an experimental client-side template system for A2UI (`README.md`).
3. `samples/`: runnable samples and starter projects, each in its own folder with a `README.md`:
   - `samples/typescript-starter/`: the TypeScript starter project. Read its own
     `AGENTS.md` before working in it.
   - `samples/flutter-starter/`: the Flutter starter project.

## The A2UI submodule

The latest `main` of the [A2UI repository](https://github.com/a2ui-project/a2ui)
is a git submodule at `third_party/a2ui`. The formatter settings, the license
script, the CI setup actions, and the agent skills come from it. Fetch or
update it before running the scripts below:

```bash
git submodule update --init --remote
```

Don't edit files under `third_party/`. Propose changes to them in the A2UI
repository.

## Skills

Before a task, read the skill in `.agents/skills/` that matches it:

1. For reviewing a `labs` pull request or running a pre-PR self-check against [REVIEW_GUIDELINES.md](REVIEW_GUIDELINES.md): `labs-review` (repo-local).
2. For writing or reviewing code: `coding-principles`.
3. For preparing or reviewing a pull request: `pr-hygiene`.
4. For READMEs, documentation, and PR descriptions: `natural-writing`.
5. For writing or reviewing tests: `a2ui-test-quality-check`.

Repo-local skills (such as `labs-review`) live directly in `.agents/skills/` alongside symlinks from `third_party/a2ui/.agents/skills/`, whose examples may refer to A2UI's folders.

## Checks

Run these from the repository root before sending a pull request:

```bash
./scripts/fix_format.sh       # Formats every language; --check only checks.
./scripts/fix_licenses.py     # Adds license headers; --check only checks.
```

CI runs both with `--check`, and runs the tests of every project it finds with
`scripts/find_test_projects.py`.
