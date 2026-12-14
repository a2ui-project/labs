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

/** Catalog and message transformer that checks and optionally compiles React `EmbeddedWebApp` components. */

import type {CatalogApi} from '@a2ui/web_core/catalog';
import {A2uiCatalogError} from '@a2ui/web_core/errors';
import {isAtLeastVersion} from '@a2ui/web_core/semver';
import type {AgentToRendererMessage} from '@a2ui/web_core/v1_0';

import type {ReactAppBindings} from './bindings.js';
import {
  EMBEDDED_WEB_APP_CATALOG_ID,
  EMBEDDED_WEB_APP_COMPONENT,
  reactAppCatalog,
} from './catalog.js';
import {ReactAppDiagnostic, ReactAppValidationError, checkReactAppWithAnalysis} from './checks.js';
import {
  type EnvelopeComponentEntry,
  type ReactAppComponentEnvelope,
  iterEnvelopeComponents,
} from './envelopes.js';
import {isRecord, selectFunctions} from './schema_ts.js';
import {
  A2UI_MODULE_EXPORT_SET,
  type ReactAppSourceFacts,
  analyzeReactAppSource,
  reactAppSourceFacts,
} from './source.js';

export type {ReactAppComponentEnvelope};

const MAX_TRACKED_SURFACES = 256;

const ALLOWLIST_PROPS = ['dataPaths', 'functions', 'actions'] as const;

let cachedComponentProperties: ReadonlySet<string> | undefined;

function componentProperties(): ReadonlySet<string> {
  if (cachedComponentProperties === undefined) {
    const doc = reactAppCatalog().toJson();
    const components = isRecord(doc['components']) ? doc['components'] : undefined;
    const schema =
      components && isRecord(components[EMBEDDED_WEB_APP_COMPONENT])
        ? components[EMBEDDED_WEB_APP_COMPONENT]
        : undefined;
    const properties = schema && isRecord(schema['properties']) ? schema['properties'] : {};
    cachedComponentProperties = new Set(Object.keys(properties));
  }
  return cachedComponentProperties;
}

function derivedAllowlists(
  facts: ReactAppSourceFacts,
  allowedFunctions?: ReadonlySet<string>,
): Record<string, string[] | null> {
  return {
    dataPaths: facts.dynamicPaths ? null : [...facts.paths].sort(),
    functions: facts.dynamicFunctions
      ? null
      : [...facts.calledFunctions]
          .filter(
            name =>
              !A2UI_MODULE_EXPORT_SET.has(name) &&
              (allowedFunctions === undefined || allowedFunctions.has(name)),
          )
          .sort(),
    actions: facts.dynamicActions ? null : [...facts.actions].sort(),
  };
}

function missingAllowlistProps(component: Readonly<Record<string, unknown>>): string[] {
  const declared = componentProperties();
  return ALLOWLIST_PROPS.filter(
    prop =>
      declared.has(prop) && (!Object.hasOwn(component, prop) || component[prop] === undefined),
  );
}

function computeAllowlistAdditions(
  component: Readonly<Record<string, unknown>>,
  precomputedFacts?: ReactAppSourceFacts,
  allowedFunctions?: ReadonlySet<string>,
): Record<string, string[]> | undefined {
  const source = component['source'];
  if (typeof source !== 'string') {
    return undefined;
  }
  const missing = missingAllowlistProps(component);
  if (missing.length === 0) {
    return undefined;
  }
  const derived = derivedAllowlists(
    precomputedFacts ?? reactAppSourceFacts(source),
    allowedFunctions,
  );
  // A missing list already means an empty one to the surface.
  const additions: Record<string, string[]> = {};
  for (const prop of missing) {
    const values = derived[prop];
    if (values !== null && values.length > 0) {
      additions[prop] = values;
    }
  }
  return Object.keys(additions).length > 0 ? additions : undefined;
}

/** Where a compiler diagnostic originates. */
export type CompileDiagnosticPhase = 'transpile' | 'type';

