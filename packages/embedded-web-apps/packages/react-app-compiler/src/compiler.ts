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
 * Server-side compiler for React `EmbeddedWebApp` sources.
 *
 * Transpiles TSX with Sucrase using the frame runtime's options so the output
 * can populate a component's `compiled` property and let the frame skip
 * in-browser transpilation. Then type-checks the source with a warm TypeScript
 * language service against `@a2ui-labs/react-app-runtime`'s `a2ui.d.ts`,
 * `@types/react`, and the per-request `a2ui:bindings` declarations. Library
 * files are parsed once and reused across calls, so warm checks cost only the
 * app source itself.
 */

import {readFileSync, realpathSync} from 'node:fs';
import {createRequire} from 'node:module';
import {dirname, join, resolve, sep} from 'node:path';

import type {ReactAppCompilerLike} from '@a2ui-labs/react-app-agent';
import {transform} from 'sucrase';
import ts from 'typescript';

const require = createRequire(import.meta.url);

/** Where a diagnostic originates. */
export type DiagnosticPhase = 'transpile' | 'type';

/** One problem in the app source; positions are 1-based. */
export interface CompileDiagnostic {
  readonly phase: DiagnosticPhase;
  readonly message: string;
  readonly line: number;
  readonly column: number;
  /** The TypeScript error code, for type errors. */
  readonly code?: number | undefined;
}

/** Breakdown of a single compile call's wall-clock latency in milliseconds. */
export interface CompileTimings {
  readonly transpileMs: number;
  readonly typecheckMs: number;
  readonly totalMs: number;
}

/** Outcome of {@link ReactAppCompiler.compile}. */
export interface CompileResult {
  /** Whether the source transpiled and type-checked without errors. */
  readonly ok: boolean;
  /** The transpiled ES module, when Sucrase succeeded (even with type errors). */
  readonly compiled: string | null;
  readonly diagnostics: readonly CompileDiagnostic[];
  readonly timings: CompileTimings;
}

/** Per-call options for {@link ReactAppCompiler.compile}. */
export interface CompileOptions {
  /** Declarations of the `a2ui:bindings` module the app may import. */
  readonly bindings?: string | undefined;
  /** Skip the type check (transpile only). */
  readonly skipTypeCheck?: boolean | undefined;
}

/** Options for {@link ReactAppCompiler} and {@link createReactAppCompiler}. */
export interface ReactAppCompilerOptions {
  /** Path of the `a2ui` module declarations; defaults to the runtime package's `a2ui.d.ts`. */
  readonly typingsPath?: string | undefined;
  /** Inline `a2ui` module declarations; takes precedence over `typingsPath` when set. */
  readonly typings?: string | undefined;
}

const TYPE_CHECK_LIBS = Object.freeze(['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts']);
const TYPE_CHECK_TYPES: readonly string[] = Object.freeze([]);

/**
 * Compiler options for the type check. Strict, except for implicit `any`: models
 * leave callback parameters of chart libraries untyped, which never fails at runtime.
 */
export const TYPE_CHECK_OPTIONS: Readonly<ts.CompilerOptions> = Object.freeze({
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  jsx: ts.JsxEmit.ReactJSX,
  lib: TYPE_CHECK_LIBS as string[],
  strict: true,
  noImplicitAny: false,
  noEmit: true,
  skipLibCheck: true,
  isolatedModules: true,
  allowJs: false,
  types: TYPE_CHECK_TYPES as string[],
});

/**
 * Keeps habits from Node-flavored React code from failing the check: models type
 * timers as `NodeJS.Timeout`, which in a browser is a numeric timer handle.
 */
const COMPAT_DECLARATIONS = `declare namespace NodeJS {
  type Timeout = ReturnType<typeof setTimeout>;
  type Timer = ReturnType<typeof setInterval>;
}
`;

const VIRTUAL_ROOT = resolve('/');
const VIRTUAL_DIR = resolve(VIRTUAL_ROOT, 'react-app');
const APP_FILE = resolve(VIRTUAL_DIR, 'App.tsx');
const TYPINGS_FILE = resolve(VIRTUAL_DIR, 'a2ui.d.ts');
const BINDINGS_FILE = resolve(VIRTUAL_DIR, 'a2ui-bindings.d.ts');
const COMPAT_FILE = resolve(VIRTUAL_DIR, 'compat.d.ts');
const EMPTY_BINDINGS = 'export {};\n';
const MAX_TYPE_DIAGNOSTICS = 30;

function defaultCaseSensitive(): boolean {
  return ts.sys.useCaseSensitiveFileNames;
}

