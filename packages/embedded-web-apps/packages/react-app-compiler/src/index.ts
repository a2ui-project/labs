/*
 * Copyright 2024 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     https://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/**
 * Server-side React TSX compiler and in-process LLM repair loop for A2UI `EmbeddedWebApp` components.
 *
 * Transpiles TSX with Sucrase using the frame runtime's options, type-checks
 * against `@a2ui-labs/react-app-runtime`'s `a2ui.d.ts` and generated
 * `a2ui:bindings` declarations with a warm TypeScript language service, and
 * optionally repairs failing components via a pluggable model callback.
 */

export {
  ReactAppCompiler,
  TYPE_CHECK_OPTIONS,
  createReactAppCompiler,
  transpile,
  type CompileDiagnostic,
  type CompileOptions,
  type CompileResult,
  type CompileTimings,
  type DiagnosticPhase,
  type ReactAppCompilerOptions,
} from './compiler.js';
export {
  compileAndRepair,
  repairPrompt,
  repairReactApp,
  repairSystemInstruction,
  type CompileAndRepairOptions,
  type CompileAndRepairResult,
  type GenerateFn,
  type RepairAttempt,
  type RepairPromptOptions,
  type RepairReactAppOptions,
  type RepairResult,
  type RepairSystemInstructionOptions,
} from './repair.js';