/** One problem reported by a pluggable compiler; positions are 1-based. */
export interface CompileDiagnostic {
  readonly phase: CompileDiagnosticPhase;
  readonly message: string;
  readonly line: number;
  readonly column: number;
  readonly code?: number | undefined;
}

/** Formats a {@link CompileDiagnostic} as `line:column [TS<code> ]message`. */
export function describeCompileDiagnostic(diagnostic: CompileDiagnostic): string {
  const prefix = diagnostic.code ? `TS${diagnostic.code} ` : '';
  return `${diagnostic.line}:${diagnostic.column} ${prefix}${diagnostic.message}`;
}

/** Result returned by a pluggable compiler for one ReactApp source. */
export interface CompileResult {
  readonly ok: boolean;
  readonly compiled: string | null;
  readonly diagnostics: readonly CompileDiagnostic[];
  readonly timings?:
    | {
        readonly transpileMs: number;
        readonly typecheckMs: number;
        readonly totalMs: number;
      }
    | undefined;
}

/** Options passed to a pluggable compiler callback. */
export interface ReactAppCompileOptions {
  readonly bindings?: string | undefined;
  readonly skipTypeCheck?: boolean | undefined;
}

/** Synchronous compile callback accepted by {@link ReactAppTransformer}. */
export type ReactAppCompileFn = (source: string, options?: ReactAppCompileOptions) => CompileResult;

/** Object compiler shape (for example from `@a2ui-labs/react-app-compiler`). */
export interface ReactAppCompilerLike {
  compile(source: string, options?: ReactAppCompileOptions): CompileResult;
}

/** Turns a compiler diagnostic into a {@link ReactAppDiagnostic} on `source`. */
export function compileDiagnostic(
  diagnostic: CompileDiagnostic,
  context: {
    readonly componentId?: string | undefined;
    readonly surfaceId?: string | undefined;
  } = {},
): ReactAppDiagnostic {
  return new ReactAppDiagnostic({
    code: diagnostic.phase === 'transpile' ? 'compile_error' : 'type_error',
    message: `line ${diagnostic.line}, column ${diagnostic.column}: ${diagnostic.message}`,
    propertyName: 'source',
    componentId: context.componentId,
    surfaceId: context.surfaceId,
  });
}

/** Record of compiling one `ReactApp` component inside {@link ReactAppTransformer}. */
export interface ReactAppCompile {
  readonly componentId: string | undefined;
  readonly surfaceId: string | undefined;
  readonly source: string;
  readonly result: CompileResult;
  readonly diagnostics: readonly ReactAppDiagnostic[];
  readonly messageIndex: number;
  readonly envelope: ReactAppComponentEnvelope;
  readonly componentIndex: number;
  readonly component: Readonly<Record<string, unknown>>;
  readonly ok: boolean;
}

/** What {@link ReactAppTransformer.process} returns. */
export interface ReactAppTransportResult {
  readonly messages: AgentToRendererMessage[];
  readonly diagnostics: ReactAppDiagnostic[];
  readonly compiles: ReactAppCompile[];
}

/** Policy when a `ReactApp` component fails checks in {@link ReactAppTransformer.transformToTransport}. */
export type ReactAppErrorPolicy = 'passthrough' | 'raise';

/** Policy for TypeScript type errors reported by a configured compiler. */
export type ReactAppTypeErrorPolicy = 'error' | 'warning';

/** Configuration options for {@link ReactAppTransformer}. */
export interface ReactAppTransformerOptions {
  /** Defaults to `'passthrough'`. */
  readonly onError?: ReactAppErrorPolicy | undefined;
  /** Optional compiler callback or `{compile}` instance that transpiles and type-checks `source`. */
  readonly compile?: ReactAppCompileFn | ReactAppCompilerLike | undefined;
  /** Declarations of `a2ui:bindings`, forwarded to `compile` when non-empty. */
  readonly bindings?: ReactAppBindings | undefined;
  /**
   * Function names an app may call, matching `reactAppPrompt` and `reactAppBindings`.
   * Omit to authorize every declared function callable by default (not `agentOnly`,
   * not requiring user activation, not a validation check).
   */
  readonly functions?: readonly string[] | undefined;
  /** Defaults to `'error'`. Transpile errors always fail the check. */
  readonly typeErrors?: ReactAppTypeErrorPolicy | undefined;
}