function resolveFromVirtualRoot(target: string): string {
  return resolve(VIRTUAL_ROOT, target);
}

function toPathKey(target: string, caseSensitive: boolean = defaultCaseSensitive()): string {
  const normalized = resolveFromVirtualRoot(target);
  return caseSensitive ? normalized : normalized.toLowerCase();
}

let cachedDefaultTypings: string | undefined;

function defaultTypingsPath(): string {
  return require.resolve('@a2ui-labs/react-app-runtime/a2ui.d.ts');
}

/** Reads and caches the default `a2ui.d.ts` shipped by `@a2ui-labs/react-app-runtime`. */
export function readDefaultTypings(): string {
  if (cachedDefaultTypings === undefined) {
    cachedDefaultTypings = readFileSync(defaultTypingsPath(), 'utf8');
  }
  return cachedDefaultTypings;
}

function safeRealpath(target: string): string | undefined {
  try {
    return realpathSync(target);
  } catch {
    return undefined;
  }
}

function withTrailingSep(dir: string): string {
  return dir.endsWith(sep) ? dir : `${dir}${sep}`;
}

/** Normalized and realpath-resolved allowlist used by the TypeScript host sandbox. */
export interface AllowedDirs {
  readonly resolved: readonly string[];
  readonly real: readonly string[];
}

/** Builds an {@link AllowedDirs} set from directory paths (internal helper for tests too). */
export function buildAllowedDirs(
  dirs: Iterable<string>,
  caseSensitive: boolean = defaultCaseSensitive(),
): AllowedDirs {
  const resolved = new Set<string>();
  const real = new Set<string>();
  for (const dir of dirs) {
    const normalized = resolveFromVirtualRoot(dir);
    resolved.add(toPathKey(normalized, caseSensitive));
    const realPath = safeRealpath(normalized) ?? normalized;
    real.add(toPathKey(realPath, caseSensitive));
  }
  return {resolved: [...resolved], real: [...real]};
}

function resolveAllowedDirs(
  reactTypes: string,
  reactDomTypes: string,
  settings: ts.CompilerOptions,
  caseSensitive: boolean,
): AllowedDirs {
  const dirs = new Set<string>([
    resolve(reactTypes),
    resolve(reactDomTypes),
    resolve(dirname(ts.getDefaultLibFilePath(settings))),
  ]);
  const reactRequire = createRequire(join(reactTypes, 'package.json'));
  for (const dep of ['csstype', '@types/prop-types']) {
    try {
      dirs.add(resolve(dirname(reactRequire.resolve(`${dep}/package.json`))));
    } catch {
      // Optional peer/transitive type package not present.
    }
  }
  return buildAllowedDirs(dirs, caseSensitive);
}

/** Returns whether `target` (resolved against the virtual root) is equal to or inside one of `allowedDirs`. */
export function isUnderDir(
  target: string,
  allowedDirs: readonly string[],
  caseSensitive: boolean = defaultCaseSensitive(),
): boolean {
  const key = toPathKey(target, caseSensitive);
  return allowedDirs.some(dir => {
    const dirKey = toPathKey(dir, caseSensitive);
    return key === dirKey || key.startsWith(withTrailingSep(dirKey));
  });
}

/** Returns whether `target` exists under `allowedDirs.resolved` and its realpath stays under `allowedDirs.real`. */
export function isAllowedExistingPath(
  target: string,
  allowedDirs: AllowedDirs,
  caseSensitive: boolean = defaultCaseSensitive(),
): boolean {
  const normalized = resolveFromVirtualRoot(target);
  if (!isUnderDir(normalized, allowedDirs.resolved, caseSensitive)) {
    return false;
  }
  const real = safeRealpath(normalized);
  return real !== undefined && isUnderDir(real, allowedDirs.real, caseSensitive);
}

/** Returns whether `target` is a strict ancestor of (or equal to) at least one directory in `allowedDirs`. */
export function isAncestorOfAllowedDir(
  target: string,
  allowedDirs: readonly string[],
  caseSensitive: boolean = defaultCaseSensitive(),
): boolean {
  const key = toPathKey(target, caseSensitive);
  const prefix = withTrailingSep(key);
  return allowedDirs.some(dir => {
    const dirKey = toPathKey(dir, caseSensitive);
    return dirKey === key || dirKey.startsWith(prefix);
  });
}

/**
 * Transpiles TSX using Sucrase with the exact options of `@a2ui-labs/react-app-runtime`
 * (`src/runtime/transpile.ts`).
 */
