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
 * In-process LLM repair loop for failing React `EmbeddedWebApp` components.
 *
 * Sends a failing source and its structural/compiler diagnostics back to a
 * model callback, re-runs structural checks and compilation in-process, and
 * swaps in a candidate only when it passes all checks or strictly reduces the
 * number of diagnostics without losing transpiled output.
 */

import {
  ALLOWED_MODULES,
  EMBEDDED_WEB_APP_CATALOG_ID,
  EMBEDDED_WEB_APP_COMPONENT,
  ReactAppTransformer,
  checkReactApp,
  describeCompileDiagnostic,
  type ReactAppBindings,
  type ReactAppCompile,
  type ReactAppCompileFn,
  type ReactAppCompilerLike,
  type ReactAppComponentEnvelope,
  type ReactAppTransformOptions,
  type ReactAppTypeErrorPolicy,
} from '@a2ui-labs/react-app-agent';
import type {AgentToRendererMessage} from '@a2ui/web_core/v1_0';

import {ReactAppCompiler, readDefaultTypings} from './compiler.js';

const COMPONENT_ENVELOPES: readonly ReactAppComponentEnvelope[] = [
  'createSurface',
  'updateComponents',
];

const FENCE_RE =
  /(?<fence>`{3,})(?:tsx|ts|typescript|jsx|js|javascript)?[ \t]*\r?\n([\s\S]*?)\k<fence>/;
const RAW_STRING_RE = /r"""([\s\S]*?)"""/;
const LICENSE_HEADER_RE = /^\s*\/\*(?:(?!\*\/)[\s\S])*?Copyright(?:(?!\*\/)[\s\S])*?\*\/\s*/;

/**
 * Sends one repair prompt to a model and returns its text reply.
 *
 * Callbacks declared with a single parameter (`fn.length === 1`, such as
 * `(prompt) => ...`) receive a single combined prompt containing both the
 * static rules/typings and the failing source. All other callbacks receive
 * `(prompt, systemInstruction)` so the static rules and module declarations can
 * go into the model's system instruction.
 *
 * Note: JavaScript `Function.prototype.length` excludes parameters with default
 * values and rest parameters. Declare a two-argument callback as
 * `(prompt, systemInstruction?) => ...` (without a default value) rather than
 * `(prompt, systemInstruction = '') => ...`, and avoid wrapping a single-argument
 * callback in a rest-arg proxy (such as `vi.fn`) if you rely on combined-prompt mode.
 */
export type GenerateFn = (prompt: string, systemInstruction: string) => Promise<string>;

/** One round of the repair loop. */
export interface RepairAttempt {
  /** 1-based round number. */
  readonly attempt: number;
  /** Diagnostics sent to the model, one line each. */
  readonly problems: readonly string[];
  /** Time the model took to answer, in milliseconds. */
  readonly modelMs: number;
  /** Time the compiler took on the candidate, in milliseconds. */
  readonly compileMs: number;
  /** Whether the candidate passed structural checks and compiled/type-checked. */
  readonly ok: boolean;
  /** Character length of the model's reply. */
  readonly replyChars: number;
}

/** Outcome of {@link repairReactApp}. */
export interface RepairResult {
  /** Whether the final source passed structural checks, compiled, and type-checked. */
  readonly ok: boolean;
  /** The final source (swapped only when a candidate is valid or strictly better). */
  readonly source: string;
  /** The final transpiled JS, when the source transpiled. */
  readonly compiled: string | null;
  /** Remaining diagnostics, one line each. */
  readonly problems: readonly string[];
  /** Every repair round, in order. */
  readonly attempts: readonly RepairAttempt[];
  /** Total wall-clock time spent in the repair loop, in milliseconds. */
  readonly totalMs: number;
  /** The component's `id`, when known. */
  readonly componentId: string | undefined;
  /** The surface the component is on, when known. */
  readonly surfaceId: string | undefined;
  /** Initial diagnostics before any repair round. */
  readonly firstProblems: readonly string[];
  /** Initial compile latency in milliseconds, when recorded by {@link compileAndRepair}. */
  readonly compileMs: number;
}

/** Options for {@link repairSystemInstruction}. */
export interface RepairSystemInstructionOptions {
  /** Declarations of `a2ui:bindings`, included whenever non-empty. */
  readonly bindings?: ReactAppBindings | undefined;
  /** Custom `a2ui` module declarations; defaults to `@a2ui-labs/react-app-runtime/a2ui.d.ts`. */
  readonly typings?: string | undefined;
}

/** Options for {@link repairPrompt}. */
export interface RepairPromptOptions {
  /** Declarations of `a2ui:bindings`, included when `includeRules` is true. */
  readonly bindings?: ReactAppBindings | undefined;
  /** Component id or title shown in the `Problems` heading. */
  readonly title?: string | undefined;
  /** Prepend {@link repairSystemInstruction} (default `true`). */
  readonly includeRules?: boolean | undefined;
  /** Custom `a2ui` module declarations; defaults to `@a2ui-labs/react-app-runtime/a2ui.d.ts`. */
  readonly typings?: string | undefined;
}

/** Options for {@link repairReactApp}. */
export interface RepairReactAppOptions {
  /** Model callback invoked on each repair round. */
  readonly generate: GenerateFn;
  /** Compiler instance or compile function used to check each candidate. */
  readonly compiler: ReactAppCompilerLike | ReactAppCompileFn;
  /** Declarations of `a2ui:bindings`, when the app may import it. */
  readonly bindings?: ReactAppBindings | undefined;
  /** Maximum repair rounds (default `2`). */
  readonly maxAttempts?: number | undefined;
  /** Component id or title for prompts and diagnostics. */
  readonly title?: string | undefined;
  /** Optional wire-format component record for structural checks. */
  readonly component?: Readonly<Record<string, unknown>> | undefined;
  /** Optional set of declared catalog/agent function names. */
  readonly functions?: Iterable<string> | undefined;
  /** Initial transpiled JS, if the original source transpiled. */
  readonly initialCompiled?: string | null | undefined;
  /** Custom `a2ui` module declarations; defaults to `compiler.typings` or `@a2ui-labs/react-app-runtime/a2ui.d.ts`. */
  readonly typings?: string | undefined;
  /** Policy for TypeScript type errors (default `'error'`). Transpile errors always fail. */
  readonly typeErrors?: ReactAppTypeErrorPolicy | undefined;
}

/** Options for {@link compileAndRepair}. */
export interface CompileAndRepairOptions {
  /**
   * Outbound transformer that checks and compiles the messages' `EmbeddedWebApp`
   * components (must be configured with `compile`). When omitted, a new
   * transformer is constructed with `compiler` and `bindings`.
   */
  readonly transformer?: ReactAppTransformer | undefined;
  /** Compiler instance or compile function used to verify repaired candidates. */
  readonly compiler: ReactAppCompilerLike | ReactAppCompileFn;
  /** Declarations of `a2ui:bindings` (defaults to `transformer.bindings` when given). */
  readonly bindings?: ReactAppBindings | undefined;
  /** Model callback invoked on each repair round. */
  readonly generate: GenerateFn;
  /** Maximum repair rounds per failing component (default `2`). */
  readonly maxAttempts?: number | undefined;
  /** Custom `a2ui` module declarations; defaults to `compiler.typings` or `@a2ui-labs/react-app-runtime/a2ui.d.ts`. */
  readonly typings?: string | undefined;
  /** Optional per-call `surfaceCatalogs` map forwarded to `transformer.process`. */
  readonly surfaceCatalogs?: ReactAppTransformOptions['surfaceCatalogs'];
}

/** Outcome of {@link compileAndRepair}. */
export interface CompileAndRepairResult {
  /** Outbound messages with improved `source` and `compiled` written back into their slots. */
  readonly messages: AgentToRendererMessage[];
  /** One {@link RepairResult} per component that failed initial compilation or checks. */
  readonly repairs: RepairResult[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !Array.isArray(value) && typeof value === 'object' && value !== null;
}

function normalizeCompileFn(compiler: ReactAppCompilerLike | ReactAppCompileFn): ReactAppCompileFn {
  return typeof compiler === 'function'
    ? compiler
    : (source, options) => compiler.compile(source, options);
}

function resolveTypings(
  explicitTypings: string | undefined,
  compiler: ReactAppCompilerLike | ReactAppCompileFn,
): string | undefined {
  if (explicitTypings !== undefined) {
    return explicitTypings;
  }
  return compiler instanceof ReactAppCompiler ? compiler.typings : undefined;
}

function assertValidMaxAttempts(maxAttempts: number): void {
  if (!Number.isInteger(maxAttempts) || maxAttempts < 0) {
    throw new RangeError(
      `Invalid maxAttempts ${JSON.stringify(maxAttempts)}; expected a non-negative integer.`,
    );
  }
}

function assertValidTypeErrors(typeErrors: ReactAppTypeErrorPolicy): void {
  if (typeErrors !== 'error' && typeErrors !== 'warning') {
    throw new RangeError(
      `Invalid typeErrors policy ${JSON.stringify(typeErrors)}; expected 'error' or 'warning'.`,
    );
  }
}

function fenceFor(text: string): string {
  let longest = 0;
  for (const match of text.matchAll(/`+/g)) {
    if (match[0].length > longest) {
      longest = match[0].length;
    }
  }
  return '`'.repeat(Math.max(3, longest + 1));
}

