#!/usr/bin/env python3
# Copyright 2024 Google LLC
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     https://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

"""Strictly static preflight and hygiene checker for a2ui-labs."""

from __future__ import annotations

import argparse
from collections.abc import Callable, Iterator
from dataclasses import asdict, dataclass
import fnmatch
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tomllib

SCHEMA_VERSION = "1"
DEFAULT_MAX_FILE_MB = 5.0
MAX_TEXT_READ_BYTES = 2 * 1024 * 1024

ALLOWED_BUILD_BACKENDS = frozenset({
    "flit_core.buildapi",
    "hatchling.build",
    "pdm.backend",
    "poetry.core.masonry.api",
    "setuptools.build_meta",
    "uv_build",
})

INDEX_DOCS = frozenset({
    "AGENTS.md",
    "README.md",
    "plugin/README.md",
    "samples/README.md",
})

REPO_INFRA_PREFIXES = (
    ".agents/",
    ".gemini/",
    ".github/",
    "scripts/",
)

ALLOWED_ROOT_FILES = frozenset({
    ".editorconfig",
    ".gitattributes",
    ".gitignore",
    ".gitmodules",
    ".prettierignore",
    ".prettierrc",
    "AGENTS.md",
    "CONTRIBUTING.md",
    "LICENSE",
    "README.md",
    "REVIEW_GUIDELINES.md",
})

BLOCKED_BUILD_DIRS = frozenset({
    ".dart_tool",
    ".next",
    ".pytest_cache",
    ".venv",
    ".wireit",
    "__pycache__",
    "build",
    "dist",
    "node_modules",
    "target",
    "venv",
})

PACKAGE_JSON_HOOK_KEYS = frozenset({
    "install",
    "postinstall",
    "preinstall",
    "prepare",
})

BLOCKED_HOOK_FILENAMES = frozenset({
    ".npmrc",
    "build.rs",
    "pip.conf",
    "uv.toml",
})

BLOCKED_YARN_DIRS = (
    ".yarn/patches/",
    ".yarn/plugins/",
    ".yarn/releases/",
)

AUDIT_REQUIRED_BASENAMES = frozenset({
    "GNUmakefile",
    "Justfile",
    "Makefile",
    "Package.swift",
    "build.gradle.kts",
    "conftest.py",
    "gradlew",
    "justfile",
})

ALLOWED_ENV_SUFFIXES = (
    ".defaults",
    ".example",
    ".sample",
    ".schema",
    ".template",
)

# Static ignore globs synchronized with third_party/a2ui/scripts/fix_licenses.py
# and scripts/fix_licenses.py (verified by AST parity unit tests).
A2UI_LICENSE_IGNORE_PATTERNS: tuple[str, ...] = (
    "LICENSE",
    ".yarn/**",
    "**/pnpm-lock.yaml",
    "**/package-lock.json",
    "**/yarn.lock",
    "**/pubspec.lock",
    "**/uv.lock",
    "**/.venv/**",
    "**/node_modules/**",
    "**/build/**",
    "**/dist/**",
    "**/.wireit/**",
    "**/.next/**",
    "**/.playwright/**",
    "**/next-env.d.ts",
    "**/.dart_tool/**",
    "**/generated/**",
    "**/third_party/**",
    "eval/bin/transcrypt",
    "eval/datasets/*.yaml",
)

LABS_LICENSE_IGNORE_PATTERNS: tuple[str, ...] = (
    "**/.yarn/**",
    "**/mocks/**",
    "craft/packages/*/lib/src/rfw/**",
    "craft/packages/*/test/rfw/**",
)

APACHE_HEADER_IGNORE_PATTERNS: tuple[str, ...] = (
    A2UI_LICENSE_IGNORE_PATTERNS + LABS_LICENSE_IGNORE_PATTERNS
)

HEADER_REQUIRED_EXTENSIONS = frozenset({
    ".bash",
    ".c",
    ".cc",
    ".cjs",
    ".cpp",
    ".cs",
    ".css",
    ".cts",
    ".dart",
    ".go",
    ".gradle",
    ".h",
    ".hpp",
    ".htm",
    ".html",
    ".java",
    ".js",
    ".jsx",
    ".kt",
    ".kts",
    ".less",
    ".mjs",
    ".mts",
    ".pl",
    ".proto",
    ".py",
    ".pyi",
    ".rb",
    ".rs",
    ".scss",
    ".sh",
    ".sql",
    ".swift",
    ".tf",
    ".ts",
    ".tsx",
    ".xml",
    ".yaml",
    ".yml",
    ".zsh",
})

HEADER_REQUIRED_FILENAMES = frozenset({
    "Dockerfile",
    "Makefile",
})

MARKDOWN_EXTENSIONS = frozenset({".md", ".mdx"})
PROSE_EXTENSIONS = frozenset({".md", ".mdx", ".rst", ".txt"})

# Patterns constructed to avoid matching this file when scanning itself.
_PIPE_SHELL_RE = re.compile(
    r"\b(?:cu" + r"rl|wg" + r"et)\b[^|\n]*\|\s*(?:ba" + r"sh|sh|zsh|dash)\b",
    re.IGNORECASE,
)
_BASE64_EXEC_RE = re.compile(
    r"(?:base"
    + r"64\s+(?:-d|--decode)[^|\n]*\|\s*(?:ba"
    + r"sh|sh|python3?|node)"
    + r"|ev"
    + r"al\s+[\"'`]*\$\(\s*(?:cu"
    + r"rl|wg"
    + r"et|base"
    + r"64)\b"
    + r"|(?:ex"
    + r"ec|ev"
    + r"al)\s*\(\s*base"
    + r"64\.b64decode\b)",
    re.IGNORECASE,
)
_SYSTEM_WRITE_RE = re.compile(
    r"(?:>>?\s*|tee\s+(?:-a\s+)?|cp\s+\S+\s+|mv\s+\S+\s+)"
    r"(?:~|\$HOME|\$\{HOME\}|/etc/|/usr/local/bin/)",
)
_CREDENTIAL_PATH_RE = re.compile(
    r"(?:~|\$HOME|\$\{HOME\})/(?:\.s"
    + r"sh|\.a"
    + r"ws|\.e"
    + r"nv(?![.\w-])|\.config/g"
    + r"h)\b"
)
_YARNRC_HOOK_RE = re.compile(r"^\s*(yarnPath|plugins)\s*:")
_SETUP_PY_HOOK_RE = re.compile(r"\b(cmdclass|subprocess|os\.system|os\.popen)\b")
_PEP508_DIRECT_RE = re.compile(
    r"@\s*(?:git\+|hg\+|svn\+|bzr\+|https?://|file:)",
    re.IGNORECASE,
)
_REQ_DIRECT_RE = re.compile(
    r"^(?:-e\b|--editable\b|--index-url\b|--extra-index-url\b|--find-links\b"
    r"|git\+|hg\+|svn\+|bzr\+|https?://|file:|/|\.\.?/)"
    r"|\s@\s*(?:git\+|hg\+|svn\+|bzr\+|https?://|file:)",
    re.IGNORECASE,
)

_SECRET_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "Google API key",
        re.compile(r"\bAI" + r"za[0-9A-Za-z_-]{35}\b"),
    ),
    (
        "OpenAI/Anthropic API key",
        re.compile(
            r"(?<![A-Za-z0-9_-])sk-(?:proj-|svcacct-|ant-api\d+-|live-|test-)"
            r"[A-Za-z0-9_-]{20,}\b"
        ),
    ),
    (
        "Classic secret key",
        re.compile(r"(?<![A-Za-z0-9_-])sk-[A-Za-z0-9]{24,}\b"),
    ),
    (
        "GitHub token",
        re.compile(
            r"\b(?:gh" + r"p|gh" + r"o|gh" + r"u|gh" + r"s|gh" + r"r)_[A-Za-z0-9]{36}\b"
        ),
    ),
    (
        "GitHub fine-grained token",
        re.compile(r"\bgithub_" + r"pat_[A-Za-z0-9_]{22,}\b"),
    ),
    (
        "AWS access key ID",
        re.compile(r"(?<![A-Z0-9])(?:AK" + r"IA|AS" + r"IA)[0-9A-Z]{16}(?![A-Z0-9])"),
    ),
    (
        "Slack token",
        re.compile(r"\bxo" + r"x[baprs]-[0-9A-Za-z-]{10,}\b"),
    ),
    (
        "Private key block",
        re.compile(
            r"-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE" + r" KEY-----"
        ),
    ),
)

_PRIVATE_REGISTRY_RE = re.compile(
    r"(?:us-py"
    + r"thon\.pkg\.dev"
    + r"|[a-z0-9-]+-(?:py"
    + r"thon|npm|dart|pub)\.pkg\.dev"
    + r"|(?:pypi|npm|pub)\.co"
    + r"rp\.)",
    re.IGNORECASE,
)

_INTERNAL_HOST_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "Corporate Google hostname",
        re.compile(r"\.co" + r"rp\.google\.com\b", re.IGNORECASE),
    ),
    (
        "Internal Google source path",
        re.compile(r"(?<![A-Za-z0-9_/-])goo" + r"gle3/"),
    ),
    (
        "Internal shortlink",
        re.compile(
            r"(?:^|[\s(\[<\"'`])(?:https?://)?g" + r"o/[A-Za-z0-9][A-Za-z0-9_-]{1,}\b"
        ),
    ),
)