/** Per-call options for `transformToTransport`, `check`, and `process`. */
export interface ReactAppTransformOptions {
  /**
   * Optional `surfaceId -> default catalogId | null` map. When provided, surface
   * tracking updates a copy instead of mutating the transformer's session state.
   */
  readonly surfaceCatalogs?:
    | ReadonlyMap<string, string | null>
    | Readonly<Record<string, string | null>>
    | undefined;
}

function toSurfaceMap(
  input: ReadonlyMap<string, string | null> | Readonly<Record<string, string | null>>,
): Map<string, string | null> {
  if (input instanceof Map) {
    return new Map(input);
  }
  return new Map(Object.entries(input));
}

function normalizeCompileFn(
  compiler: ReactAppCompileFn | ReactAppCompilerLike | undefined,
): ReactAppCompileFn | undefined {
  if (compiler === undefined) {
    return undefined;
  }
  if (typeof compiler === 'function') {
    return compiler;
  }
  return (source, options) => compiler.compile(source, options);
}

/**
 * Adds the ReactApp catalog to the inference catalogs and checks outbound apps.
 *
 * Strips any model-supplied `compiled`, fills in missing allowlists
 * (`dataPaths`, `functions`, `actions`) when the source names everything with
 * string literals, runs {@link checkReactApp}, and optionally invokes a
 * pluggable compiler to populate `compiled`.
 *
 * Tracks each surface's default catalog from `createSurface` and
 * `deleteSurface` messages, so use one instance per session or pass
 * `surfaceCatalogs` per call.
 */
export class ReactAppTransformer {
  readonly onError: ReactAppErrorPolicy;
  readonly bindings: ReactAppBindings | undefined;
  readonly typeErrors: ReactAppTypeErrorPolicy;

  private readonly compileFn: ReactAppCompileFn | undefined;
  private readonly configuredFunctions: readonly string[] | undefined;
  private readonly surfaceCatalogs = new Map<string, string | null>();
  private declaredFunctionsSet: ReadonlySet<string> | undefined;
  private lastResultValue: ReactAppTransportResult | undefined;

  constructor(options: ReactAppTransformerOptions = {}) {
    const onError = options.onError ?? 'passthrough';
    const typeErrors = options.typeErrors ?? 'error';
    if (onError !== 'passthrough' && onError !== 'raise') {
      throw new RangeError(
        `Invalid onError policy ${JSON.stringify(onError)}; expected 'passthrough' or 'raise'.`,
      );
    }
    if (typeErrors !== 'error' && typeErrors !== 'warning') {
      throw new RangeError(
        `Invalid typeErrors policy ${JSON.stringify(typeErrors)}; expected 'error' or 'warning'.`,
      );
    }
    this.onError = onError;
    this.compileFn = normalizeCompileFn(options.compile);
    this.configuredFunctions = options.functions !== undefined ? [...options.functions] : undefined;
    this.bindings = options.bindings;
    this.typeErrors = typeErrors;
  }

  /** Whether this transformer was configured with a `compile` callback or compiler instance. */
  get hasCompiler(): boolean {
    return this.compileFn !== undefined;
  }

  /** The functions an app may call, once {@link transformCatalogs} has run. */
  get declaredFunctions(): ReadonlySet<string> | undefined {
    return this.declaredFunctionsSet;
  }

  /** The result of the most recent {@link process} call, if any. */
  get lastResult(): ReactAppTransportResult | undefined {
    return this.lastResultValue;
  }

