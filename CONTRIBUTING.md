# Contributing to A2UI Labs

General contribution requirements (CLA, code of conduct, and coding style) follow the [A2UI contributing guide](https://github.com/a2ui-project/a2ui/blob/main/CONTRIBUTING.md).

Because A2UI Labs hosts demos, experiments, starter projects, and plugins rather than production SDKs, pull requests are reviewed against our lighter [REVIEW_GUIDELINES.md](REVIEW_GUIDELINES.md).

Before opening a pull request:

1. Check formatting and license headers:
   ```bash
   ./scripts/fix_format.sh --check
   python3 ./scripts/fix_licenses.py --check
   ```
2. Run the [`labs-review`](.agents/skills/labs-review/SKILL.md) skill in Self-Check mode (or `python3 .agents/skills/labs-review/scripts/check_labs.py --mode self --include-working-tree --json`) and verify that unit tests pass offline without live API keys.
3. For new projects, include a screenshot, short recording, or terminal output in the PR description showing the project running end to end.