_PLACEHOLDER_MARKERS = (
    "DUMMY",
    "EXAMPLE",
    "FAKE",
    "PLACEHOLDER",
    "REDACT",
    "SAMPLE",
    "XXXX",
    "YOUR_",
)

_GENERATED_RE = re.compile(
    r"generated.*(file|code)|auto-generated",
    re.IGNORECASE,
)
_GOOGLE_YEAR_RE = re.compile(
    r"Copyright\s+(?!\b2024\s+Google LLC\b)(?:[\d\s,-]+)\s+Google LLC"
)
_HTTP_APACHE_RE = re.compile(r"http:" + r"//www\.apache\.org/licenses")
_C_COMMENT_BLOCK_RE = re.compile(r"^\s*/\*.*?\*/\s*\n?", re.DOTALL)
_LINE_COMMENT_BLOCK_RE = re.compile(
    r"^(?:\s*(?:#|//).*?\n)*"
    r"\s*(?:#|//)\s*Copyright\s+(?:\(c\)|©|\u00a9)?\s*(?:\d{4}|\d{4}-\d{4}).*?\n"
    r"(?:\s*(?:#|//).*?\n)*\s*",
    re.IGNORECASE,
)

_COPYLEFT_RE = re.compile(
    r"(?<![A-Za-z])(?:AGPL|GPL|SSPL)(?:[-v.\d]|$|\s|\)|;)",
    re.IGNORECASE,
)
_PROPRIETARY_RE = re.compile(
    r"\b(?:UNLICENSED|PROPRIETARY|COMMERCIAL|SEE LICENSE IN|ALL RIGHTS RESERVED)\b",
    re.IGNORECASE,
)

_A2UI_VERSION_RE = re.compile(
    r"\bv(?:0\.[89](?:\.\d+)?|[1-9]\d*\.\d+(?:\.\d+)?)\b",
    re.IGNORECASE,
)
_README_COMMAND_RE = re.compile(
    r"(?:```|\b(?:npm|yarn|pnpm|uv|pip|python3?|flutter|dart|swift|cargo|docker)\s+"
    r"|\./(?:gradlew|scripts/))",
    re.IGNORECASE,
)
_README_TOS_RE = re.compile(
    r"(?:terms of service|terms of use|/terms\b|policies/terms)",
    re.IGNORECASE,
)

_EXTERNAL_API_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "Gemini API",
        re.compile(
            r"(?:google-genai|google\.genai|@google/genai"
            r"|generativelanguage\.googleapis\.com|GEMINI_API_KEY)"
        ),
    ),
    (
        "Google Maps API",
        re.compile(r"(?:maps\.googleapis\.com|GOOGLE_MAPS_API_KEY)"),
    ),
    (
        "OpenAI API",
        re.compile(r"(?:api\.openai\.com|OPENAI_API_KEY)"),
    ),
    (
        "Anthropic API",
        re.compile(r"(?:api\.anthropic\.com|ANTHROPIC_API_KEY)"),
    ),
)


class GitError(RuntimeError):
    """Raised when git commands fail or the root is not a git repository."""


class UsageError(ValueError):
    """Raised for invalid CLI arguments or option combinations."""


@dataclass(frozen=True)
class Finding:
    """Single finding emitted by a static check."""

    path: str
    line: int | None
    message: str
    snippet: str = ""


@dataclass(frozen=True)
class CheckResult:
    """Result for one canonical check in the v1 Check Registry."""

    id: str
    phase: str
    status: str
    severity: str
    summary: str
    findings: list[Finding]


@dataclass(frozen=True)
class ScanContext:
    """Immutable inputs shared across all check functions."""

    root: Path
    root_resolved: Path
    mode: str
    base_ref: str | None
    touched_paths: list[str]
    existing_paths: list[str]
    affected_projects: list[str]
    max_file_mb: float


@dataclass(frozen=True)
class CheckSpec:
    """Metadata and runner for one canonical v1 check."""

    id: str
    phase: str
    severity: str
    all_files_eligible: bool
    pr_only: bool
    pass_summary: str
    fail_summary: str
    runner: Callable[[ScanContext], list[Finding]]


# ---------------------------------------------------------------------------
# Git & path collection
# ---------------------------------------------------------------------------


def _run_git(root: Path, args: list[str], *, check: bool = True) -> bytes:
    """Runs a read-only git command inside root and returns raw stdout bytes."""
    cmd = ["git", "-c", "core.quotepath=false", *args]
    try:
        proc = subprocess.run(
            cmd,
            cwd=root,
            capture_output=True,
            check=False,
        )
    except OSError as exc:
        raise GitError(f"Failed to execute git: {exc}") from exc
    if check and proc.returncode != 0:
        stderr = proc.stderr.decode("utf-8", errors="replace").strip()
        raise GitError(f"git {' '.join(args)} failed: {stderr}")
    return proc.stdout


def _ensure_git_repo(root: Path) -> None:
    """Validates that root is an existing directory inside a git work tree."""
    if not root.is_dir():
        raise GitError(f"Root directory does not exist: {root}")
    out = _run_git(root, ["rev-parse", "--is-inside-work-tree"])
    if out.decode("utf-8", errors="replace").strip() != "true":
        raise GitError(f"Not inside a git work tree: {root}")


def _git_ref_exists(root: Path, ref: str) -> bool:
    """Returns True when ref resolves to a commit in root."""
    proc = subprocess.run(
        ["git", "rev-parse", "--verify", "--quiet", f"{ref}^{{commit}}"],
        cwd=root,
        capture_output=True,
        check=False,
    )
    return proc.returncode == 0


def _resolve_base_ref(root: Path, requested: str | None) -> str:
    """Resolves an explicit --base ref or falls back to upstream/origin/main."""
    if requested is not None:
        if not _git_ref_exists(root, requested):
            raise GitError(f"Base ref does not resolve to a commit: {requested}")
        return requested
    for candidate in ("upstream/main", "origin/main", "main"):
        if _git_ref_exists(root, candidate):
            return candidate
    raise GitError(
        "Could not resolve default base ref (tried upstream/main, origin/main,"
        " main). Pass --base <ref>."
    )


def _parse_name_status_z(raw: bytes) -> tuple[list[str], list[str]]:
    """Parses git diff -z --no-renames --name-status into touched and non-D."""
    tokens = [t.decode("utf-8", errors="surrogateescape") for t in raw.split(b"\0")]
    touched: list[str] = []
    non_deleted: list[str] = []
    idx = 0
    while idx + 1 < len(tokens):
        status = tokens[idx]
        if not status:
            idx += 1
            continue
        rel_path = tokens[idx + 1]
        touched.append(rel_path)
        if not status.startswith("D"):
            non_deleted.append(rel_path)
        idx += 2
    return touched, non_deleted


def _parse_nul_paths(raw: bytes) -> list[str]:
    """Parses NUL-delimited path output from git ls-files -z."""
    return [
        part.decode("utf-8", errors="surrogateescape")
        for part in raw.split(b"\0")
        if part
    ]


def _is_third_party_path(rel_path: str) -> bool:
    """Returns True if rel_path is inside third_party/."""
    return rel_path == "third_party" or rel_path.startswith("third_party/")


def _normalize_subdir(root: Path, subdir: str) -> str:
    """Validates and normalizes a --path subdir relative to root."""
    raw_path = Path(subdir)
    if raw_path.is_absolute():
        raise UsageError(f"--path must be relative to --root: {subdir}")
    if ".." in raw_path.parts:
        raise UsageError(f"--path must not traverse above --root: {subdir}")
    normalized = raw_path.as_posix().strip("/")
    if not normalized or normalized == ".":
        raise UsageError(f"--path must name a non-empty subdirectory: {subdir}")
    target = root / normalized
    if not os.path.lexists(target):
        raise UsageError(f"--path does not exist under --root: {normalized}")
    return normalized


def _dedupe_sorted(paths: list[str]) -> list[str]:
    """Returns sorted unique path strings."""
    return sorted(set(paths))


def _filter_lexisting(root: Path, paths: list[str]) -> list[str]:
    """Keeps paths that exist on disk via lexists (preserving symlinks)."""
    return [p for p in paths if os.path.lexists(root / p)]