function numberedLines(source: string): string {
  const lines = source.split(/\r?\n/);
  const width = String(lines.length).length;
  return lines
    .map((line, index) => `${String(index + 1).padStart(width, ' ')} | ${line}`)
    .join('\n');
}

function stripSurroundingNewlines(text: string): string {
  return text.replace(/^(?:\r?\n)+|(?:\r?\n)+$/g, '');
}

/**
 * Pulls the TSX source out of a model reply (` ```tsx ... ``` ` or `r"""..."""`).
 *
 * Returns `null` when the reply contains no non-empty code block.
 */
export function extractSource(reply: string): string | null {
  const fence = FENCE_RE.exec(reply);
  if (fence !== null) {
    const code = stripSurroundingNewlines(fence[2] ?? '');
    return code.trim() ? `${code}\n` : null;
  }
  const raw = RAW_STRING_RE.exec(reply);
  if (raw !== null) {
    const code = stripSurroundingNewlines(raw[1] ?? '');
    return code.trim() ? `${code}\n` : null;
  }
  return null;
}

/**
 * Builds the static system instruction for the repair model call: repair rules,
 * the `a2ui` module declarations, and (when non-empty) the `a2ui:bindings`
 * declarations.
 */
export function repairSystemInstruction(options: RepairSystemInstructionOptions = {}): string {
  const rawTypings = options.typings ?? readDefaultTypings();
  const typings = rawTypings.replace(LICENSE_HEADER_RE, '').trimEnd();
  const typingsFence = fenceFor(typings);
  const modules = ALLOWED_MODULES.filter(m => m !== 'react/jsx-runtime')
    .map(m => `\`${m}\``)
    .join(', ');

  const parts: string[] = [
    'You wrote the source of an EmbeddedWebApp: a React app in one TSX file that' +
      ' default-exports `App` and runs in a sandboxed frame. It failed to' +
      ' compile, type-check or pass structural checks. Fix it.',
    '',
    'Rules:',
    `- Import only from ${modules}.`,
    '- Keep what the app does and the data paths and functions it uses; change' +
      ' only what the problems need.',
    '- Call hooks (`useData`, `useFunction`, `useState`, `useEffect`, etc.)' +
      ' only at the top level of a component, never inside effects, handlers or' +
      ' loops.',
    '- Never call `fetch`, `XMLHttpRequest`, `WebSocket` or `EventSource`, and' +
      ' never write three double quotes in a row (`"""`).',
    '- Reply with the complete corrected file in one ```tsx code block, and' + ' nothing else.',
    '',
    'The `a2ui` module:',
    `${typingsFence}ts`,
    typings,
    typingsFence,
  ];

  const bindings = options.bindings;
  if (bindings !== undefined && bindings.declarations.trim()) {
    const declarations = bindings.declarations.trimEnd();
    const declFence = fenceFor(declarations);
    parts.push('', 'The `a2ui:bindings` module:', `${declFence}ts`, declarations, declFence);
  }
  return parts.join('\n');
}