  /**
   * Returns `catalogs` with the embedded web app catalog added if missing.
   *
   * @throws {A2uiCatalogError} If any catalog targets a protocol version before v1.0,
   *   or if the configured `functions` option names a function no catalog declares.
   */
  transformCatalogs(catalogs: readonly CatalogApi[]): CatalogApi[] {
    for (const catalog of catalogs) {
      if (catalog.protocolVersion && !isAtLeastVersion(catalog.protocolVersion, '1.0')) {
        const bareVersion = catalog.protocolVersion.replace(/^v/i, '');
        throw new A2uiCatalogError(
          `Catalog '${catalog.id}' targets A2UI v${bareVersion}, but EmbeddedWebApp needs v1.0 or` +
            ' later, where a surface mixes catalogs.',
        );
      }
    }
    const out = [...catalogs];
    if (!out.some(catalog => catalog.id === EMBEDDED_WEB_APP_CATALOG_ID)) {
      out.push(reactAppCatalog());
    }
    this.declaredFunctionsSet = new Set(selectFunctions(out, this.configuredFunctions).names);
    return out;
  }

  /** Returns the catalog unchanged. */
  transformToInferenceCatalog(catalog: CatalogApi): CatalogApi {
    return catalog;
  }

  /** Returns the messages unchanged (shallow copy). */
  transformToInference(messages: readonly AgentToRendererMessage[]): AgentToRendererMessage[] {
    return [...messages];
  }

  /**
   * Checks and optionally compiles outbound `ReactApp` components.
   *
   * @throws {ReactAppValidationError} If `onError` is `'raise'` and any
   *   actionable diagnostic (anything other than `compile_unavailable`) is found.
   */
  transformToTransport(
    messages: readonly AgentToRendererMessage[],
    options: ReactAppTransformOptions = {},
  ): AgentToRendererMessage[] {
    const result = this.process(messages, options);
    const actionable = result.diagnostics.filter(d => d.code !== 'compile_unavailable');
    if (actionable.length > 0) {
      if (this.onError === 'raise') {
        throw new ReactAppValidationError(actionable);
      }
      console.warn(
        `Sending EmbeddedWebApp components that failed their checks:\n${actionable.map(d => `- ${d.describe()}`).join('\n')}`,
      );
    }
    return result.messages;
  }

  /** Returns all diagnostics without mutating session state or applying `onError`. */
  check(
    messages: readonly AgentToRendererMessage[],
    options: ReactAppTransformOptions = {},
  ): ReactAppDiagnostic[] {
    return this.runProcess(
      messages,
      {...options, surfaceCatalogs: options.surfaceCatalogs ?? this.surfaceCatalogs},
      false,
    ).diagnostics;
  }

  /**
   * Runs structural checks, strips model-supplied `compiled`, fills missing
   * literal allowlists, and invokes the configured compiler if present.
   */
  process(
    messages: readonly AgentToRendererMessage[],
    options: ReactAppTransformOptions = {},
  ): ReactAppTransportResult {
    return this.runProcess(messages, options, true);
  }

  /**
   * Returns `component` with missing allowlists filled in from string-literal
   * uses in `source`, or `component` unchanged if nothing can be added.
   *
   * When `options.functions` is provided, only function names in that set are
   * copied into `functions`, matching {@link process}.
   */
  static fillAllowlists(
    component: Readonly<Record<string, unknown>>,
    options?: {readonly functions?: ReadonlySet<string> | undefined},
  ): Record<string, unknown> {
    const additions = computeAllowlistAdditions(component, undefined, options?.functions);
    if (additions === undefined) {
      return component as Record<string, unknown>;
    }
    return {...structuredClone(component), ...additions};
  }