def collect_paths(
    root: Path,
    base_ref: str | None,
    include_working_tree: bool,
    all_files: bool,
    subdir: str | None,
) -> tuple[str | None, list[str], list[str]]:
    """Returns (resolved_base_ref, touched_paths, existing_paths)."""
    _ensure_git_repo(root)

    if all_files:
        raw = _run_git(root, ["ls-files", "-z", "--cached"])
        paths = [p for p in _parse_nul_paths(raw) if not _is_third_party_path(p)]
        touched = _dedupe_sorted(paths)
        return None, touched, _filter_lexisting(root, touched)

    if subdir is not None:
        clean_subdir = _normalize_subdir(root, subdir)
        raw = _run_git(root, ["ls-files", "-z", "--cached", "--", clean_subdir])
        paths = [p for p in _parse_nul_paths(raw) if not _is_third_party_path(p)]
        touched = _dedupe_sorted(paths)
        return None, touched, _filter_lexisting(root, touched)

    resolved_base = _resolve_base_ref(root, base_ref)
    if include_working_tree:
        merge_base = (
            _run_git(root, ["merge-base", resolved_base, "HEAD"])
            .decode("utf-8", errors="replace")
            .strip()
        )
        diff_raw = _run_git(
            root, ["diff", "-z", "--no-renames", "--name-status", merge_base]
        )
        touched_diff, non_deleted = _parse_name_status_z(diff_raw)
        untracked_raw = _run_git(
            root, ["ls-files", "-z", "--others", "--exclude-standard"]
        )
        untracked = _parse_nul_paths(untracked_raw)
        touched = _dedupe_sorted(touched_diff + untracked)
        existing = _filter_lexisting(root, _dedupe_sorted(non_deleted + untracked))
        return resolved_base, touched, existing

    diff_raw = _run_git(
        root,
        ["diff", "-z", "--no-renames", "--name-status", f"{resolved_base}...HEAD"],
    )
    touched_diff, non_deleted = _parse_name_status_z(diff_raw)
    touched = _dedupe_sorted(touched_diff)
    existing = _filter_lexisting(root, _dedupe_sorted(non_deleted))
    return resolved_base, touched, existing


# ---------------------------------------------------------------------------
# Symlink confinement & safe reading
# ---------------------------------------------------------------------------


def _has_symlink_component(root_resolved: Path, rel_path: str) -> bool:
    """Checks every component of rel_path under root_resolved for symlinks."""
    current = root_resolved
    for part in Path(rel_path).parts:
        if part in ("", "."):
            continue
        if part == "..":
            return True
        current = current / part
        if os.path.islink(current):
            return True
    return False


def resolve_safe_file(root_resolved: Path, rel_path: str) -> Path | None:
    """Returns a resolved regular file confined inside root_resolved, or None."""
    if _has_symlink_component(root_resolved, rel_path):
        return None
    candidate = root_resolved / rel_path
    if os.path.islink(candidate):
        return None
    try:
        resolved = candidate.resolve(strict=True)
    except OSError:
        return None
    if not resolved.is_relative_to(root_resolved):
        return None
    if not resolved.is_file():
        return None
    return resolved


def _read_text_safe(
    root_resolved: Path,
    rel_path: str,
    max_bytes: int = MAX_TEXT_READ_BYTES,
) -> str | None:
    """Reads a confined non-binary UTF-8 text file, or returns None."""
    safe_path = resolve_safe_file(root_resolved, rel_path)
    if safe_path is None:
        return None
    try:
        if safe_path.stat().st_size > max_bytes:
            return None
        raw = safe_path.read_bytes()
    except OSError:
        return None
    if b"\x00" in raw[:8192]:
        return None
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        return None


def _update_fence_state(
    line: str, fence_char: str | None, fence_len: int
) -> tuple[bool, str | None, int]:
    """Updates Markdown fence state; returns (is_fence_line, char, length)."""
    fence_match = re.match(r"^(`{3,}|~{3,})", line.lstrip())
    if not fence_match:
        return False, fence_char, fence_len
    marker = fence_match.group(1)
    if fence_char is None:
        return True, marker[0], len(marker)
    if marker[0] == fence_char and len(marker) >= fence_len:
        return True, None, 0
    return False, fence_char, fence_len


def _iter_non_fenced_lines(
    text: str, *, is_markdown: bool
) -> Iterator[tuple[int, str]]:
    """Yields (1-based line_no, line), skipping Markdown fenced code blocks."""
    fence_char: str | None = None
    fence_len = 0
    for idx, line in enumerate(text.splitlines(), start=1):
        if not is_markdown:
            yield idx, line
            continue
        is_fence, fence_char, fence_len = _update_fence_state(
            line, fence_char, fence_len
        )
        if not is_fence and fence_char is None:
            yield idx, line


def _classify_project(rel_path: str) -> str | None:
    """Returns the owning labs project folder for rel_path, or None."""
    parts = Path(rel_path).parts
    if not parts:
        return None
    if parts[0] == "craft":
        return "craft"
    if parts[0] in ("samples", "plugin") and len(parts) >= 3:
        return f"{parts[0]}/{parts[1]}"
    return None


def _affected_projects(touched_paths: list[str]) -> list[str]:
    """Returns sorted unique project directories touched by touched_paths."""
    projects = {
        proj
        for rel_path in touched_paths
        if (proj := _classify_project(rel_path)) is not None
    }
    return sorted(projects)


def _line_number_of_substring(text: str, needle: str) -> int | None:
    """Finds the 1-based line number of the first occurrence of needle."""
    for idx, line in enumerate(text.splitlines(), start=1):
        if needle in line:
            return idx
    return None


def _trim_snippet(line: str, limit: int = 120) -> str:
    """Returns a trimmed single-line snippet bounded to limit characters."""
    stripped = line.strip()
    if len(stripped) <= limit:
        return stripped
    return stripped[: limit - 3] + "..."


# ---------------------------------------------------------------------------
# Check 1: preflight.install_hooks
# ---------------------------------------------------------------------------


def _check_install_hook_path(rel_path: str) -> Finding | None:
    """Checks whether rel_path is a blocked install-hook or package-manager file."""
    basename = os.path.basename(rel_path)
    if basename in BLOCKED_HOOK_FILENAMES or basename.startswith("yarn.config."):
        return Finding(
            path=rel_path,
            line=None,
            message=f"Blocked package-manager or build-hook file: {basename}",
        )
    if rel_path == "hook/build.dart" or rel_path.endswith("/hook/build.dart"):
        return Finding(
            path=rel_path,
            line=None,
            message="Dart native build hook (hook/build.dart) is blocked.",
        )
    for marker in BLOCKED_YARN_DIRS:
        if rel_path.startswith(marker) or f"/{marker}" in rel_path:
            return Finding(
                path=rel_path,
                line=None,
                message=f"Vendored Yarn artifact under {marker} is blocked.",
            )
    return None


def _check_package_json_hooks(rel_path: str, text: str) -> list[Finding]:
    """Flags lifecycle install scripts in package.json."""
    try:
        data = json.loads(text)
    except json.JSONDecodeError as exc:
        return [
            Finding(path=rel_path, line=exc.lineno, message=f"Invalid JSON: {exc.msg}")
        ]
    if not isinstance(data, dict):
        return []
    scripts = data.get("scripts")
    if not isinstance(scripts, dict):
        return []
    findings: list[Finding] = []
    for key in sorted(PACKAGE_JSON_HOOK_KEYS):
        if key in scripts:
            line = _line_number_of_substring(text, f'"{key}"')
            findings.append(
                Finding(
                    path=rel_path,
                    line=line,
                    message=f"Blocked npm/yarn lifecycle hook '{key}' in package.json.",
                    snippet=_trim_snippet(f'"{key}": {scripts[key]!r}'),
                )
            )
    return findings


def _check_yarnrc_hooks(rel_path: str, text: str) -> list[Finding]:
    """Flags yarnPath or plugins directives in .yarnrc.yml."""
    findings: list[Finding] = []
    for idx, line in enumerate(text.splitlines(), start=1):
        stripped = line.strip()
        if stripped.startswith("#"):
            continue
        match = _YARNRC_HOOK_RE.match(line)
        if match:
            findings.append(
                Finding(
                    path=rel_path,
                    line=idx,
                    message=f"Blocked .yarnrc directive '{match.group(1)}'.",
                    snippet=_trim_snippet(line),
                )
            )
    return findings


def _check_setup_py_hooks(rel_path: str, text: str) -> list[Finding]:
    """Flags cmdclass or subprocess execution in setup.py."""
    findings: list[Finding] = []
    for idx, line in enumerate(text.splitlines(), start=1):
        stripped = line.strip()
        if stripped.startswith("#"):
            continue
        match = _SETUP_PY_HOOK_RE.search(line)
        if match:
            findings.append(
                Finding(
                    path=rel_path,
                    line=idx,
                    message=f"Risky setup.py construct '{match.group(1)}'.",
                    snippet=_trim_snippet(line),
                )
            )
    return findings


def _is_confined_project_path(
    ctx: ScanContext, manifest_rel: str, dep_path: str
) -> bool:
    """Returns True when a relative path dependency stays inside its project."""
    if not dep_path or os.path.isabs(dep_path) or dep_path.startswith("~"):
        return False
    manifest_dir = (ctx.root_resolved / manifest_rel).parent
    normalized = Path(os.path.normpath(str(manifest_dir / dep_path)))
    if not normalized.is_relative_to(ctx.root_resolved):
        return False
    project = _classify_project(manifest_rel)
    if project is None:
        return False
    project_root = (ctx.root_resolved / project).resolve()
    return normalized.is_relative_to(project_root)


def _str_list(value: object) -> list[str]:
    """Returns string elements from value if it is a list, else an empty list."""
    if not isinstance(value, list):
        return []
    return [item for item in value if isinstance(item, str)]


def _flatten_str_table(table: object) -> list[str]:
    """Flattens a mapping of group names to string lists."""
    if not isinstance(table, dict):
        return []
    result: list[str] = []
    for values in table.values():
        result.extend(_str_list(values))
    return result


