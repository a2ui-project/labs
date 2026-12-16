# A2UI Labs style guide

## Introduction

This style guide describes the review bar for contributions to A2UI Labs.

## Review bar

A2UI Labs hosts demos, experiments, starter projects, and plugins rather than production SDKs. Review pull requests against [REVIEW_GUIDELINES.md](../REVIEW_GUIDELINES.md), skipping minor style nits and main-repo SDK rigor.

Focus review comments on:

1. Security and safety: hardcoded secrets, committed `.env` files, internal URLs or private registries, unsanitized HTML/URL injection in A2UI surfaces, unsafe shell/code execution from LLM outputs, and non-`localhost` default server bindings.
2. Real logic bugs and A2UI usage: runtime bugs, broken error paths, and incorrect A2UI surface lifecycle, catalog/component schema, or data-binding usage.
3. Offline tests: code changes should include basic unit or smoke tests that run offline without live API keys.
4. Runnable README: for new projects or setup/dependency changes, the project `README.md` lists target A2UI version, setup/run commands, `.env.example` (if keys are needed), and external API Terms of Service links.
5. Repo hygiene: changes stay self-contained, never modify `third_party/a2ui`, and follow the language formatter (`./scripts/fix_format.sh --check`) and Apache 2.0 header rules (`python3 ./scripts/fix_licenses.py --check`).
6. PR checklist: PR descriptions include the Pre-launch Checklist from [the PR template](../.github/PULL_REQUEST_TEMPLATE.md) (plus proof that the project runs for new projects).
