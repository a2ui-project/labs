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

"""Inspect AI evaluation suites for A2UI ReactApp components and Express multi-line strings."""

from __future__ import annotations

from .bindings import ReactAppBindings, react_app_bindings
from .catalog import (
    REACT_APP_CATALOG_ID,
    react_app_catalog,
    react_app_examples,
    read_typings,
)
from .checks import (
    ALLOWED_MODULES,
    ReactAppDiagnostic,
    ReactAppValidationError,
    check_react_app,
    fill_allowlists,
)
from .compiler import (
    BUNDLED_WORKER_PATH,
    CompileDiagnostic,
    CompileResult,
    ReactAppCompiler,
    ReactAppCompilerProtocol,
    compiler_available,
    default_compiler_entrypoint,
    default_worker_path,
)
from .dataset import DATASETS_DIR, EXPECT_KEY, load_dataset
from .express import (
    STAGE12_PASSED_KEY,
    Stage2Assertions,
    a2ui_scorer,
    collect_payload_facts,
    compile_format_payload,
    evaluate_stage2_assertions,
    format_system_prompt,
    generate_express_prompt,
    measured_generate,
    measured_model_graded_qa,
    parse_and_validate_express,
)
from .facts import SourceFacts, iter_react_apps, iter_strings, source_facts
from .prompt import react_app_prompt
from .run import SuiteReport, summarize
from .scorers import (
    EXPRESS_KEYS,
    REACT_APP_KEYS,
    express_multiline_scorer,
    path_covered,
    raw_completion,
    react_app_scorer,
)
from .solvers import (
    BINDINGS_KEY,
    COMPILE_KEY,
    react_app_server_compile,
    react_app_system_prompt,
    sample_catalogs,
    shared_compiler,
)
from .tasks import (
    DEFAULT_MODEL,
    GRADER_INSTRUCTIONS,
    express_multiline_v1_0,
    react_app_v1_0,
)
from .transformer import (
    ReactAppCompile,
    ReactAppTransformer,
    ReactAppTransportResult,
    RepairAttempt,
    RepairResult,
    compile_and_repair,
    extract_source,
    repair_prompt,
    repair_react_app,
    repair_system_instruction,
)

__all__ = [
    "ALLOWED_MODULES",
    "BINDINGS_KEY",
    "BUNDLED_WORKER_PATH",
    "COMPILE_KEY",
    "DATASETS_DIR",
    "DEFAULT_MODEL",
    "EXPECT_KEY",
    "EXPRESS_KEYS",
    "GRADER_INSTRUCTIONS",
    "REACT_APP_CATALOG_ID",
    "REACT_APP_KEYS",
    "STAGE12_PASSED_KEY",
    "CompileDiagnostic",
    "CompileResult",
    "ReactAppBindings",
    "ReactAppCompile",
    "ReactAppCompiler",
    "ReactAppCompilerProtocol",
    "ReactAppDiagnostic",
    "ReactAppTransformer",
    "ReactAppTransportResult",
    "ReactAppValidationError",
    "RepairAttempt",
    "RepairResult",
    "SourceFacts",
    "Stage2Assertions",
    "SuiteReport",
    "a2ui_scorer",
    "check_react_app",
    "collect_payload_facts",
    "compile_and_repair",
    "compile_format_payload",
    "compiler_available",
    "default_compiler_entrypoint",
    "default_worker_path",
    "evaluate_stage2_assertions",
    "express_multiline_scorer",
    "express_multiline_v1_0",
    "extract_source",
    "fill_allowlists",
    "format_system_prompt",
    "generate_express_prompt",
    "iter_react_apps",
    "iter_strings",
    "load_dataset",
    "measured_generate",
    "measured_model_graded_qa",
    "parse_and_validate_express",
    "path_covered",
    "raw_completion",
    "react_app_bindings",
    "react_app_catalog",
    "react_app_examples",
    "react_app_prompt",
    "react_app_scorer",
    "react_app_server_compile",
    "react_app_system_prompt",
    "react_app_v1_0",
    "read_typings",
    "repair_prompt",
    "repair_react_app",
    "repair_system_instruction",
    "sample_catalogs",
    "shared_compiler",
    "source_facts",
    "summarize",
]