def _collect_pyproject_dep_strings(data: dict[str, object]) -> list[str]:
    """Extracts PEP 508 dependency specifier strings from pyproject.toml."""
    deps: list[str] = []
    build_sys = data.get("build-system")
    if isinstance(build_sys, dict):
        deps.extend(_str_list(build_sys.get("requires")))
    project = data.get("project")
    if isinstance(project, dict):
        deps.extend(_str_list(project.get("dependencies")))
        deps.extend(_flatten_str_table(project.get("optional-dependencies")))
    deps.extend(_flatten_str_table(data.get("dependency-groups")))
    return deps


def _check_source_entry(
    ctx: ScanContext,
    rel_path: str,
    text: str,
    name: str,
    entry: object,
) -> list[Finding]:
    """Checks one uv/poetry source entry dict for VCS, URL, or escaping path."""
    if not isinstance(entry, dict):
        return []
    findings: list[Finding] = []
    for key in ("git", "url", "path"):
        if key not in entry:
            continue
        if key == "path" and _is_confined_project_path(ctx, rel_path, str(entry[key])):
            continue
        findings.append(
            Finding(
                path=rel_path,
                line=_line_number_of_substring(text, name),
                message=f"Blocked {key} dependency source for '{name}'.",
                snippet=_trim_snippet(f"{name} = {entry!r}"),
            )
        )
    return findings


def _extract_pyproject_source_tables(
    data: dict[str, object],
) -> list[dict[str, object]]:
    """Returns tool.uv.sources and tool.poetry.dependencies dicts if present."""
    tool = data.get("tool")
    if not isinstance(tool, dict):
        return []
    tables: list[dict[str, object]] = []
    uv = tool.get("uv")
    if isinstance(uv, dict) and isinstance(uv.get("sources"), dict):
        tables.append(uv["sources"])
    poetry = tool.get("poetry")
    if isinstance(poetry, dict) and isinstance(poetry.get("dependencies"), dict):
        tables.append(poetry["dependencies"])
    return tables


def _check_pyproject_source_tables(
    ctx: ScanContext, rel_path: str, data: dict[str, object], text: str
) -> list[Finding]:
    """Flags VCS, URL, or path entries in tool.uv.sources / tool.poetry."""
    findings: list[Finding] = []
    for table in _extract_pyproject_source_tables(data):
        for name, spec in table.items():
            entries = spec if isinstance(spec, list) else [spec]
            for entry in entries:
                findings.extend(
                    _check_source_entry(ctx, rel_path, text, str(name), entry)
                )
    return findings


def _check_pyproject_build_system(
    rel_path: str, data: dict[str, object], text: str
) -> list[Finding]:
    """Checks [build-system] for backend-path and non-allowlisted backends."""
    build_sys = data.get("build-system")
    if not isinstance(build_sys, dict):
        return []
    findings: list[Finding] = []
    if "backend-path" in build_sys:
        findings.append(
            Finding(
                path=rel_path,
                line=_line_number_of_substring(text, "backend-path"),
                message="Custom build-system.backend-path is blocked.",
            )
        )
    backend = build_sys.get("build-backend")
    if isinstance(backend, str) and backend not in ALLOWED_BUILD_BACKENDS:
        findings.append(
            Finding(
                path=rel_path,
                line=_line_number_of_substring(text, backend),
                message=f"Non-standard build-backend '{backend}' is not allowlisted.",
                snippet=_trim_snippet(f'build-backend = "{backend}"'),
            )
        )
    return findings


def _check_pyproject_hooks(ctx: ScanContext, rel_path: str, text: str) -> list[Finding]:
    """Flags custom build backends, backend-path, cmdclass, and VCS/URL/path deps."""
    try:
        data = tomllib.loads(text)
    except tomllib.TOMLDecodeError as exc:
        return [Finding(path=rel_path, line=None, message=f"Invalid TOML: {exc}")]

    findings = _check_pyproject_build_system(rel_path, data, text)
    for dep in _collect_pyproject_dep_strings(data):
        if _PEP508_DIRECT_RE.search(dep):
            findings.append(
                Finding(
                    path=rel_path,
                    line=_line_number_of_substring(text, dep),
                    message=(
                        "VCS, URL, or file dependency in pyproject.toml is blocked."
                    ),
                    snippet=_trim_snippet(dep),
                )
            )
    findings.extend(_check_pyproject_source_tables(ctx, rel_path, data, text))
    findings.extend(_check_setup_py_hooks(rel_path, text))
    return findings


def _check_requirements_hooks(rel_path: str, text: str) -> list[Finding]:
    """Flags VCS, URL, editable, path, or custom-index entries in requirements."""
    findings: list[Finding] = []
    for idx, line in enumerate(text.splitlines(), start=1):
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if _REQ_DIRECT_RE.search(stripped):
            findings.append(
                Finding(
                    path=rel_path,
                    line=idx,
                    message=(
                        "VCS, URL, editable, path, or index option in requirements"
                        " file."
                    ),
                    snippet=_trim_snippet(line),
                )
            )
    return findings


def _check_pubspec_hooks(ctx: ScanContext, rel_path: str, text: str) -> list[Finding]:
    """Flags git, custom hosted URL, or escaping path deps in pubspec.yaml."""
    findings: list[Finding] = []
    in_deps = False
    for idx, line in enumerate(text.splitlines(), start=1):
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        indent = len(line) - len(line.lstrip(" "))
        if indent == 0:
            in_deps = stripped in (
                "dependencies:",
                "dev_dependencies:",
                "dependency_overrides:",
            )
            continue
        if not in_deps or indent <= 2:
            continue
        if re.match(r"^(?:git|hosted)\s*:", stripped):
            findings.append(
                Finding(
                    path=rel_path,
                    line=idx,
                    message=(
                        "VCS or custom hosted dependency in pubspec.yaml is blocked."
                    ),
                    snippet=_trim_snippet(line),
                )
            )
        elif re.match(r"^path\s*:", stripped):
            dep_path = stripped.split(":", 1)[1].strip().strip("\"'")
            if not _is_confined_project_path(ctx, rel_path, dep_path):
                findings.append(
                    Finding(
                        path=rel_path,
                        line=idx,
                        message="External path dependency in pubspec.yaml is blocked.",
                        snippet=_trim_snippet(line),
                    )
                )
    return findings


def _check_install_hooks(ctx: ScanContext) -> list[Finding]:
    """Runs preflight.install_hooks across existing_paths."""
    findings: list[Finding] = []
    for rel_path in ctx.existing_paths:
        path_finding = _check_install_hook_path(rel_path)
        if path_finding is not None:
            findings.append(path_finding)
            continue
        basename = os.path.basename(rel_path)
        is_req = basename.startswith("requirements") and basename.endswith(
            (".txt", ".in", ".lock")
        )
        if (
            basename
            not in {
                "package.json",
                ".yarnrc.yml",
                ".yarnrc.yaml",
                "setup.py",
                "pyproject.toml",
                "pubspec.yaml",
            }
            and not is_req
        ):
            continue
        text = _read_text_safe(ctx.root_resolved, rel_path)
        if text is None:
            continue
        findings.extend(
            _dispatch_manifest_hook_check(ctx, rel_path, basename, is_req, text)
        )
    return findings


def _dispatch_manifest_hook_check(
    ctx: ScanContext,
    rel_path: str,
    basename: str,
    is_req: bool,
    text: str,
) -> list[Finding]:
    """Dispatches content-based install hook checks by manifest type."""
    if basename == "package.json":
        return _check_package_json_hooks(rel_path, text)
    if basename in (".yarnrc.yml", ".yarnrc.yaml"):
        return _check_yarnrc_hooks(rel_path, text)
    if basename == "setup.py":
        return _check_setup_py_hooks(rel_path, text)
    if basename == "pyproject.toml":
        return _check_pyproject_hooks(ctx, rel_path, text)
    if basename == "pubspec.yaml":
        return _check_pubspec_hooks(ctx, rel_path, text)
    if is_req:
        return _check_requirements_hooks(rel_path, text)
    return []


# ---------------------------------------------------------------------------
# Check 2: preflight.symlinks
# ---------------------------------------------------------------------------


def _inspect_symlink(root_resolved: Path, rel_path: str) -> Finding | None:
    """Inspects a path for symlinks without following or reading targets."""
    candidate = root_resolved / rel_path
    if not os.path.islink(candidate):
        if _has_symlink_component(root_resolved, rel_path):
            return Finding(
                path=rel_path,
                line=None,
                message="Path traverses a symlink directory component.",
            )
        return None

    try:
        raw_target = os.readlink(candidate)
    except OSError as exc:
        return Finding(
            path=rel_path,
            line=None,
            message=f"Could not read symlink target: {exc}",
        )

    if not rel_path.startswith(".agents/skills/"):
        return Finding(
            path=rel_path,
            line=None,
            message=(
                f"Symlink outside .agents/skills/ is blocked (target: {raw_target})."
            ),
            snippet=raw_target,
        )

    if os.path.isabs(raw_target):
        return Finding(
            path=rel_path,
            line=None,
            message=f"Absolute symlink target resolves outside repo root: {raw_target}",
            snippet=raw_target,
        )

    resolved_target = candidate.resolve(strict=False)
    if not resolved_target.is_relative_to(root_resolved):
        return Finding(
            path=rel_path,
            line=None,
            message=f"Symlink target resolves outside repo root: {raw_target}",
            snippet=raw_target,
        )
    return None