  private runProcess(
    messages: readonly AgentToRendererMessage[],
    options: ReactAppTransformOptions,
    recordLastResult: boolean,
  ): ReactAppTransportResult {
    const surfaces =
      options.surfaceCatalogs !== undefined
        ? toSurfaceMap(options.surfaceCatalogs)
        : this.surfaceCatalogs;
    const out: AgentToRendererMessage[] = [];
    const diagnostics: ReactAppDiagnostic[] = [];
    const compiles: ReactAppCompile[] = [];

    for (let messageIndex = 0; messageIndex < messages.length; messageIndex++) {
      const original = messages[messageIndex];
      const originalRecord = original as unknown as Record<string, unknown>;
      ReactAppTransformer.trackSurfaces(originalRecord, surfaces);
      if (!ReactAppTransformer.hasOwnedComponent(originalRecord, surfaces)) {
        out.push(original);
        continue;
      }
      const msg = structuredClone(original) as unknown as Record<string, unknown>;
      let changed = false;

      for (const entry of iterEnvelopeComponents(msg)) {
        if (!ReactAppTransformer.owns(entry.component, entry.surfaceId, surfaces)) {
          continue;
        }
        if (this.processComponent(entry, entry.component, messageIndex, diagnostics, compiles)) {
          changed = true;
        }
      }
      out.push(changed ? (msg as unknown as AgentToRendererMessage) : original);
    }

    const result: ReactAppTransportResult = {messages: out, diagnostics, compiles};
    if (recordLastResult) {
      this.lastResultValue = result;
    }
    return result;
  }

  private processComponent(
    entry: EnvelopeComponentEntry,
    rawComponent: Record<string, unknown>,
    messageIndex: number,
    diagnostics: ReactAppDiagnostic[],
    compiles: ReactAppCompile[],
  ): boolean {
    let component = rawComponent;
    let changed = false;

    if (Object.hasOwn(component, 'compiled')) {
      const {compiled: _compiled, ...stripped} = component;
      component = stripped;
      entry.components[entry.componentIndex] = component;
      changed = true;
    }

    const source = component['source'];
    const analysis =
      typeof source === 'string' && source.trim() ? analyzeReactAppSource(source) : undefined;
    const additions = computeAllowlistAdditions(
      component,
      analysis?.facts,
      this.declaredFunctionsSet,
    );
    if (additions !== undefined) {
      Object.assign(component, additions);
      changed = true;
    }

    const found = checkReactAppWithAnalysis(
      component,
      {surfaceId: entry.surfaceId, functions: this.declaredFunctionsSet},
      analysis,
    );
    if (this.compileFn === undefined || analysis === undefined) {
      diagnostics.push(...found);
      return changed;
    }

    const compiled = this.compileComponent(this.compileFn, component, entry.surfaceId, {
      structural: found,
      messageIndex,
      envelope: entry.envelope,
      componentIndex: entry.componentIndex,
    });
    compiles.push(compiled);
    diagnostics.push(...compiled.diagnostics);
    if (
      compiled.ok &&
      typeof compiled.result.compiled === 'string' &&
      compiled.result.compiled.length > 0
    ) {
      component['compiled'] = compiled.result.compiled;
      changed = true;
    }
    return changed;
  }

  private compileComponent(
    compileFn: ReactAppCompileFn,
    component: Readonly<Record<string, unknown>>,
    surfaceId: string | undefined,
    meta: {
      readonly structural: readonly ReactAppDiagnostic[];
      readonly messageIndex: number;
      readonly envelope: ReactAppComponentEnvelope;
      readonly componentIndex: number;
    },
  ): ReactAppCompile {
    const rawId = component['id'];
    const componentId = typeof rawId === 'string' ? rawId : undefined;
    const source = String(component['source'] ?? '');
    const snapshot: Record<string, unknown> = {...component};
    const bindingsDts =
      this.bindings !== undefined && this.bindings.declarations.trim()
        ? this.bindings.declarations
        : undefined;

    let result: CompileResult;
    try {
      result = compileFn(source, bindingsDts !== undefined ? {bindings: bindingsDts} : undefined);
    } catch (error: unknown) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      console.warn(
        `EmbeddedWebApp ${JSON.stringify(componentId)} could not be compiled on the server` +
          ` (${errorMessage}); sending without compiled so the frame transpiles it.`,
      );
      const unavailable = new ReactAppDiagnostic({
        code: 'compile_unavailable',
        message: errorMessage,
        propertyName: 'source',
        componentId,
        surfaceId,
      });
      const combined = [...meta.structural, unavailable];
      return {
        componentId,
        surfaceId,
        source,
        result: {ok: false, compiled: null, diagnostics: []},
        diagnostics: combined,
        messageIndex: meta.messageIndex,
        envelope: meta.envelope,
        componentIndex: meta.componentIndex,
        component: snapshot,
        ok: combined.length === 0,
      };
    }

