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

/** Structural checks of one React `EmbeddedWebApp` component, with structured diagnostics. */

import {hasForbiddenSegment, isPathAllowed} from '@a2ui-labs/app-bridge/host';
import {type A2uiErrorDetail, A2uiValidationError} from '@a2ui/web_core/errors';

import {
  A2UI_MODULE_EXPORT_SET,
  type ReactAppSourceAnalysis,
  type ReactAppSourceFacts,
  analyzeReactAppSource,
  matchOutsideStrings,
} from './source.js';

/** The modules a ReactApp may import, as the runtime's import map maps them. */
export const ALLOWED_MODULES = [
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  'a2ui',
  'a2ui:bindings',
] as const;

const ALLOWED_MODULE_SET: ReadonlySet<string> = new Set(ALLOWED_MODULES);

/** Stable identifier of the kind of problem found in a `ReactApp` component. */
export type ReactAppDiagnosticCode =
  | 'missing_source'
  | 'missing_default_export'
  | 'forbidden_import'
  | 'triple_quote'
  | 'invalid_data_paths'
  | 'invalid_functions'
  | 'invalid_actions'
  | 'compiled_set'
  | 'invalid_height'
  | 'forbidden_api'
  | 'misplaced_hook'
  | 'unknown_function'
  | 'unlisted_use'
  | 'missing_allowlist'
  | 'compile_error'
  | 'type_error'
  | 'compile_unavailable';