def _check_symlinks(ctx: ScanContext) -> list[Finding]:
    """Runs preflight.symlinks across existing_paths."""
    findings: list[Finding] = []
    for rel_path in ctx.existing_paths:
        finding = _inspect_symlink(ctx.root_resolved, rel_path)
        if finding is not None:
            findings.append(finding)
    return findings


# ---------------------------------------------------------------------------
# Check 3: preflight.repo_control
# ---------------------------------------------------------------------------


def _check_repo_control(ctx: ScanContext) -> list[Finding]:
    """Flags touched_paths under scripts/ or .agents/skills/ in --mode pr."""
    findings: list[Finding] = []
    for rel_path in ctx.touched_paths:
        if (
            rel_path == "scripts"
            or rel_path.startswith("scripts/")
            or rel_path == ".agents/skills"
            or rel_path.startswith(".agents/skills/")
        ):
            findings.append(
                Finding(
                    path=rel_path,
                    line=None,
                    message=(
                        "PR modifies repository control path under scripts/ or"
                        " .agents/skills/."
                    ),
                )
            )
    return findings


# ---------------------------------------------------------------------------
# Check 4: preflight.shell_hazards
# ---------------------------------------------------------------------------


def _strip_inline_code_spans(line: str) -> str:
    """Removes Markdown inline code spans (`...`) to avoid doc false positives."""
    return re.sub(r"`[^`]*`", "", line)


def _scan_line_shell_hazards(
    rel_path: str, idx: int, line: str, *, is_prose: bool
) -> list[Finding]:
    """Checks one line for shell execution, obfuscation, or credential hazards."""
    findings: list[Finding] = []
    effective = _strip_inline_code_spans(line) if is_prose else line
    if _PIPE_SHELL_RE.search(effective):
        findings.append(
            Finding(
                path=rel_path,
                line=idx,
                message="Download-and-execute shell pipe detected.",
                snippet=_trim_snippet(line),
            )
        )
    if _BASE64_EXEC_RE.search(effective):
        findings.append(
            Finding(
                path=rel_path,
                line=idx,
                message="Obfuscated base64/eval execution pattern detected.",
                snippet=_trim_snippet(line),
            )
        )
    if is_prose:
        return findings
    if _SYSTEM_WRITE_RE.search(line):
        findings.append(
            Finding(
                path=rel_path,
                line=idx,
                message="Write targeting home or system directory detected.",
                snippet=_trim_snippet(line),
            )
        )
    if _CREDENTIAL_PATH_RE.search(line):
        findings.append(
            Finding(
                path=rel_path,
                line=idx,
                message="Access to user credential path detected.",
                snippet=_trim_snippet(line),
            )
        )
    return findings


def _check_shell_hazards(ctx: ScanContext) -> list[Finding]:
    """Runs preflight.shell_hazards across existing_paths."""
    findings: list[Finding] = []
    for rel_path in ctx.existing_paths:
        text = _read_text_safe(ctx.root_resolved, rel_path)
        if text is None:
            continue
        suffix = Path(rel_path).suffix.lower()
        is_markdown = suffix in MARKDOWN_EXTENSIONS
        is_prose = suffix in PROSE_EXTENSIONS
        for idx, line in _iter_non_fenced_lines(text, is_markdown=is_markdown):
            findings.extend(
                _scan_line_shell_hazards(rel_path, idx, line, is_prose=is_prose)
            )
    return findings


# ---------------------------------------------------------------------------
# Check 5: preflight.audit_required
# ---------------------------------------------------------------------------


def _extract_pubspec_deps(text: str) -> set[str]:
    """Extracts top-level dependency names from pubspec.yaml."""
    deps: set[str] = set()
    in_deps = False
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        indent = len(line) - len(line.lstrip(" "))
        if indent == 0:
            in_deps = stripped in (
                "dependencies:",
                "dev_dependencies:",
                "dependency_overrides:",
            )
            continue
        if in_deps and indent == 2 and ":" in stripped:
            name = stripped.split(":", 1)[0].strip()
            if name and name not in ("flutter", "flutter_test"):
                deps.add(name)
    return deps


def _pubspec_added_deps(ctx: ScanContext, rel_path: str, text: str) -> list[str]:
    """Returns newly added pubspec.yaml dependencies (or all when no base_ref)."""
    current_deps = _extract_pubspec_deps(text)
    if not current_deps:
        return []
    if ctx.base_ref is None:
        return sorted(current_deps)
    proc = subprocess.run(
        ["git", "show", f"{ctx.base_ref}:{rel_path}"],
        cwd=ctx.root,
        capture_output=True,
        check=False,
    )
    if proc.returncode != 0:
        return sorted(current_deps)
    base_text = proc.stdout.decode("utf-8", errors="replace")
    base_deps = _extract_pubspec_deps(base_text)
    return sorted(current_deps - base_deps)


def _check_audit_required(ctx: ScanContext) -> list[Finding]:
    """Flags standard executable configs and added pubspec.yaml deps for Stage 2."""
    findings: list[Finding] = []
    for rel_path in ctx.existing_paths:
        basename = os.path.basename(rel_path)
        if basename in AUDIT_REQUIRED_BASENAMES:
            findings.append(
                Finding(
                    path=rel_path,
                    line=None,
                    message=(
                        f"Executable build/test file '{basename}' requires Stage 2"
                        " manual security audit."
                    ),
                )
            )
        elif basename == "pubspec.yaml":
            text = _read_text_safe(ctx.root_resolved, rel_path)
            if text is None:
                continue
            added = _pubspec_added_deps(ctx, rel_path, text)
            if added:
                findings.append(
                    Finding(
                        path=rel_path,
                        line=None,
                        message=(
                            "pubspec.yaml adds/declares dependencies requiring Stage 2"
                            f" manual audit (skip Stage 4 pub get): {', '.join(added)}"
                        ),
                    )
                )
    return findings


# ---------------------------------------------------------------------------
# Check 6: hygiene.secrets
# ---------------------------------------------------------------------------


def _is_disallowed_env_file(rel_path: str) -> bool:
    """Returns True when rel_path is a committed .env file (not a template)."""
    basename = os.path.basename(rel_path)
    if basename == ".env":
        return True
    if not basename.startswith(".env."):
        return False
    lower = basename.lower()
    return not any(lower.endswith(suffix) for suffix in ALLOWED_ENV_SUFFIXES)


def _is_placeholder_token(token: str) -> bool:
    """Returns True if a matched secret token looks like a doc placeholder."""
    upper = token.upper()
    if any(marker in upper for marker in _PLACEHOLDER_MARKERS):
        return True
    suffix = token.split("-")[-1].split("_")[-1]
    return len(suffix) >= 8 and len(set(suffix)) <= 2


def _scan_line_secrets(rel_path: str, idx: int, line: str) -> list[Finding]:
    """Scans one text line for API keys, private registries, and internal hosts."""
    findings: list[Finding] = []
    for label, pattern in _SECRET_PATTERNS:
        match = pattern.search(line)
        if match and not _is_placeholder_token(match.group(0)):
            findings.append(
                Finding(
                    path=rel_path,
                    line=idx,
                    message=f"Potential {label} detected.",
                    snippet=_trim_snippet(line),
                )
            )
    if _PRIVATE_REGISTRY_RE.search(line):
        findings.append(
            Finding(
                path=rel_path,
                line=idx,
                message="Private package registry URL detected.",
                snippet=_trim_snippet(line),
            )
        )
    for label, pattern in _INTERNAL_HOST_PATTERNS:
        if pattern.search(line):
            findings.append(
                Finding(
                    path=rel_path,
                    line=idx,
                    message=f"{label} detected.",
                    snippet=_trim_snippet(line),
                )
            )
    return findings


def _check_secrets(ctx: ScanContext) -> list[Finding]:
    """Runs hygiene.secrets across existing_paths."""
    findings: list[Finding] = []
    for rel_path in ctx.existing_paths:
        if _is_disallowed_env_file(rel_path):
            findings.append(
                Finding(
                    path=rel_path,
                    line=None,
                    message="Committed .env file; commit .env.example instead.",
                )
            )
        text = _read_text_safe(ctx.root_resolved, rel_path)
        if text is None:
            continue
        for idx, line in enumerate(text.splitlines(), start=1):
            findings.extend(_scan_line_secrets(rel_path, idx, line))
    return findings


# ---------------------------------------------------------------------------
# Check 7: hygiene.repo_footprint
# ---------------------------------------------------------------------------


def _is_repo_infra_path(rel_path: str) -> bool:
    """Returns True when rel_path belongs to the repo-infra allowlist."""
    if rel_path in ALLOWED_ROOT_FILES or rel_path in INDEX_DOCS:
        return True
    if "/" not in rel_path and rel_path.endswith(".md"):
        return True
    return any(rel_path.startswith(prefix) for prefix in REPO_INFRA_PREFIXES)