/**
 * Builds the prompt asking a model to fix one failing React `EmbeddedWebApp` source.
 *
 * Uses a dynamic backtick fence strictly longer than any backtick run in the
 * source so embedded triple backticks cannot close the code block early. Set
 * `includeRules: false` when passing {@link repairSystemInstruction} separately.
 */
export function repairPrompt(
  source: string,
  problems: readonly string[],
  options: RepairPromptOptions = {},
): string {
  const includeRules = options.includeRules ?? true;
  const where = options.title ? ` in \`${options.title}\`` : '';
  const numbered = numberedLines(source.replace(/(?:\r?\n)+$/, ''));
  const sourceFence = fenceFor(numbered);
  const userParts = [
    `Problems${where}:`,
    ...problems.map(problem => `- ${problem}`),
    '',
    'Source (with line numbers; do not include the line numbers in your reply):',
    `${sourceFence}tsx`,
    numbered,
    sourceFence,
  ];
  const userText = userParts.join('\n');
  if (!includeRules) {
    return userText;
  }
  const systemInstruction = repairSystemInstruction({
    bindings: options.bindings,
    typings: options.typings,
  });
  return `${systemInstruction}\n\n${userText}`;
}

function checkCandidate(
  candidate: string,
  component: Readonly<Record<string, unknown>> | undefined,
  functions: ReadonlySet<string> | undefined,
  title: string | undefined,
): string[] {
  const sourceComponent = component ?? {id: title || 'app', component: EMBEDDED_WEB_APP_COMPONENT};
  const base: Record<string, unknown> = Object.fromEntries(
    Object.entries(sourceComponent).filter(([key]) => key !== 'compiled'),
  );
  base['source'] = candidate;
  const filled = ReactAppTransformer.fillAllowlists(base);
  return checkReactApp(filled, {functions}).map(diagnostic => diagnostic.message);
}