export function transpile(source: string): string {
  return transform(source, {
    transforms: ['typescript', 'jsx'],
    jsxRuntime: 'automatic',
    production: true,
    filePath: 'App.tsx',
    disableESTransforms: true,
  }).code;
}

function transpileDiagnostic(error: unknown): CompileDiagnostic {
  const message = error instanceof Error ? error.message : String(error);
  // Sucrase ends parse errors with 1-based "(line:column)".
  const position = /\((\d+):(\d+)\)\s*$/.exec(message);
  return {
    phase: 'transpile',
    message,
    line: position ? Number(position[1]) : 1,
    column: position ? Number(position[2]) : 1,
  };
}

/**
 * Server-side React `EmbeddedWebApp` compiler backed by Sucrase and a warm TypeScript
 * language service.
 *
 * Calls are synchronous; the first type-check loads the standard DOM/ES2022
 * and React type libraries and subsequent checks reuse the parsed snapshots.
 */
export class ReactAppCompiler implements ReactAppCompilerLike {
  /** The `a2ui` module declarations loaded into this compiler instance. */
  readonly typings: string;

  private readonly files: Map<string, {fileName: string; text: string; version: number}>;
  private readonly service: ts.LanguageService;
  private readonly caseSensitive: boolean;
  private disposed = false;