// `import x from "m"`, `import {a, b} from "m"`, `import "m"`, `export ... from "m"`.
const STATIC_IMPORT_RE =
  /(?:^|[\s;}])(?:import|export)\b(?:[\s\w{},*$]*?\bfrom)?\s*(['"])([^'"\n]+)\1/g;
const DYNAMIC_IMPORT_RE = /(?<![\w$.])import\s*\(\s*(?:(['"`])([^'"`\n]*)\1\s*\))?/g;
const REQUIRE_RE = /(?<![\w$.])require\s*\(/;
const DEFAULT_EXPORT_RE = /\bexport\s+default\b|\bexport\s*\{[^}]*\bas\s+default\b/;
const SEGMENT = String.raw`(?:[^~/]|~[01])*`;
// An absolute JSON pointer, or a path relative to the component's data context.
const DATA_PATH_RE = new RegExp(
  String.raw`^(?:(?:/${SEGMENT})*|(?:[^~/]|~[01])+(?:/${SEGMENT})*)$`,
);

const PROPERTY_ORDER = [
  'source',
  'dataPaths',
  'functions',
  'actions',
  'compiled',
  'height',
] as const;

const PROPERTY_ORDER_INDEX: ReadonlyMap<string, number> = new Map(
  PROPERTY_ORDER.map((name, index) => [name, index]),
);

const LIST_RULES: Readonly<Record<string, readonly [ReactAppDiagnosticCode, string]>> = {
  dataPaths: [
    'invalid_data_paths',
    '`dataPaths` must be a list of JSON pointers, such as `/loan/rate`',
  ],
  functions: ['invalid_functions', '`functions` must be a list of function names'],
  actions: ['invalid_actions', '`actions` must be a list of action names'],
};

const FORBIDDEN_API_HELP =
  "The app has no network access and can't leave its frame, so the browser" +
  ' blocks it. Get data through an agent function or the data model. If the' +
  " user asked for data you can't get, say so in your text; never simulate it.";

/** Fields required to construct a {@link ReactAppDiagnostic}. */
export interface ReactAppDiagnosticInit {
  readonly code: ReactAppDiagnosticCode;
  readonly message: string;
  readonly propertyName: string;
  readonly componentId?: string | undefined;
  readonly surfaceId?: string | undefined;
}

/** One problem found in a `ReactApp` component. */
export class ReactAppDiagnostic {
  /** A stable identifier of the kind of problem. */
  readonly code: ReactAppDiagnosticCode;
  /** What is wrong and how to fix it, written for the model. */
  readonly message: string;
  /** The component property the problem is in, such as `source`. */
  readonly propertyName: string;
  /** The component's `id`, if it has one. */
  readonly componentId: string | undefined;
  /** The surface the component is on, if known. */
  readonly surfaceId: string | undefined;

  constructor(init: ReactAppDiagnosticInit) {
    this.code = init.code;
    this.message = init.message;
    this.propertyName = init.propertyName;
    this.componentId = init.componentId;
    this.surfaceId = init.surfaceId;
  }

  /** The property's path, in the style of `A2uiErrorDetail.path`. */
  get path(): string {
    return `components.${this.componentId || '?'}.${this.propertyName}`;
  }

  /** Returns the diagnostic as an `A2uiErrorDetail`. */
  toErrorDetail(): A2uiErrorDetail {
    return {
      path: this.path,
      code: this.code,
      message: this.message,
      ...(this.surfaceId !== undefined ? {surfaceId: this.surfaceId} : {}),
    };
  }

  /** Returns a one-line description that names the component. */
  describe(): string {
    let where = `EmbeddedWebApp '${this.componentId || '?'}'`;
    if (this.surfaceId) {
      where += ` on surface '${this.surfaceId}'`;
    }
    return `${where}, \`${this.propertyName}\`: ${this.message}`;
  }
}

/**
 * Raised when React `EmbeddedWebApp` components fail their checks.
 *
 * The message lists every problem, so it can go back to the model as is in a
 * retry prompt. `diagnostics` holds the same problems as data.
 */
export class ReactAppValidationError extends A2uiValidationError {
  readonly diagnostics: readonly ReactAppDiagnostic[];
  override readonly details: readonly A2uiErrorDetail[];

  constructor(diagnostics: readonly ReactAppDiagnostic[]) {
    const list = [...diagnostics];
    const details = list.map(diagnostic => diagnostic.toErrorDetail());
    const count = list.length;
    const lines = [
      `The EmbeddedWebApp check found ${count} problem${count === 1 ? '' : 's'}:`,
      ...list.map(diagnostic => `- ${diagnostic.describe()}`),
    ];
    super(lines.join('\n'), details);
    this.name = 'ReactAppValidationError';
    this.diagnostics = list;
    this.details = details;
  }
}

/** Options for {@link checkReactApp}. */
export interface CheckReactAppOptions {
  /** The surface the component is on, for the diagnostics. */
  readonly surfaceId?: string | undefined;
  /**
   * The names of the functions the catalogs declare. Omit to skip checking
   * that called functions are declared.
   */
  readonly functions?: Iterable<string> | undefined;
}

type RawProblem = readonly [propertyName: string, code: ReactAppDiagnosticCode, message: string];

function formatValue(value: unknown): string {
  if (typeof value === 'number' && !Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (typeof value === 'boolean' || typeof value === 'number' || value === null) {
    return String(value);
  }
  if (value === undefined) {
    return 'undefined';
  }
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

function importedModules(code: string, masked: string): {modules: string[]; other: string[]} {
  const modules: string[] = [];
  for (const match of matchOutsideStrings(STATIC_IMPORT_RE, code, masked)) {
    modules.push(match[2]);
  }
  const other: string[] = [];
  for (const match of matchOutsideStrings(DYNAMIC_IMPORT_RE, code, masked)) {
    if (match[2] === undefined) {
      other.push('a dynamic `import()` of a computed module');
    } else {
      modules.push(match[2]);
    }
  }
  if (REQUIRE_RE.test(masked)) {
    other.push("`require()`, which the runtime doesn't define");
  }
  return {modules, other};
}

function checkSource(
  source: unknown,
  analysis?: ReactAppSourceAnalysis,
): Array<readonly [ReactAppDiagnosticCode, string]> {
  if (typeof source !== 'string' || !source.trim()) {
    return [['missing_source', "`source` must be the app's TSX code as a non-empty string."]];
  }
  const problems: Array<readonly [ReactAppDiagnosticCode, string]> = [];
  const {code, masked} = analysis ?? analyzeReactAppSource(source);
  if (!DEFAULT_EXPORT_RE.test(masked)) {
    problems.push([
      'missing_default_export',
      'The app must default-export its component: `export default function App() { ... }`.',
    ]);
  }
  const {modules, other} = importedModules(code, masked);
  const allowed = ALLOWED_MODULES.map(moduleName => `\`${moduleName}\``).join(', ');
  for (const moduleName of new Set(modules)) {
    if (!ALLOWED_MODULE_SET.has(moduleName)) {
      problems.push([
        'forbidden_import',
        `The app imports \`${moduleName}\`, but it can import only ${allowed}.`,
      ]);
    }
  }
  for (const load of other) {
    problems.push([
      'forbidden_import',
      `The app uses ${load}; import only ${allowed}, with static imports.`,
    ]);
  }
  if (source.includes('"""')) {
    problems.push([
      'triple_quote',
      'The code contains three double quotes in a row (`"""`), which ends' +
        ' the raw Express string early. Use single quotes or template' +
        ' literals instead.',
    ]);
  }
  return problems;
}

function checkStringList(
  value: unknown,
  prop: string,
): Array<readonly [ReactAppDiagnosticCode, string]> {
  const [code, what] = LIST_RULES[prop];
  const jsonPointers = prop === 'dataPaths';
  if (!Array.isArray(value)) {
    return [[code, `${what}.`]];
  }
  const problems: Array<readonly [ReactAppDiagnosticCode, string]> = [];
  for (const item of value) {
    if (typeof item !== 'string' || !item) {
      problems.push([code, `${what}; ${formatValue(item)} is not one.`]);
    } else if (jsonPointers && !DATA_PATH_RE.test(item)) {
      problems.push([
        code,
        `${what}; ${formatValue(item)} is not one. Start each path with \`/\` (or` +
          " leave it off for a path relative to the component's data" +
          ' context), and write `~` as `~0` and `/` inside a key as `~1`.',
      ]);
    } else if (jsonPointers && hasForbiddenSegment(item)) {
      problems.push([
        code,
        `${what}; ${formatValue(item)} contains a forbidden property segment` +
          ' (`__proto__`, `constructor`, or `prototype`).',
      ]);
    }
  }
  return problems;
}

function checkHeight(value: unknown): Array<readonly [ReactAppDiagnosticCode, string]> {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return [
      [
        'invalid_height',
        `\`height\` must be a positive number of CSS pixels, not ${formatValue(value)}.`,
      ],
    ];
  }
  return [];
}

function checkAllowlistCoverage(
  prop: string,
  used: readonly string[],
  dynamic: boolean,
  what: string,
  entries: unknown,
): RawProblem[] {
  if (!Array.isArray(entries)) {
    if (used.length === 0 && !dynamic) {
      return [];
    }
    return [
      [
        prop,
        'missing_allowlist',
        `\`${prop}\` is missing, and the surface refuses everything an` +
          ` EmbeddedWebApp doesn't list. List every one of the ${what} in` +
          ` \`${prop}\`.`,
      ],
    ];
  }
  const names = entries.filter((entry): entry is string => typeof entry === 'string');
  const found: RawProblem[] = [];
  for (const item of used) {
    const ok = prop === 'dataPaths' ? isPathAllowed(item, names) : names.includes(item);
    if (!ok) {
      found.push([
        prop,
        'unlisted_use',
        `The app uses \`${item}\`, but \`${prop}\` doesn't list it, so the` +
          ` surface will refuse it. Add it to \`${prop}\`.`,
      ]);
    }
  }
  return found;
}

function checkCoverage(
  facts: ReactAppSourceFacts,
  component: Readonly<Record<string, unknown>>,
  malformed: ReadonlySet<string>,
): RawProblem[] {
  const found: RawProblem[] = [];
  const uses: ReadonlyArray<
    readonly [prop: string, used: readonly string[], dynamic: boolean, what: string]
  > = [
    ['dataPaths', [...facts.paths].sort(), facts.dynamicPaths, 'paths it reads or writes'],
    [
      'functions',
      [...facts.calledFunctions].filter(name => !A2UI_MODULE_EXPORT_SET.has(name)).sort(),
      facts.dynamicFunctions,
      'functions it calls',
    ],
    ['actions', [...facts.actions].sort(), facts.dynamicActions, 'actions it dispatches'],
  ];
  for (const [prop, used, dynamic, what] of uses) {
    if (!malformed.has(prop)) {
      found.push(...checkAllowlistCoverage(prop, used, dynamic, what, component[prop]));
    }
  }
  return found;
}

function checkUses(
  facts: ReactAppSourceFacts,
  component: Readonly<Record<string, unknown>>,
  declaredFunctions: ReadonlySet<string> | undefined,
  malformed: ReadonlySet<string>,
): RawProblem[] {
  const found: RawProblem[] = [];
  for (const api of facts.forbiddenApis) {
    found.push(['source', 'forbidden_api', `The app uses ${api}. ${FORBIDDEN_API_HELP}`]);
  }
  for (const [hook, where] of facts.misplacedHooks) {
    found.push([
      'source',
      'misplaced_hook',
      `\`${hook}\` is called inside ${where}. Call hooks only at the top` +
        ' level of a component or custom hook, never inside effects,' +
        ' event handlers, loops or conditions; React stops the app with' +
        ' error #321 otherwise. To write a value from an effect or a' +
        ' handler, call the setter of a top-level `useData`.',
    ]);
  }
  const listed = component['functions'];
  const listedNames = Array.isArray(listed)
    ? listed.filter((name): name is string => typeof name === 'string')
    : [];
  const sources: ReadonlyArray<readonly [prop: string, names: readonly string[]]> = [
    ['source', [...facts.calledFunctions].sort()],
    ['functions', listedNames],
  ];
  const knownText =
    declaredFunctions !== undefined
      ? [...declaredFunctions]
          .sort()
          .map(name => `\`${name}\``)
          .join(', ') || 'none'
      : '';
  for (const [prop, names] of sources) {
    for (const name of names) {
      if (A2UI_MODULE_EXPORT_SET.has(name)) {
        found.push([
          prop,
          'unknown_function',
          `\`${name}\` is a function of the \`a2ui\` module, not a catalog` +
            ` function: import it from 'a2ui' and call \`${name}(...)\`` +
            ' directly. Only catalog functions go through' +
            ' `callFunction`, `useFunction`, `a2ui:bindings` or' +
            ' `functions`.',
        ]);
      } else if (declaredFunctions !== undefined && !declaredFunctions.has(name)) {
        found.push([
          prop,
          'unknown_function',
          `\`${name}\` isn't a function the catalogs declare. The app can` +
            ` call only these: ${knownText}.`,
        ]);
      }
    }
  }
  found.push(...checkCoverage(facts, component, malformed));
  return found;
}

function checkDeclaredLists(component: Readonly<Record<string, unknown>>): RawProblem[] {
  const lists: RawProblem[] = [];
  for (const prop of Object.keys(LIST_RULES)) {
    if (Object.hasOwn(component, prop) && component[prop] !== undefined) {
      for (const [code, message] of checkStringList(component[prop], prop)) {
        lists.push([prop, code, message]);
      }
    }
  }
  return lists;
}

function checkExtraProperties(component: Readonly<Record<string, unknown>>): RawProblem[] {
  const found: RawProblem[] = [];
  if (Object.hasOwn(component, 'compiled') && component['compiled'] !== undefined) {
    found.push([
      'compiled',
      'compiled_set',
      "Don't set `compiled`; the agent server fills it in after checking `source`.",
    ]);
  }
  if (Object.hasOwn(component, 'height') && component['height'] !== undefined) {
    for (const [code, message] of checkHeight(component['height'])) {
      found.push(['height', code, message]);
    }
  }
  return found;
}

/**
 * Internal entry point for {@link checkReactApp} that reuses a precomputed
 * {@link ReactAppSourceAnalysis} so callers like `ReactAppTransformer` scan `source` once.
 */
export function checkReactAppWithAnalysis(
  component: Readonly<Record<string, unknown>>,
  options: CheckReactAppOptions = {},
  analysis?: ReactAppSourceAnalysis,
): ReactAppDiagnostic[] {
  const {surfaceId, functions} = options;
  const declaredFunctions = functions !== undefined ? new Set(functions) : undefined;
  const source = component['source'];
  const effectiveAnalysis =
    analysis ??
    (typeof source === 'string' && source.trim() ? analyzeReactAppSource(source) : undefined);
  const found: RawProblem[] = checkSource(source, effectiveAnalysis).map(([code, message]) => [
    'source',
    code,
    message,
  ]);
  const lists = checkDeclaredLists(component);
  if (effectiveAnalysis !== undefined) {
    const malformed = new Set(lists.map(([prop]) => prop));
    found.push(...checkUses(effectiveAnalysis.facts, component, declaredFunctions, malformed));
  }
  found.push(...lists, ...checkExtraProperties(component));
  const fallbackRank = PROPERTY_ORDER.length;
  found.sort(
    (a, b) =>
      (PROPERTY_ORDER_INDEX.get(a[0]) ?? fallbackRank) -
      (PROPERTY_ORDER_INDEX.get(b[0]) ?? fallbackRank),
  );
  const rawId = component['id'];
  const componentId = typeof rawId === 'string' ? rawId : undefined;
  return found.map(
    ([propertyName, code, message]) =>
      new ReactAppDiagnostic({
        code,
        message,
        propertyName,
        componentId,
        surfaceId,
      }),
  );
}

/**
 * Checks the structure of one `ReactApp` component without a TypeScript toolchain.
 *
 * Returns every problem found, in property order; empty when the component passes.
 */
export function checkReactApp(
  component: Readonly<Record<string, unknown>>,
  options: CheckReactAppOptions = {},
): ReactAppDiagnostic[] {
  return checkReactAppWithAnalysis(component, options);
}