    const compileDiags = result.diagnostics
      .filter(d => d.phase === 'transpile' || this.typeErrors === 'error')
      .map(d => compileDiagnostic(d, {componentId, surfaceId}));
    const combined = [...meta.structural, ...compileDiags];

    if (this.typeErrors === 'warning' && result.diagnostics.some(d => d.phase === 'type')) {
      console.warn(
        `EmbeddedWebApp '${componentId ?? '?'}' has type errors:\n${result.diagnostics.map(describeCompileDiagnostic).join('\n')}`,
      );
    }
    if (
      combined.length === 0 &&
      typeof result.compiled === 'string' &&
      result.compiled.length > 0
    ) {
      snapshot['compiled'] = result.compiled;
    }

    return {
      componentId,
      surfaceId,
      source,
      result,
      diagnostics: combined,
      messageIndex: meta.messageIndex,
      envelope: meta.envelope,
      componentIndex: meta.componentIndex,
      component: snapshot,
      ok: combined.length === 0,
    };
  }

  private static trackSurfaces(
    msg: Readonly<Record<string, unknown>>,
    surfaces: Map<string, string | null>,
  ): void {
    const deleted = msg['deleteSurface'];
    if (isRecord(deleted) && typeof deleted['surfaceId'] === 'string') {
      surfaces.delete(deleted['surfaceId']);
    }
    const created = msg['createSurface'];
    if (!isRecord(created)) {
      return;
    }
    const surfaceId = created['surfaceId'];
    if (typeof surfaceId !== 'string') {
      return;
    }
    const catalogId = typeof created['catalogId'] === 'string' ? created['catalogId'] : null;
    surfaces.delete(surfaceId);
    surfaces.set(surfaceId, catalogId);
    if (surfaces.size > MAX_TRACKED_SURFACES) {
      const evicted = surfaces.keys().next().value;
      if (evicted !== undefined) {
        surfaces.delete(evicted);
        console.warn(
          `Stopped tracking the oldest surface ${JSON.stringify(evicted)} (limit=${MAX_TRACKED_SURFACES})`,
        );
      }
    }
  }

  private static hasOwnedComponent(
    msg: Readonly<Record<string, unknown>>,
    surfaces: ReadonlyMap<string, string | null>,
  ): boolean {
    for (const entry of iterEnvelopeComponents(msg)) {
      if (ReactAppTransformer.owns(entry.component, entry.surfaceId, surfaces)) {
        return true;
      }
    }
    return false;
  }

  private static owns(
    component: unknown,
    surfaceId: string | undefined,
    surfaces: ReadonlyMap<string, string | null>,
  ): component is Record<string, unknown> {
    if (!isRecord(component) || component['component'] !== EMBEDDED_WEB_APP_COMPONENT) {
      return false;
    }
    const rawCatalogId = component['@catalogId'] ?? component['catalogId'];
    if (rawCatalogId !== undefined && rawCatalogId !== null) {
      return rawCatalogId === EMBEDDED_WEB_APP_CATALOG_ID;
    }
    if (surfaceId === undefined || !surfaces.has(surfaceId)) {
      return true;
    }
    const surfaceCatalog = surfaces.get(surfaceId);
    return surfaceCatalog === null || surfaceCatalog === EMBEDDED_WEB_APP_CATALOG_ID;
  }
}