async function callGenerate(
  generate: GenerateFn,
  source: string,
  problems: readonly string[],
  options: {
    readonly bindings: ReactAppBindings | undefined;
    readonly title: string | undefined;
    readonly typings: string | undefined;
    readonly systemInstruction: string | undefined;
  },
): Promise<string> {
  if (generate.length === 1) {
    const fullPrompt = repairPrompt(source, problems, {
      bindings: options.bindings,
      title: options.title,
      includeRules: true,
      typings: options.typings,
    });
    return await (generate as (prompt: string) => Promise<string>)(fullPrompt);
  }
  const systemInstruction =
    options.systemInstruction ??
    repairSystemInstruction({
      bindings: options.bindings,
      typings: options.typings,
    });
  const userPrompt = repairPrompt(source, problems, {
    bindings: options.bindings,
    title: options.title,
    includeRules: false,
    typings: options.typings,
  });
  return await generate(userPrompt, systemInstruction);
}

/**
 * Asks a model to fix one failing React `EmbeddedWebApp` source, up to `maxAttempts` times.
 *
 * Each candidate is verified with {@link checkReactApp} and compiled with
 * `compiler`. The returned `source` and `compiled` are swapped only when a
 * candidate passes all checks (`ok: true`) or has strictly fewer problems than
 * the best seen so far without losing transpiled output.
 */
export async function repairReactApp(
  source: string,
  problems: readonly string[],
  options: RepairReactAppOptions,
): Promise<RepairResult> {
  const maxAttempts = options.maxAttempts ?? 2;
  const typeErrors = options.typeErrors ?? 'error';
  assertValidMaxAttempts(maxAttempts);
  assertValidTypeErrors(typeErrors);

  const started = performance.now();
  const compileFn = normalizeCompileFn(options.compiler);
  const {bindings, title, component, functions} = options;
  const typings = resolveTypings(options.typings, options.compiler);
  const declaredFunctions = functions !== undefined ? new Set(functions) : undefined;
  const declarations =
    bindings !== undefined && bindings.declarations.trim() ? bindings.declarations : undefined;

  let initialCompiled: string | null = options.initialCompiled ?? null;
  if (options.initialCompiled === undefined && component !== undefined) {
    const rawCompiled = component['compiled'];
    if (typeof rawCompiled === 'string') {
      initialCompiled = rawCompiled;
    }
  }

  let bestSource = source;
  let bestCompiled = initialCompiled;
  let bestProblems = [...problems];
  let currentSource = source;
  let currentProblems = [...problems];
  let finalOk = false;
  const attempts: RepairAttempt[] = [];
  const componentId =
    component !== undefined && typeof component['id'] === 'string' ? component['id'] : title;
  const cachedSystemInstruction =
    maxAttempts > 0 && options.generate.length !== 1
      ? repairSystemInstruction({bindings, typings})
      : undefined;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const sent = [...currentProblems];
    const modelStarted = performance.now();
    const reply = await callGenerate(options.generate, currentSource, currentProblems, {
      bindings,
      title,
      typings,
      systemInstruction: cachedSystemInstruction,
    });
    const modelMs = Math.round(performance.now() - modelStarted);
    const candidate = extractSource(reply);
    let compileMs = 0;
    let ok = false;

    if (candidate === null) {
      currentProblems = ['The reply had no code block. Reply with one ```tsx block.'];
    } else {
      const structuralProblems = checkCandidate(candidate, component, declaredFunctions, title);
      const compileStarted = performance.now();
      const compiled = compileFn(
        candidate,
        declarations !== undefined ? {bindings: declarations} : undefined,
      );
      compileMs = Math.round(performance.now() - compileStarted);
      const relevantCompileDiagnostics = compiled.diagnostics.filter(
        d => d.phase === 'transpile' || typeErrors === 'error',
      );
      const candidateProblems = [
        ...structuralProblems,
        ...relevantCompileDiagnostics.map(describeCompileDiagnostic),
      ];
      ok =
        candidateProblems.length === 0 &&
        (typeErrors === 'warning' ? compiled.compiled !== null : compiled.ok);
      currentSource = candidate;
      currentProblems = candidateProblems;

      // Swap only when the candidate passes all checks or strictly improves without losing JS.
      const isBetter =
        ok ||
        (candidateProblems.length < bestProblems.length &&
          (compiled.compiled !== null || bestCompiled === null));
      if (isBetter) {
        bestSource = candidate;
        bestCompiled = compiled.compiled;
        bestProblems = [...candidateProblems];
      }
    }

    attempts.push({
      attempt,
      problems: sent,
      modelMs,
      compileMs,
      ok,
      replyChars: reply.length,
    });

    if (ok) {
      finalOk = true;
      break;
    }
  }

  return {
    ok: finalOk,
    source: bestSource,
    compiled: bestCompiled,
    problems: bestProblems,
    attempts,
    totalMs: Math.round(performance.now() - started),
    componentId,
    surfaceId: undefined,
    firstProblems: [...problems],
    compileMs: 0,
  };
}