  constructor(options: ReactAppCompilerOptions = {}) {
    const caseSensitive = defaultCaseSensitive();
    this.caseSensitive = caseSensitive;
    const virtualRootKey = toPathKey(VIRTUAL_ROOT, caseSensitive);
    const virtualDirKey = toPathKey(VIRTUAL_DIR, caseSensitive);

    const reactTypes = dirname(require.resolve('@types/react/package.json'));
    const reactDomTypes = dirname(require.resolve('@types/react-dom/package.json'));
    const compilerOptions: ts.CompilerOptions = {
      ...TYPE_CHECK_OPTIONS,
      lib: [...TYPE_CHECK_LIBS],
      types: [...TYPE_CHECK_TYPES],
      baseUrl: VIRTUAL_ROOT,
      paths: {
        react: [join(reactTypes, 'index.d.ts')],
        'react/jsx-runtime': [join(reactTypes, 'jsx-runtime.d.ts')],
        'react-dom': [join(reactDomTypes, 'index.d.ts')],
        'react-dom/client': [join(reactDomTypes, 'client.d.ts')],
      },
    };
    const allowedDirs = resolveAllowedDirs(
      reactTypes,
      reactDomTypes,
      compilerOptions,
      caseSensitive,
    );
    const typingsText =
      options.typings !== undefined
        ? options.typings
        : options.typingsPath !== undefined
          ? readFileSync(options.typingsPath, 'utf8')
          : readDefaultTypings();
    this.typings = typingsText;

    const files = new Map<string, {fileName: string; text: string; version: number}>([
      [
        toPathKey(TYPINGS_FILE, caseSensitive),
        {fileName: TYPINGS_FILE, text: typingsText, version: 1},
      ],
      [
        toPathKey(COMPAT_FILE, caseSensitive),
        {fileName: COMPAT_FILE, text: COMPAT_DECLARATIONS, version: 1},
      ],
      [
        toPathKey(BINDINGS_FILE, caseSensitive),
        {fileName: BINDINGS_FILE, text: EMPTY_BINDINGS, version: 1},
      ],
      [toPathKey(APP_FILE, caseSensitive), {fileName: APP_FILE, text: '', version: 0}],
    ]);
    this.files = files;

    const readAllowedFile = (name: string): string | undefined => {
      const normalized = resolveFromVirtualRoot(name);
      const virtual = files.get(toPathKey(normalized, caseSensitive));
      if (virtual !== undefined) {
        return virtual.text;
      }
      return isAllowedExistingPath(normalized, allowedDirs, caseSensitive)
        ? ts.sys.readFile(normalized)
        : undefined;
    };

    const host: ts.LanguageServiceHost = {
      useCaseSensitiveFileNames: () => caseSensitive,
      getScriptFileNames: () => [...files.values()].map(entry => entry.fileName),
      getScriptVersion: name => String(files.get(toPathKey(name, caseSensitive))?.version ?? 0),
      getScriptSnapshot: name => {
        const text = readAllowedFile(name);
        return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text);
      },
      getCurrentDirectory: () => VIRTUAL_ROOT,
      getCompilationSettings: () => compilerOptions,
      getDefaultLibFileName: settings => ts.getDefaultLibFilePath(settings),
      fileExists: name => {
        const normalized = resolveFromVirtualRoot(name);
        return (
          files.has(toPathKey(normalized, caseSensitive)) ||
          (isAllowedExistingPath(normalized, allowedDirs, caseSensitive) &&
            ts.sys.fileExists(normalized))
        );
      },
      readFile: readAllowedFile,
      readDirectory: (path, extensions, exclude, include, depth) => {
        const normalized = resolveFromVirtualRoot(path);
        if (!isAllowedExistingPath(normalized, allowedDirs, caseSensitive)) {
          return [];
        }
        return ts.sys
          .readDirectory(normalized, extensions, exclude, include, depth)
          .filter(entry => isAllowedExistingPath(entry, allowedDirs, caseSensitive));
      },
      directoryExists: name => {
        const normalized = resolveFromVirtualRoot(name);
        const key = toPathKey(normalized, caseSensitive);
        if (key === virtualRootKey || key === virtualDirKey) {
          return true;
        }
        if (isUnderDir(normalized, allowedDirs.resolved, caseSensitive)) {
          return (
            isAllowedExistingPath(normalized, allowedDirs, caseSensitive) &&
            ts.sys.directoryExists(normalized)
          );
        }
        return (
          isAncestorOfAllowedDir(normalized, allowedDirs.resolved, caseSensitive) &&
          ts.sys.directoryExists(normalized)
        );
      },
      getDirectories: name => {
        const normalized = resolveFromVirtualRoot(name);
        if (!isAllowedExistingPath(normalized, allowedDirs, caseSensitive)) {
          return [];
        }
        return ts.sys
          .getDirectories(normalized)
          .filter(entry =>
            isAllowedExistingPath(join(normalized, entry), allowedDirs, caseSensitive),
          );
      },
    };
    this.service = ts.createLanguageService(host, ts.createDocumentRegistry());
  }

  /** Transpiles and (unless `skipTypeCheck` is set) type-checks one React `EmbeddedWebApp` source. */
  compile(source: string, options: CompileOptions = {}): CompileResult {
    if (this.disposed) {
      throw new Error('ReactAppCompiler has been disposed.');
    }
    const started = performance.now();
    let compiled: string | null = null;
    const diagnostics: CompileDiagnostic[] = [];
    try {
      compiled = transpile(source);
    } catch (error: unknown) {
      diagnostics.push(transpileDiagnostic(error));
    }
    const transpiled = performance.now();
    if (compiled !== null && !options.skipTypeCheck) {
      diagnostics.push(...this.typeCheck(source, options.bindings));
    }
    const finished = performance.now();
    return {
      ok: compiled !== null && diagnostics.length === 0,
      compiled,
      diagnostics,
      timings: {
        transpileMs: Math.round(transpiled - started),
        typecheckMs: Math.round(finished - transpiled),
        totalMs: Math.round(finished - started),
      },
    };
  }

  /** Releases the underlying TypeScript language service and document registry. */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.service.dispose();
    this.files.clear();
  }

  private setFile(name: string, text: string): void {
    const key = toPathKey(name, this.caseSensitive);
    const current = this.files.get(key);
    if (current !== undefined && current.text === text) {
      return;
    }
    this.files.set(key, {
      fileName: current?.fileName ?? name,
      text,
      version: (current?.version ?? 0) + 1,
    });
  }

  private typeCheck(source: string, bindings: string | undefined): CompileDiagnostic[] {
    this.setFile(APP_FILE, source);
    const bindingsText = bindings !== undefined && bindings.trim() ? bindings : EMPTY_BINDINGS;
    this.setFile(BINDINGS_FILE, bindingsText);
    const diagnostics = [
      ...this.service.getSyntacticDiagnostics(APP_FILE),
      ...this.service.getSemanticDiagnostics(APP_FILE),
    ];
    return diagnostics
      .filter(diagnostic => diagnostic.category === ts.DiagnosticCategory.Error)
      .slice(0, MAX_TYPE_DIAGNOSTICS)
      .map(diagnostic => {
        const position =
          diagnostic.file && diagnostic.start !== undefined
            ? diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start)
            : {line: 0, character: 0};
        return {
          phase: 'type' as const,
          message: ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
          line: position.line + 1,
          column: position.character + 1,
          code: diagnostic.code,
        };
      });
  }
}

/** Creates a {@link ReactAppCompiler}. The first type check loads the libraries. */
export function createReactAppCompiler(options: ReactAppCompilerOptions = {}): ReactAppCompiler {
  return new ReactAppCompiler(options);
}