def _check_footprint_scope(
    touched_paths: list[str], projects: list[str]
) -> list[Finding]:
    """Enforces D7 directory scope allowlist across touched_paths."""
    findings: list[Finding] = []
    if len(projects) > 1:
        findings.append(
            Finding(
                path=projects[0],
                line=None,
                message=(
                    f"Changes span multiple project directories: {', '.join(projects)}."
                ),
            )
        )

    single_project = projects[0] if len(projects) == 1 else None
    for rel_path in touched_paths:
        if _is_third_party_path(rel_path):
            findings.append(
                Finding(
                    path=rel_path,
                    line=None,
                    message="Edits under third_party/ are not allowed.",
                )
            )
            continue
        if single_project is not None:
            in_project = _classify_project(rel_path) == single_project
            if not in_project and rel_path not in INDEX_DOCS:
                findings.append(
                    Finding(
                        path=rel_path,
                        line=None,
                        message=(
                            f"File outside single project '{single_project}' and"
                            " allowed index docs."
                        ),
                    )
                )
        elif len(projects) == 0 and not _is_repo_infra_path(rel_path):
            findings.append(
                Finding(
                    path=rel_path,
                    line=None,
                    message="File outside project folders and repo-infra allowlist.",
                )
            )
    return findings


def _check_build_dirs_and_sizes(ctx: ScanContext) -> list[Finding]:
    """Flags committed build/dependency dirs and oversized files."""
    findings: list[Finding] = []
    max_bytes = int(ctx.max_file_mb * 1024 * 1024)
    for rel_path in ctx.existing_paths:
        parent_parts = Path(rel_path).parts[:-1]
        bad_dir = next((p for p in parent_parts if p in BLOCKED_BUILD_DIRS), None)
        if bad_dir is not None:
            findings.append(
                Finding(
                    path=rel_path,
                    line=None,
                    message=(
                        f"Committed build/dependency directory '{bad_dir}/' is blocked."
                    ),
                )
            )
        safe_path = resolve_safe_file(ctx.root_resolved, rel_path)
        if safe_path is None:
            continue
        size_bytes = safe_path.stat().st_size
        if size_bytes > max_bytes:
            size_mb = size_bytes / (1024 * 1024)
            findings.append(
                Finding(
                    path=rel_path,
                    line=None,
                    message=(
                        f"File size ({size_mb:.2f} MB) exceeds --max-file-mb"
                        f" ({ctx.max_file_mb} MB)."
                    ),
                )
            )
    return findings


def _check_repo_footprint(ctx: ScanContext) -> list[Finding]:
    """Runs hygiene.repo_footprint across touched_paths and existing_paths."""
    findings = _check_footprint_scope(ctx.touched_paths, ctx.affected_projects)
    findings.extend(_check_build_dirs_and_sizes(ctx))
    return findings


# ---------------------------------------------------------------------------
# Check 8: hygiene.apache_headers
# ---------------------------------------------------------------------------


def should_ignore_license_path(rel_path: str) -> bool:
    """Matches rel_path against APACHE_HEADER_IGNORE_PATTERNS like fix_licenses.py."""
    normalized = rel_path.replace(os.sep, "/")
    basename = os.path.basename(normalized)
    for pattern in APACHE_HEADER_IGNORE_PATTERNS:
        clean_pat = pattern.lstrip("/")
        if fnmatch.fnmatch(normalized, clean_pat):
            return True
        if clean_pat.startswith("**/"):
            base_pat = clean_pat[3:]
            if fnmatch.fnmatch(normalized, base_pat):
                return True
            if "/" not in base_pat and fnmatch.fnmatch(basename, base_pat):
                return True
        elif "/" not in clean_pat and fnmatch.fnmatch(basename, clean_pat):
            return True
    return False


def _is_generated_file(text: str) -> bool:
    """Returns True if the first 20 lines indicate a generated source file."""
    return any(_GENERATED_RE.search(line) for line in text.splitlines()[:20])


def _requires_apache_header(rel_path: str) -> bool:
    """Returns True if rel_path is a source file type checked by addlicense."""
    path = Path(rel_path)
    return (
        path.name in HEADER_REQUIRED_FILENAMES
        or path.suffix.lower() in HEADER_REQUIRED_EXTENSIONS
    )


def _check_header_comment_block(rel_path: str, normalized: str) -> list[Finding]:
    """Checks top-of-file copyright blocks for non-Apache or Javadoc headers."""
    findings: list[Finding] = []
    c_block = _C_COMMENT_BLOCK_RE.match(normalized)
    if c_block:
        hdr = c_block.group(0)
        hdr_lower = hdr.lower()
        if "copyright" in hdr_lower:
            if (
                "apache license" not in hdr_lower
                and "apache.org/licenses" not in hdr_lower
            ):
                findings.append(
                    Finding(
                        path=rel_path,
                        line=1,
                        message="Non-Apache license header found.",
                    )
                )
            if hdr.lstrip().startswith("/**"):
                findings.append(
                    Finding(
                        path=rel_path,
                        line=1,
                        message="Javadoc-style (/**) copyright header should use /*.",
                    )
                )
        return findings

    line_block = _LINE_COMMENT_BLOCK_RE.match(normalized)
    if line_block:
        hdr_lower = line_block.group(0).lower()
        if "apache license" not in hdr_lower and "apache.org/licenses" not in hdr_lower:
            findings.append(
                Finding(
                    path=rel_path,
                    line=1,
                    message="Non-Apache license header found.",
                )
            )
    return findings


def _check_single_file_header(rel_path: str, text: str) -> list[Finding]:
    """Checks one non-ignored file for Apache 2.0 header, year, and HTTPS URL."""
    if not text.strip() or _is_generated_file(text):
        return []
    normalized = text.replace("\r\n", "\n")
    findings = _check_header_comment_block(rel_path, normalized)

    if _requires_apache_header(rel_path):
        top = normalized[:1200]
        if (
            "Apache License, Version 2.0" not in top
            and "apache.org/licenses" not in top
        ):
            findings.append(
                Finding(
                    path=rel_path,
                    line=1,
                    message="Missing Apache 2.0 license header.",
                )
            )

    if _GOOGLE_YEAR_RE.search(normalized):
        findings.append(
            Finding(
                path=rel_path,
                line=1,
                message="Non-2024 Google LLC copyright year found.",
            )
        )
    if _HTTP_APACHE_RE.search(normalized):
        findings.append(
            Finding(
                path=rel_path,
                line=_line_number_of_substring(normalized, "www.apache.org/licenses"),
                message="Use https:// for Apache license URL in source files.",
            )
        )
    return findings


def _check_apache_headers(ctx: ScanContext) -> list[Finding]:
    """Runs hygiene.apache_headers across existing_paths."""
    findings: list[Finding] = []
    for rel_path in ctx.existing_paths:
        if should_ignore_license_path(rel_path):
            continue
        text = _read_text_safe(ctx.root_resolved, rel_path)
        if text is None:
            continue
        findings.extend(_check_single_file_header(rel_path, text))
    return findings


# ---------------------------------------------------------------------------
# Check 9: hygiene.dep_licenses
# ---------------------------------------------------------------------------


def _classify_disallowed_license(license_expr: str) -> str | None:
    """Returns a reason if all OR-alternatives are copyleft or proprietary."""
    cleaned = license_expr.strip().strip("()")
    if not cleaned:
        return None
    alternatives = re.split(r"\bOR\b", cleaned, flags=re.IGNORECASE)
    reasons: list[str] = []
    for alt in alternatives:
        part = alt.strip().strip("()")
        if _COPYLEFT_RE.search(part):
            reasons.append(f"copyleft license '{license_expr}'")
        elif _PROPRIETARY_RE.search(part):
            reasons.append(f"proprietary/unlicensed '{license_expr}'")
        else:
            return None
    return reasons[0] if reasons else None


def _check_package_json_license(rel_path: str, text: str) -> list[Finding]:
    """Checks package.json license field, exempting private workspace packages."""
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        return []
    if not isinstance(data, dict):
        return []
    is_private = data.get("private") is True
    lic = data.get("license")
    if isinstance(lic, str) and lic.strip():
        reason = _classify_disallowed_license(lic)
        if reason is not None:
            return [
                Finding(
                    path=rel_path,
                    line=_line_number_of_substring(text, '"license"'),
                    message=f"Disallowed package.json {reason}.",
                    snippet=_trim_snippet(f'"license": "{lic}"'),
                )
            ]
        return []
    if is_private:
        return []
    return [
        Finding(
            path=rel_path,
            line=1,
            message="Missing license field in non-private package.json.",
        )
    ]


def _check_package_lock_licenses(rel_path: str, text: str) -> list[Finding]:
    """Flags copyleft or proprietary package licenses in package-lock.json."""
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        return []
    if not isinstance(data, dict):
        return []
    packages = data.get("packages")
    if not isinstance(packages, dict):
        return []
    findings: list[Finding] = []
    for pkg_path, pkg_info in sorted(packages.items()):
        if not isinstance(pkg_info, dict) or pkg_info.get("private") is True:
            continue
        lic = pkg_info.get("license")
        if isinstance(lic, str):
            reason = _classify_disallowed_license(lic)
            if reason is not None:
                label = pkg_path or "<root>"
                findings.append(
                    Finding(
                        path=rel_path,
                        line=None,
                        message=f"Dependency '{label}' declares {reason}.",
                        snippet=f"{label}: {lic}",
                    )
                )
    return findings