function slotKey(
  messageIndex: number,
  envelope: ReactAppComponentEnvelope,
  componentIndex: number,
): string {
  return `${messageIndex}:${envelope}:${componentIndex}`;
}

function hasCompilableOwnedReactApp(
  messages: readonly AgentToRendererMessage[],
  surfaceCatalogs: ReactAppTransformOptions['surfaceCatalogs'],
): boolean {
  const knownSurfaces = new Map<string, string | null>(
    surfaceCatalogs === undefined
      ? []
      : surfaceCatalogs instanceof Map
        ? surfaceCatalogs
        : Object.entries(surfaceCatalogs),
  );
  for (const raw of messages) {
    const msg = raw as unknown as Record<string, unknown>;
    const deleted = msg['deleteSurface'];
    if (isRecord(deleted) && typeof deleted['surfaceId'] === 'string') {
      knownSurfaces.delete(deleted['surfaceId']);
    }
    const created = msg['createSurface'];
    if (isRecord(created) && typeof created['surfaceId'] === 'string') {
      const catalogId = typeof created['catalogId'] === 'string' ? created['catalogId'] : null;
      knownSurfaces.set(created['surfaceId'], catalogId);
    }
    for (const envelope of COMPONENT_ENVELOPES) {
      const body = msg[envelope];
      if (!isRecord(body)) {
        continue;
      }
      const surfaceId = typeof body['surfaceId'] === 'string' ? body['surfaceId'] : undefined;
      const components = body['components'];
      if (!Array.isArray(components)) {
        continue;
      }
      for (const component of components) {
        if (!isRecord(component) || component['component'] !== EMBEDDED_WEB_APP_COMPONENT) {
          continue;
        }
        const source = component['source'];
        if (typeof source !== 'string' || !source.trim()) {
          continue;
        }
        const rawCatalogId = component['@catalogId'] ?? component['catalogId'];
        if (rawCatalogId !== undefined && rawCatalogId !== null) {
          if (rawCatalogId === EMBEDDED_WEB_APP_CATALOG_ID) {
            return true;
          }
          continue;
        }
        if (surfaceId === undefined) {
          return true;
        }
        if (knownSurfaces.has(surfaceId)) {
          const surfaceCatalog = knownSurfaces.get(surfaceId);
          if (surfaceCatalog === null || surfaceCatalog === EMBEDDED_WEB_APP_CATALOG_ID) {
            return true;
          }
        }
      }
    }
  }
  return false;
}

/**
 * Compiles all React `EmbeddedWebApp` components in `messages` and repairs every component
 * that fails structural checks, transpilation, or type-checking.
 *
 * Repairs run concurrently across failing components, and improved `source` and
 * `compiled` values are written back into each component's exact
 * `(messageIndex, envelope, componentIndex)` slot without mutating `messages`.
 */
