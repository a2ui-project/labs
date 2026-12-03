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
 * Agent-side React TSX generation support for the A2UI `EmbeddedWebApp` component (labs).
 *
 * Provides the embedded web app catalog (with React TSX authoring instructions) and worked
 * examples, static source inspection and structural checks, typed `a2ui:bindings` declaration
 * generation, the system prompt fragment, and the outbound message transformer.
 */

export {BINDINGS_MODULE, reactAppBindings, type ReactAppBindings} from './bindings.js';
export {
  EMBEDDED_WEB_APP_CATALOG_ID,
  EMBEDDED_WEB_APP_COMPONENT,
  reactAppCatalog,
  reactAppExamples,
} from './catalog.js';
export {
  ALLOWED_MODULES,
  ReactAppDiagnostic,
  ReactAppValidationError,
  checkReactApp,
  type CheckReactAppOptions,
  type ReactAppDiagnosticCode,
  type ReactAppDiagnosticInit,
} from './checks.js';
export {reactAppPrompt, type ReactAppPromptOptions} from './prompt.js';
export {reactAppSourceFacts, type ReactAppSourceFacts} from './source.js';
export {
  ReactAppTransformer,
  compileDiagnostic,
  describeCompileDiagnostic,
  type CompileDiagnostic,
  type CompileDiagnosticPhase,
  type CompileResult,
  type ReactAppCompile,
  type ReactAppCompileFn,
  type ReactAppCompileOptions,
  type ReactAppCompilerLike,
  type ReactAppComponentEnvelope,
  type ReactAppErrorPolicy,
  type ReactAppTransformOptions,
  type ReactAppTransformerOptions,
  type ReactAppTransportResult,
  type ReactAppTypeErrorPolicy,
} from './transformer.js';