def _project_has_license_file(ctx: ScanContext, rel_path: str) -> bool:
    """Returns True if the owning project or manifest directory has a LICENSE."""
    manifest_dir = Path(rel_path).parent
    if resolve_safe_file(ctx.root_resolved, str(manifest_dir / "LICENSE")) is not None:
        return True
    project = _classify_project(rel_path)
    if project is not None:
        return resolve_safe_file(ctx.root_resolved, f"{project}/LICENSE") is not None
    return False


def _extract_pyproject_license(project: dict[str, object]) -> str | None:
    """Extracts a string license expression from [project].license if present."""
    lic = project.get("license")
    if isinstance(lic, str):
        return lic.strip() or None
    if isinstance(lic, dict):
        text_val = lic.get("text")
        if isinstance(text_val, str) and text_val.strip():
            return text_val.strip()
        if isinstance(lic.get("file"), str):
            return "FILE_DECLARED"
    return None


def _check_pyproject_classifiers(
    rel_path: str, text: str, classifiers: object
) -> tuple[bool, list[Finding]]:
    """Checks Trove license classifiers; returns (has_any_license, findings)."""
    findings: list[Finding] = []
    has_license = False
    for item in _str_list(classifiers):
        if not item.startswith("License ::"):
            continue
        has_license = True
        if re.search(
            r"(?:GNU General Public License|GNU Affero|Proprietary)",
            item,
            re.IGNORECASE,
        ):
            findings.append(
                Finding(
                    path=rel_path,
                    line=_line_number_of_substring(text, item),
                    message=f"Disallowed pyproject.toml license classifier '{item}'.",
                )
            )
    return has_license, findings


def _is_uv_non_package(data: dict[str, object]) -> bool:
    """Returns True when [tool.uv] sets package = false."""
    tool = data.get("tool")
    if not isinstance(tool, dict):
        return False
    uv = tool.get("uv")
    return isinstance(uv, dict) and uv.get("package") is False


def _check_pyproject_license(
    ctx: ScanContext, rel_path: str, text: str
) -> list[Finding]:
    """Checks pyproject.toml license metadata and classifiers."""
    try:
        data = tomllib.loads(text)
    except tomllib.TOMLDecodeError:
        return []
    project = data.get("project")
    if not isinstance(project, dict):
        return []
    findings: list[Finding] = []
    lic_expr = _extract_pyproject_license(project)
    if lic_expr and lic_expr != "FILE_DECLARED":
        reason = _classify_disallowed_license(lic_expr)
        if reason is not None:
            findings.append(
                Finding(
                    path=rel_path,
                    line=_line_number_of_substring(text, "license"),
                    message=f"Disallowed pyproject.toml {reason}.",
                    snippet=_trim_snippet(lic_expr),
                )
            )
    has_classifier, cls_findings = _check_pyproject_classifiers(
        rel_path, text, project.get("classifiers")
    )
    findings.extend(cls_findings)
    if (
        lic_expr is None
        and not has_classifier
        and not _is_uv_non_package(data)
        and not _project_has_license_file(ctx, rel_path)
    ):
        findings.append(
            Finding(
                path=rel_path,
                line=1,
                message="Missing license metadata in pyproject.toml.",
            )
        )
    return findings


def _check_dep_licenses(ctx: ScanContext) -> list[Finding]:
    """Runs hygiene.dep_licenses across manifest and lockfile existing_paths."""
    findings: list[Finding] = []
    for rel_path in ctx.existing_paths:
        basename = os.path.basename(rel_path)
        if basename not in ("package.json", "package-lock.json", "pyproject.toml"):
            continue
        text = _read_text_safe(ctx.root_resolved, rel_path)
        if text is None:
            continue
        if basename == "package.json":
            findings.extend(_check_package_json_license(rel_path, text))
        elif basename == "package-lock.json":
            findings.extend(_check_package_lock_licenses(rel_path, text))
        elif basename == "pyproject.toml":
            findings.extend(_check_pyproject_license(ctx, rel_path, text))
    return findings


# ---------------------------------------------------------------------------
# Check 10: hygiene.readme_metadata
# ---------------------------------------------------------------------------


def _detect_external_apis(ctx: ScanContext, project: str) -> list[str]:
    """Detects known external API references inside a project's existing files."""
    found: set[str] = set()
    prefix = f"{project}/"
    for rel_path in ctx.existing_paths:
        if not rel_path.startswith(prefix):
            continue
        if os.path.basename(rel_path).lower() == "readme.md":
            continue
        text = _read_text_safe(ctx.root_resolved, rel_path)
        if text is None:
            continue
        for api_name, pattern in _EXTERNAL_API_PATTERNS:
            if pattern.search(text):
                found.add(api_name)
    return sorted(found)


def _check_project_readme(ctx: ScanContext, project: str) -> list[Finding]:
    """Verifies a project's README.md includes version, commands, and ToS."""
    readme_rel = f"{project}/README.md"
    text = _read_text_safe(ctx.root_resolved, readme_rel)
    if text is None:
        return [
            Finding(
                path=readme_rel,
                line=None,
                message=f"Project '{project}' is missing a README.md.",
            )
        ]

    findings: list[Finding] = []
    if not ("a2ui" in text.lower() and _A2UI_VERSION_RE.search(text)):
        findings.append(
            Finding(
                path=readme_rel,
                line=1,
                message=(
                    "README.md should document the target A2UI protocol or SDK"
                    " version (for example, v1.0)."
                ),
            )
        )
    if not _README_COMMAND_RE.search(text):
        findings.append(
            Finding(
                path=readme_rel,
                line=1,
                message="README.md should include setup and run commands.",
            )
        )
    external_apis = _detect_external_apis(ctx, project)
    if external_apis and not _README_TOS_RE.search(text):
        findings.append(
            Finding(
                path=readme_rel,
                line=1,
                message=(
                    "README.md should include Terms of Service links for detected"
                    f" external APIs: {', '.join(external_apis)}."
                ),
            )
        )
    return findings


def _check_readme_metadata(ctx: ScanContext) -> list[Finding]:
    """Runs hygiene.readme_metadata for every affected project directory."""
    findings: list[Finding] = []
    for project in ctx.affected_projects:
        findings.extend(_check_project_readme(ctx, project))
    return findings


# ---------------------------------------------------------------------------
# Canonical v1 Check Registry & Runner
# ---------------------------------------------------------------------------


CANONICAL_CHECKS: tuple[CheckSpec, ...] = (
    CheckSpec(
        id="preflight.install_hooks",
        phase="preflight",
        severity="blocker",
        all_files_eligible=False,
        pr_only=False,
        pass_summary="No risky install or build hooks detected.",
        fail_summary="Risky install or build hooks detected.",
        runner=_check_install_hooks,
    ),
    CheckSpec(
        id="preflight.symlinks",
        phase="preflight",
        severity="blocker",
        all_files_eligible=False,
        pr_only=False,
        pass_summary="No disallowed or escaping symlinks detected.",
        fail_summary="Disallowed or escaping symlinks detected.",
        runner=_check_symlinks,
    ),
    CheckSpec(
        id="preflight.repo_control",
        phase="preflight",
        severity="blocker",
        all_files_eligible=False,
        pr_only=True,
        pass_summary="No repository control paths modified.",
        fail_summary="Repository control paths modified in PR mode.",
        runner=_check_repo_control,
    ),
    CheckSpec(
        id="preflight.shell_hazards",
        phase="preflight",
        severity="blocker",
        all_files_eligible=False,
        pr_only=False,
        pass_summary="No shell execution or credential-read hazards detected.",
        fail_summary="Shell execution or credential-read hazards detected.",
        runner=_check_shell_hazards,
    ),
    CheckSpec(
        id="preflight.audit_required",
        phase="preflight",
        severity="advisory",
        all_files_eligible=False,
        pr_only=False,
        pass_summary="No standard build/test files flagged for manual audit.",
        fail_summary="Files flagged for mandatory Stage 2 manual security audit.",
        runner=_check_audit_required,
    ),
    CheckSpec(
        id="hygiene.secrets",
        phase="hygiene",
        severity="blocker",
        all_files_eligible=True,
        pr_only=False,
        pass_summary=(
            "No secrets, .env files, private registries, or internal URLs detected."
        ),
        fail_summary=(
            "Potential secrets, .env files, private registries, or internal URLs"
            " detected."
        ),
        runner=_check_secrets,
    ),
    CheckSpec(
        id="hygiene.repo_footprint",
        phase="hygiene",
        severity="blocker",
        all_files_eligible=False,
        pr_only=False,
        pass_summary=(
            "Changes respect directory scope, build-dir, and file-size guardrails."
        ),
        fail_summary="Repository footprint guardrail violations detected.",
        runner=_check_repo_footprint,
    ),
    CheckSpec(
        id="hygiene.apache_headers",
        phase="hygiene",
        severity="advisory",
        all_files_eligible=True,
        pr_only=False,
        pass_summary="Apache 2.0 license headers look compliant.",
        fail_summary="Missing or non-compliant Apache 2.0 license headers found.",
        runner=_check_apache_headers,
    ),
    CheckSpec(
        id="hygiene.dep_licenses",
        phase="hygiene",
        severity="advisory",
        all_files_eligible=True,
        pr_only=False,
        pass_summary="No copyleft, proprietary, or missing manifest licenses detected.",
        fail_summary="Dependency or manifest license issues detected.",
        runner=_check_dep_licenses,
    ),
    CheckSpec(
        id="hygiene.readme_metadata",
        phase="hygiene",
        severity="advisory",
        all_files_eligible=False,
        pr_only=False,
        pass_summary="Affected project README metadata looks complete.",
        fail_summary="Affected project README metadata is incomplete.",
        runner=_check_readme_metadata,
    ),
)