export async function compileAndRepair(
  messages: readonly AgentToRendererMessage[],
  options: CompileAndRepairOptions,
): Promise<CompileAndRepairResult> {
  const maxAttempts = options.maxAttempts ?? 2;
  assertValidMaxAttempts(maxAttempts);

  if (
    options.transformer !== undefined &&
    options.bindings !== undefined &&
    options.bindings.declarations !== options.transformer.bindings?.declarations
  ) {
    throw new Error(
      'compileAndRepair received both `transformer` and a different `bindings`; configure `bindings` on the ReactAppTransformer instead.',
    );
  }

  const compileFn = normalizeCompileFn(options.compiler);
  const transformer =
    options.transformer ??
    new ReactAppTransformer({compile: compileFn, bindings: options.bindings});
  const bindings = options.bindings ?? transformer.bindings;
  const typings = resolveTypings(options.typings, options.compiler);

  const processed = transformer.process(
    messages,
    options.surfaceCatalogs !== undefined ? {surfaceCatalogs: options.surfaceCatalogs} : undefined,
  );
  if (
    options.transformer !== undefined &&
    processed.compiles.length === 0 &&
    hasCompilableOwnedReactApp(messages, options.surfaceCatalogs)
  ) {
    throw new Error('compileAndRepair requires a ReactAppTransformer configured with `compile`.');
  }

  const failing = processed.compiles.filter(
    item => !item.ok && !item.diagnostics.some(d => d.code === 'compile_unavailable'),
  );
  if (failing.length === 0) {
    return {messages: processed.messages, repairs: []};
  }

  const repairList = await Promise.all(
    failing.map(async item => {
      const repaired = await repairReactApp(
        item.source,
        item.diagnostics.map(d => d.message),
        {
          generate: options.generate,
          compiler: compileFn,
          bindings,
          maxAttempts,
          title: item.componentId,
          component: item.component,
          functions: transformer.declaredFunctions,
          initialCompiled: item.result.compiled,
          typings,
          typeErrors: transformer.typeErrors,
        },
      );
      return {
        ...repaired,
        componentId: item.componentId,
        surfaceId: item.surfaceId,
        compileMs: item.result.timings?.totalMs ?? 0,
      };
    }),
  );

  const bySlot = new Map<string, {readonly item: ReactAppCompile; readonly repair: RepairResult}>();
  for (const [index, item] of failing.entries()) {
    const repair = repairList[index];
    if (repair !== undefined) {
      bySlot.set(slotKey(item.messageIndex, item.envelope, item.componentIndex), {
        item,
        repair,
      });
    }
  }

  const out: AgentToRendererMessage[] = [];
  for (const [messageIndex, original] of processed.messages.entries()) {
    const originalRecord = original as unknown as Record<string, unknown>;
    const hasSlot = COMPONENT_ENVELOPES.some(envelope => {
      const body = originalRecord[envelope];
      if (!isRecord(body) || !Array.isArray(body['components'])) {
        return false;
      }
      return body['components'].some((_, componentIndex) =>
        bySlot.has(slotKey(messageIndex, envelope, componentIndex)),
      );
    });
    if (!hasSlot) {
      out.push(original);
      continue;
    }

    const msg = structuredClone(original) as unknown as Record<string, unknown>;
    let changed = false;
    for (const envelope of COMPONENT_ENVELOPES) {
      const body = msg[envelope];
      if (!isRecord(body)) {
        continue;
      }
      const components = body['components'];
      if (!Array.isArray(components)) {
        continue;
      }
      for (const [componentIndex, component] of components.entries()) {
        if (!isRecord(component)) {
          continue;
        }
        const entry = bySlot.get(slotKey(messageIndex, envelope, componentIndex));
        if (entry === undefined) {
          continue;
        }
        const {item, repair} = entry;
        if (repair.source === item.source && repair.compiled === item.result.compiled) {
          continue;
        }
        let updated: Record<string, unknown> = {
          ...component,
          source: repair.source,
        };
        delete updated['compiled'];
        updated = ReactAppTransformer.fillAllowlists(updated);
        const hasStructuralError =
          !repair.ok &&
          checkReactApp(updated, {functions: transformer.declaredFunctions}).length > 0;
        if (repair.compiled !== null && !hasStructuralError) {
          updated['compiled'] = repair.compiled;
        }
        components[componentIndex] = updated;
        changed = true;
      }
    }
    out.push(changed ? (msg as unknown as AgentToRendererMessage) : original);
  }
  return {messages: out, repairs: repairList};
}