CHECK_IDS = frozenset(spec.id for spec in CANONICAL_CHECKS)


def _skip_reason(
    spec: CheckSpec,
    *,
    mode: str,
    phase: str,
    selected_checks: set[str] | None,
    all_files: bool,
) -> str | None:
    """Returns a skip reason string if spec should be skipped, else None."""
    if phase != "all" and spec.phase != phase:
        return f"Skipped outside --phase {spec.phase}."
    if selected_checks is not None and spec.id not in selected_checks:
        return "Skipped: not listed in --checks."
    if spec.pr_only and mode != "pr":
        return "Skipped outside --mode pr."
    if all_files and not spec.all_files_eligible and selected_checks is None:
        return "Skipped: diff-only check under --all-files."
    return None


def _compute_safe_to_execute(mode: str, results: list[CheckResult]) -> bool | None:
    """Computes tri-state safe_to_execute (true | false | null)."""
    by_id = {result.id: result for result in results}
    required_ids = [
        spec.id
        for spec in CANONICAL_CHECKS
        if spec.phase == "preflight"
        and spec.severity == "blocker"
        and (not spec.pr_only or mode == "pr")
    ]
    if any(by_id[cid].status == "fail" for cid in required_ids):
        return False
    if all(by_id[cid].status == "pass" for cid in required_ids):
        return True
    return None


def run_checks(
    root: Path,
    mode: str,
    phase: str,
    touched_paths: list[str],
    existing_paths: list[str],
    selected_checks: set[str] | None,
    max_file_mb: float,
    *,
    base_ref: str | None = None,
    all_files: bool = False,
) -> dict[str, object]:
    """Runs strictly static checks with symlink confinement; returns schema v1 JSON."""
    root_resolved = root.resolve()
    projects = _affected_projects(touched_paths)
    ctx = ScanContext(
        root=root,
        root_resolved=root_resolved,
        mode=mode,
        base_ref=base_ref,
        touched_paths=touched_paths,
        existing_paths=existing_paths,
        affected_projects=projects,
        max_file_mb=max_file_mb,
    )

    results: list[CheckResult] = []
    for spec in CANONICAL_CHECKS:
        reason = _skip_reason(
            spec,
            mode=mode,
            phase=phase,
            selected_checks=selected_checks,
            all_files=all_files,
        )
        if reason is not None:
            results.append(
                CheckResult(
                    id=spec.id,
                    phase=spec.phase,
                    status="skipped",
                    severity=spec.severity,
                    summary=reason,
                    findings=[],
                )
            )
            continue
        findings = spec.runner(ctx)
        if findings:
            status = "fail" if spec.severity == "blocker" else "warn"
            summary = spec.fail_summary
        else:
            status = "pass"
            summary = spec.pass_summary
        results.append(
            CheckResult(
                id=spec.id,
                phase=spec.phase,
                status=status,
                severity=spec.severity,
                summary=summary,
                findings=findings,
            )
        )

    summary_counts = {"pass": 0, "warn": 0, "fail": 0, "skipped": 0}
    for result in results:
        summary_counts[result.status] += 1

    return {
        "schema_version": SCHEMA_VERSION,
        "status": "ok" if touched_paths else "empty",
        "mode": mode,
        "phase": phase,
        "base_ref": base_ref,
        "changed_files": list(touched_paths),
        "affected_projects": projects,
        "safe_to_execute": _compute_safe_to_execute(mode, results),
        "checks": [asdict(result) for result in results],
        "summary": summary_counts,
    }


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------


def _build_parser() -> argparse.ArgumentParser:
    """Builds the CLI argument parser for check_labs.py."""
    parser = argparse.ArgumentParser(
        description="Strictly static preflight and hygiene checks for a2ui-labs."
    )
    parser.add_argument(
        "--root",
        default=".",
        help="Path to the repository checkout or worktree to inspect.",
    )
    parser.add_argument(
        "--mode",
        choices=("pr", "self", "ci"),
        default=None,
        help=(
            "Execution mode (defaults: self for working-tree/path, ci for all-files,"
            " else pr)."
        ),
    )
    parser.add_argument(
        "--base",
        default=None,
        help="Base git ref for diffs (ignored with --all-files or --path).",
    )
    parser.add_argument(
        "--phase",
        choices=("all", "preflight", "hygiene"),
        default="all",
        help="Check phase to execute.",
    )
    scope = parser.add_mutually_exclusive_group()
    scope.add_argument(
        "--include-working-tree",
        action="store_true",
        help="Include uncommitted working tree changes and untracked files.",
    )
    scope.add_argument(
        "--all-files",
        action="store_true",
        help="Scan all tracked non-third_party files (skips diff-only checks).",
    )
    scope.add_argument(
        "--path",
        dest="subdir",
        default=None,
        help="Scan all tracked non-third_party files under a repository subdir.",
    )
    parser.add_argument(
        "--checks",
        default=None,
        help="Comma-separated list of canonical check IDs to run.",
    )
    parser.add_argument(
        "--max-file-mb",
        type=float,
        default=DEFAULT_MAX_FILE_MB,
        help="Maximum allowed single-file size in MiB (default: 5.0).",
    )
    parser.add_argument(
        "--json",
        dest="as_json",
        action="store_true",
        help="Emit schema v1 JSON output to stdout.",
    )
    return parser


def _resolve_mode(args: argparse.Namespace) -> str:
    """Determines effective mode from explicit flag or scope defaults."""
    if args.mode is not None:
        return str(args.mode)
    if args.include_working_tree or args.subdir is not None:
        return "self"
    if args.all_files:
        return "ci"
    return "pr"


def _parse_selected_checks(raw: str | None) -> set[str] | None:
    """Parses and validates --checks comma-separated IDs."""
    if raw is None:
        return None
    ids = [item.strip() for item in raw.split(",") if item.strip()]
    if not ids:
        raise UsageError("--checks must list at least one check ID.")
    unknown = sorted(set(ids) - CHECK_IDS)
    if unknown:
        raise UsageError(f"Unknown check ID(s): {', '.join(unknown)}")
    return set(ids)


def _format_human_report(report: dict[str, object]) -> str:
    """Formats a concise human-readable report for terminal output."""
    summary = report["summary"]
    lines = [
        (
            f"labs-review static check (mode={report['mode']}, phase={report['phase']},"
            f" status={report['status']})"
        ),
        f"safe_to_execute: {report['safe_to_execute']}",
        f"summary: {summary}",
    ]
    checks = report["checks"]
    assert isinstance(checks, list)
    for check in checks:
        status = str(check["status"]).upper()
        lines.append(f"  [{status:7s}] {check['id']}: {check['summary']}")
        for finding in check["findings"]:
            loc = (
                f"{finding['path']}:{finding['line']}"
                if finding["line"] is not None
                else finding["path"]
            )
            lines.append(f"            - {loc}: {finding['message']}")
    return "\n".join(lines)


def _compute_exit_code(report: dict[str, object]) -> int:
    """Computes CLI exit code: 0 if clean, 1 on blocker fail or unsafe."""
    summary = report["summary"]
    assert isinstance(summary, dict)
    if summary.get("fail", 0) > 0 or report.get("safe_to_execute") is False:
        return 1
    return 0


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint returning process exit code (0, 1, or 2)."""
    parser = _build_parser()
    args = parser.parse_args(argv)
    try:
        if args.max_file_mb <= 0:
            raise UsageError("--max-file-mb must be greater than 0.")
        selected_checks = _parse_selected_checks(args.checks)
        mode = _resolve_mode(args)
        root = Path(args.root)
        resolved_base, touched_paths, existing_paths = collect_paths(
            root=root,
            base_ref=args.base,
            include_working_tree=args.include_working_tree,
            all_files=args.all_files,
            subdir=args.subdir,
        )
    except (UsageError, GitError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 2

    report = run_checks(
        root=root,
        mode=mode,
        phase=args.phase,
        touched_paths=touched_paths,
        existing_paths=existing_paths,
        selected_checks=selected_checks,
        max_file_mb=args.max_file_mb,
        base_ref=resolved_base,
        all_files=args.all_files,
    )
    if args.as_json:
        print(json.dumps(report, indent=2))
    else:
        print(_format_human_report(report))
    return _compute_exit_code(report)


if __name__ == "__main__":
    sys.exit(main())
