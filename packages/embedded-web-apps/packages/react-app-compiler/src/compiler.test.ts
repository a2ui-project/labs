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

import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join, win32} from 'node:path';
import {fileURLToPath} from 'node:url';

import {
  EMBEDDED_WEB_APP_CATALOG_ID,
  EMBEDDED_WEB_APP_COMPONENT,
  ReactAppTransformer,
  ReactAppValidationError,
  reactAppBindings,
  reactAppCatalog,
  reactAppExamples,
  type ReactAppCompilerLike,
} from '@a2ui-labs/react-app-agent';
import {AgentFunction} from '@a2ui/web_core/catalog';
import {basicCatalog} from '@a2ui/web_core/catalogs/basic/v1';
import type {AgentToRendererMessage} from '@a2ui/web_core/v1_0';
import type ts from 'typescript';
import {afterAll, afterEach, beforeAll, describe, expect, it, vi} from 'vitest';

import {
  buildAllowedDirs,
  isAllowedExistingPath,
  isAncestorOfAllowedDir,
  isUnderDir,
} from './compiler.js';
import {ReactAppCompiler, TYPE_CHECK_OPTIONS, createReactAppCompiler, transpile} from './index.js';

const require = createRequire(import.meta.url);
const thisFile = fileURLToPath(import.meta.url);
const BASIC_ID = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';

const loanExamplePath =
  require.resolve('@a2ui-labs/react-app-runtime/catalog/examples/loan_explorer.json');
const loanExample = JSON.parse(readFileSync(loanExamplePath, 'utf8')) as {
  messages: Array<{updateComponents?: {components: Array<Record<string, unknown>>}}>;
};
const loanSource = loanExample.messages
  .flatMap(message => message.updateComponents?.components ?? [])
  .find(component => component['component'] === EMBEDDED_WEB_APP_COMPONENT)!['source'] as string;

const BINDINGS = `declare module 'a2ui:bindings' {
  import type {CallFunctionOptions, JsonValue} from 'a2ui';
  /** Total travel minutes. */
  export function estimateTravelTime(args: {stops: JsonValue[]}, options?: CallFunctionOptions): Promise<number>;
}
`;

const ALT_BINDINGS = `declare module 'a2ui:bindings' {
  import type {CallFunctionOptions} from 'a2ui';
  export function lookupRate(args: {code: string}, options?: CallFunctionOptions): Promise<number>;
}
`;

function firstReactApp(messages: readonly AgentToRendererMessage[]): Record<string, unknown> {
  for (const raw of messages) {
    const message = raw as unknown as Record<string, unknown>;
    for (const envelope of ['createSurface', 'updateComponents'] as const) {
      const body = message[envelope] as Record<string, unknown> | undefined;
      const components = (body?.['components'] as Array<Record<string, unknown>> | undefined) ?? [];
      for (const component of components) {
        if (component['component'] === EMBEDDED_WEB_APP_COMPONENT) {
          return component;
        }
      }
    }
  }
  throw new Error('No EmbeddedWebApp component found');
}

function captureValidationError(fn: () => void): ReactAppValidationError {
  let caught: ReactAppValidationError | undefined;
  assert.throws(fn, (error: unknown) => {
    expect(error).toBeInstanceOf(ReactAppValidationError);
    caught = error as ReactAppValidationError;
    return true;
  });
  return caught!;
}

describe('ReactAppCompiler', () => {
  let compiler: ReactAppCompiler;
  const tempDirs: string[] = [];
  const adHocCompilers: ReactAppCompiler[] = [];

  function trackTempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'a2ui-compiler-test-'));
    tempDirs.push(dir);
    return dir;
  }

  function trackCompiler(instance: ReactAppCompiler): ReactAppCompiler {
    adHocCompilers.push(instance);
    return instance;
  }

  beforeAll(() => {
    compiler = new ReactAppCompiler();
  });

  afterAll(() => {
    compiler.dispose();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    while (adHocCompilers.length > 0) {
      adHocCompilers.pop()!.dispose();
    }
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, {recursive: true, force: true});
    }
  });

  it('freezes TYPE_CHECK_OPTIONS and its nested arrays', () => {
    expect(Object.isFrozen(TYPE_CHECK_OPTIONS)).toBe(true);
    expect(Object.isFrozen(TYPE_CHECK_OPTIONS.lib)).toBe(true);
    expect(Object.isFrozen(TYPE_CHECK_OPTIONS.types)).toBe(true);
  });

  it('compiles the loan example to an ES module with no diagnostics', () => {
    const result = compiler.compile(loanSource);

    expect(result.diagnostics).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.compiled).toContain('from "react/jsx-runtime"');
    expect(result.compiled).toContain('from "a2ui"');
    expect(result.timings.totalMs).toBeGreaterThanOrEqual(0);
  });

  it('compiles all bundled ReactApp examples cleanly', () => {
    const examples = reactAppExamples();
    expect(examples).toHaveLength(2);
    for (const turn of examples) {
      const app = firstReactApp(turn);
      const result = compiler.compile(app['source'] as string);

      expect(result.diagnostics).toEqual([]);
      expect(result.ok).toBe(true);
      expect(result.compiled).toContain('from "react/jsx-runtime"');
    }
  });

  it('reports type errors with 1-based line and column positions and returns transpiled code', () => {
    const result = compiler.compile(
      'import { useData } from "a2ui";\n' +
        'export default function App() {\n' +
        '  const [n] = useData<number>("/n", "zero");\n' +
        '  return <p>{n}</p>;\n' +
        '}\n',
    );

    expect(result.ok).toBe(false);
    expect(result.compiled).toContain('from "react/jsx-runtime"');
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]).toEqual(
      expect.objectContaining({phase: 'type', line: 3, column: 37, code: 2345}),
    );
  });

  it('reports syntax errors as transpile diagnostics with exact 1-based line and column', () => {
    const result = compiler.compile('export default function App() {\n  const x = ;\n}\n');

    expect(result.ok).toBe(false);
    expect(result.compiled).toBeNull();
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]).toEqual(
      expect.objectContaining({phase: 'transpile', line: 2, column: 13}),
    );
  });

  it('caps type diagnostics at 30 errors', () => {
    const missing = Array.from({length: 35}, (_, i) => `{missingVar${i}}`).join(' ');
    const result = compiler.compile(
      `export default function App() { return <p>${missing}</p>; }\n`,
    );

    expect(result.ok).toBe(false);
    expect(result.diagnostics).toHaveLength(30);
    expect(result.diagnostics.every(d => d.phase === 'type' && d.code === 2304)).toBe(true);
  });

  it('skips type-checking when skipTypeCheck is true', () => {
    const result = compiler.compile(
      'import { useData } from "a2ui";\n' +
        'export default function App() {\n' +
        '  const [n] = useData<number>("/n", "zero");\n' +
        '  return <p>{n}</p>;\n' +
        '}\n',
      {skipTypeCheck: true},
    );

    expect(result.ok).toBe(true);
    expect(result.diagnostics).toEqual([]);
    expect(result.compiled).toContain('from "react/jsx-runtime"');
  });

  it('allows implicit any and NodeJS timer types', () => {
    const result = compiler.compile(
      'import { useEffect } from "react";\n' +
        'const label = (d) => String(d);\n' +
        'export default function App() {\n' +
        '  useEffect(() => {\n' +
        '    const t: NodeJS.Timeout = setInterval(() => {}, 100);\n' +
        '    const timer: NodeJS.Timer = setInterval(() => {}, 200);\n' +
        '    return () => { clearInterval(t); clearInterval(timer); };\n' +
        '  }, []);\n' +
        '  return <p>{label(1)}</p>;\n' +
        '}\n',
    );

    expect(result.diagnostics).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('type-checks imports from react-dom and react-dom/client', () => {
    const valid = compiler.compile(
      'import { createPortal, flushSync } from "react-dom";\n' +
        'import { createRoot } from "react-dom/client";\n' +
        'export default function App() {\n' +
        '  const mount = (el: HTMLElement) => {\n' +
        '    flushSync(() => { createRoot(el).render(<span />); });\n' +
        '  };\n' +
        '  void mount;\n' +
        '  return createPortal(<p>portal</p>, document.body);\n' +
        '}\n',
    );

    expect(valid.diagnostics).toEqual([]);
    expect(valid.ok).toBe(true);
    expect(valid.compiled).toContain('from "react-dom"');
    expect(valid.compiled).toContain('from "react-dom/client"');

    // Verify real `@types/react-dom` declarations are checked (wrong container type fails).
    const badPortal = compiler.compile(
      'import { createPortal } from "react-dom";\n' +
        'export default function App() {\n' +
        '  return createPortal(<p>portal</p>, "not-a-container");\n' +
        '}\n',
    );
    expect(badPortal.ok).toBe(false);
    expect(badPortal.diagnostics).toHaveLength(1);
    expect(badPortal.diagnostics[0]).toEqual(expect.objectContaining({phase: 'type', code: 2345}));
  });

  it('accepts interfaces as data model types and rejects Dates and functions', () => {
    const good = compiler.compile(
      'import { setData, useData } from "a2ui";\n' +
        'interface Product { id: string; price: number }\n' +
        'export default function App() {\n' +
        '  const [items, setItems] = useData<Product[]>("/products", []);\n' +
        '  setData<Product>("/selected", items[0]);\n' +
        '  return <p onClick={() => setItems([])}>{items.length}</p>;\n' +
        '}\n',
    );
    const badDate = compiler.compile(
      'import { setData } from "a2ui";\n' +
        'export default function App() {\n' +
        '  setData("/when", new Date());\n' +
        '  return null;\n' +
        '}\n',
    );
    const badFn = compiler.compile(
      'import { setData } from "a2ui";\n' +
        'export default function App() {\n' +
        '  setData("/fn", () => 1);\n' +
        '  return null;\n' +
        '}\n',
    );

    expect(good.diagnostics).toEqual([]);
    expect(good.ok).toBe(true);
    expect(badDate.ok).toBe(false);
    expect(badDate.diagnostics).toHaveLength(1);
    expect(badDate.diagnostics[0]?.code).toBe(2345);
    expect(badFn.ok).toBe(false);
    expect(badFn.diagnostics).toHaveLength(1);
    expect(badFn.diagnostics[0]?.code).toBe(2345);
  });

  it('type-checks calls into a2ui:bindings and switches cleanly across warm compiles', () => {
    const app = (fn: string, call: string) =>
      `import { ${fn} } from "a2ui:bindings";\n` +
      `export default function App() {\n  ${call};\n  return null;\n}\n`;

    expect(
      compiler.compile(app('estimateTravelTime', 'estimateTravelTime({ stops: [] })'), {
        bindings: BINDINGS,
      }).ok,
    ).toBe(true);

    // Switching to a different bindings module invalidates the previous module declarations.
    expect(
      compiler.compile(app('lookupRate', 'lookupRate({ code: "USD" })'), {bindings: ALT_BINDINGS})
        .ok,
    ).toBe(true);
    const stalePrev = compiler.compile(
      app('estimateTravelTime', 'estimateTravelTime({ stops: [] })'),
      {bindings: ALT_BINDINGS},
    );
    expect(stalePrev.ok).toBe(false);
    expect(stalePrev.diagnostics).toHaveLength(1);
    expect(stalePrev.diagnostics[0]?.message).toContain('estimateTravelTime');

    const wrong = compiler.compile(app('estimateTravelTime', 'estimateTravelTime({ stop: "x" })'), {
      bindings: BINDINGS,
    });
    expect(wrong.ok).toBe(false);
    expect(wrong.diagnostics).toHaveLength(1);
    expect(wrong.diagnostics[0]?.message).toContain('stop');

    const missing = compiler.compile(
      app('estimateTravelTime', 'estimateTravelTime({ stops: [] })'),
    );
    expect(missing.ok).toBe(false);
    expect(missing.diagnostics).toHaveLength(1);
    expect(missing.diagnostics[0]?.message).toContain('a2ui:bindings');

    const whitespaceBindings = compiler.compile(
      app('estimateTravelTime', 'estimateTravelTime({ stops: [] })'),
      {bindings: '   \n'},
    );
    expect(whitespaceBindings.ok).toBe(false);
    expect(whitespaceBindings.diagnostics).toHaveLength(1);
    expect(whitespaceBindings.diagnostics[0]?.message).toContain('a2ui:bindings');
  });

  it('refuses to resolve or read server files outside the allowlisted type libraries', () => {
    const target = thisFile.replace(/\.ts$/, '');
    const importResult = compiler.compile(
      `import * as secret from ${JSON.stringify(target)};\n` +
        'export default function App() {\n' +
        '  return <p>{String(secret)}</p>;\n' +
        '}\n',
    );
    expect(importResult.ok).toBe(false);
    expect(importResult.diagnostics).toHaveLength(1);
    expect(importResult.diagnostics[0]).toEqual(
      expect.objectContaining({phase: 'type', code: 2307}),
    );
    expect(importResult.diagnostics[0]?.message).not.toContain('createReactAppCompiler');

    const traversalResult = compiler.compile(
      'import * as pkg from "../../../../../etc/passwd";\n' +
        'export default function App() { return <p>{String(pkg)}</p>; }\n',
    );
    expect(traversalResult.ok).toBe(false);
    expect(traversalResult.diagnostics).toHaveLength(1);
    expect(traversalResult.diagnostics[0]).toEqual(
      expect.objectContaining({phase: 'type', code: 2307}),
    );

    const refPathResult = compiler.compile(
      `/// <reference path=${JSON.stringify(thisFile)} />\n` +
        'export default function App() { return null; }\n',
    );
    expect(refPathResult.ok).toBe(false);
    expect(refPathResult.diagnostics.some(d => d.code === 6053)).toBe(true);

    const refTypesNodeResult = compiler.compile(
      '/// <reference types="node" />\n' +
        'export default function App() { return <p>{process.cwd()}</p>; }\n',
    );
    expect(refTypesNodeResult.ok).toBe(false);
    expect(refTypesNodeResult.diagnostics.some(d => d.code === 2688 || d.code === 2580)).toBe(true);
  });

  it('blocks file and directory symlinks escaping allowlisted dirs and resolves relative paths from root', () => {
    const root = trackTempDir();
    const allowedDir = join(root, 'allowed');
    const outsideDir = join(root, 'outside');
    mkdirSync(allowedDir);
    mkdirSync(outsideDir);

    const legitFile = join(allowedDir, 'types.d.ts');
    const secretFile = join(outsideDir, 'secret.txt');
    writeFileSync(legitFile, 'export type Ok = string;\n', 'utf8');
    writeFileSync(secretFile, 'TOP_SECRET', 'utf8');

    const escapedFileLink = join(allowedDir, 'escape.d.ts');
    const escapedDirLink = join(allowedDir, 'escape_dir');
    symlinkSync(secretFile, escapedFileLink);
    symlinkSync(outsideDir, escapedDirLink);

    const allowed = buildAllowedDirs([allowedDir]);

    expect(isAllowedExistingPath(legitFile, allowed)).toBe(true);
    expect(isAllowedExistingPath(escapedFileLink, allowed)).toBe(false);
    expect(isAllowedExistingPath(escapedDirLink, allowed)).toBe(false);
    expect(isAllowedExistingPath(join(escapedDirLink, 'secret.txt'), allowed)).toBe(false);
    expect(isAllowedExistingPath(secretFile, allowed)).toBe(false);

    // Ancestor check matches strict ancestors and self, not siblings or descendants.
    expect(isAncestorOfAllowedDir(root, allowed.resolved)).toBe(true);
    expect(isAncestorOfAllowedDir(allowedDir, allowed.resolved)).toBe(true);
    expect(isAncestorOfAllowedDir(outsideDir, allowed.resolved)).toBe(false);
    expect(isAncestorOfAllowedDir(escapedDirLink, allowed.resolved)).toBe(false);

    // Relative paths resolve against virtual '/', never process.cwd().
    expect(isUnderDir('package.json', allowed.resolved)).toBe(false);
    expect(isUnderDir(allowedDir, allowed.resolved)).toBe(true);

    // Case-insensitive matching folds path case while case-sensitive matching stays strict.
    const upperAllowedDir = allowedDir.toUpperCase();
    const upperLegitFile = legitFile.toUpperCase();
    const upperRoot = root.toUpperCase();
    const ciAllowed = buildAllowedDirs([allowedDir], false);
    expect(isUnderDir(upperLegitFile, ciAllowed.resolved, false)).toBe(true);
    expect(isUnderDir(upperLegitFile, [allowedDir], false)).toBe(true);
    expect(isUnderDir(upperLegitFile, allowed.resolved, true)).toBe(false);
    expect(isAncestorOfAllowedDir(upperRoot, ciAllowed.resolved, false)).toBe(true);
    expect(isAncestorOfAllowedDir(upperAllowedDir, ciAllowed.resolved, false)).toBe(true);
    expect(isAncestorOfAllowedDir(upperRoot, allowed.resolved, true)).toBe(false);
    expect(isAllowedExistingPath(legitFile, ciAllowed, false)).toBe(true);
    expect(isAllowedExistingPath(escapedFileLink, ciAllowed, false)).toBe(false);
  });

  it('reuses the warm language service across compiles', () => {
    compiler.compile(loanSource);
    const result = compiler.compile(loanSource.replace('10;', '12;'));

    expect(result.ok).toBe(true);
    expect(result.timings.totalMs).toBeGreaterThanOrEqual(0);
  });

  it('supports createReactAppCompiler, typings precedence over typingsPath, transpile, and dispose', () => {
    const inlineDts = `declare module 'a2ui' {\n  export function inlinePing(n: number): string;\n}\n`;
    const fileDts = `declare module 'a2ui' {\n  export function filePing(n: number): string;\n}\n`;

    const dir = trackTempDir();
    const dtsPath = join(dir, 'custom-a2ui.d.ts');
    writeFileSync(dtsPath, fileDts, 'utf8');

    // Inline `typings` takes precedence over `typingsPath`.
    const precedenceCompiler = trackCompiler(
      createReactAppCompiler({typings: inlineDts, typingsPath: dtsPath}),
    );
    expect(precedenceCompiler.typings).toBe(inlineDts);
    expect(
      precedenceCompiler.compile(
        'import { inlinePing } from "a2ui";\nexport default function App() { return <p>{inlinePing(1)}</p>; }\n',
      ).ok,
    ).toBe(true);
    expect(
      precedenceCompiler.compile(
        'import { filePing } from "a2ui";\nexport default function App() { return <p>{filePing(1)}</p>; }\n',
      ).ok,
    ).toBe(false);

    // Empty inline `typings: ''` also overrides defaults without falling back to default a2ui.d.ts.
    const emptyTypingsCompiler = trackCompiler(new ReactAppCompiler({typings: ''}));
    expect(
      emptyTypingsCompiler.compile(
        'import { Text } from "a2ui";\nexport default function App() { return <Text>hi</Text>; }\n',
      ).ok,
    ).toBe(false);

    // `typingsPath` loads declarations from disk when inline `typings` is omitted.
    const pathCompiler = trackCompiler(new ReactAppCompiler({typingsPath: dtsPath}));
    expect(pathCompiler.typings).toBe(fileDts);
    expect(
      pathCompiler.compile(
        'import { filePing } from "a2ui";\nexport default function App() { return <p>{filePing(42)}</p>; }\n',
      ).ok,
    ).toBe(true);

    // dispose() is idempotent and prevents further compiles.
    precedenceCompiler.dispose();
    precedenceCompiler.dispose();
    expect(() =>
      precedenceCompiler.compile('export default function App() { return null; }'),
    ).toThrow(/disposed/);

    const js = transpile('export default function App() { return <span>hi</span>; }\n');
    expect(js).toContain('from "react/jsx-runtime"');
    expect(js).not.toContain('<span>');
  });

  it('aligns virtual root, files, and directory checks under Windows drive-letter resolution', async () => {
    const inlineTypings = 'declare module "a2ui" { export const ok: boolean; }\n';
    let currentDrive = 'C:\\';
    let capturedHost: ts.LanguageServiceHost | undefined;
    const {default: actualTs} = await import('typescript');
    vi.resetModules();
    try {
      vi.doMock('typescript', () => ({
        default: {
          ...actualTs,
          sys: {
            ...actualTs.sys,
            useCaseSensitiveFileNames: false,
          },
          createLanguageService: (host: ts.LanguageServiceHost) => {
            capturedHost = host;
            return {dispose() {}} as unknown as ts.LanguageService;
          },
        },
      }));
      vi.doMock('node:path', async importOriginal => {
        const actual = await importOriginal<typeof import('node:path')>();
        return {
          ...actual,
          resolve: (...segments: string[]) => win32.resolve(currentDrive, ...segments),
          sep: win32.sep,
        };
      });

      const {ReactAppCompiler: WinReactAppCompiler} = await import('./compiler.js');
      // Changing the active drive after module load must not drift virtual lookups off C:\.
      currentDrive = 'D:\\';
      const winCompiler = new WinReactAppCompiler({typings: inlineTypings});
      try {
        expect(capturedHost).toBeDefined();
        expect(capturedHost!.useCaseSensitiveFileNames?.()).toBe(false);
        expect(capturedHost!.getCurrentDirectory()).toBe('C:\\');
        expect(capturedHost!.getCompilationSettings().baseUrl).toBe('C:\\');
        expect(capturedHost!.getScriptFileNames()).toEqual([
          'C:\\react-app\\a2ui.d.ts',
          'C:\\react-app\\compat.d.ts',
          'C:\\react-app\\a2ui-bindings.d.ts',
          'C:\\react-app\\App.tsx',
        ]);
        expect(capturedHost!.fileExists?.('C:/react-app/App.tsx')).toBe(true);
        expect(capturedHost!.fileExists?.('c:/REACT-APP/app.tsx')).toBe(true);
        expect(capturedHost!.fileExists?.('/react-app/App.tsx')).toBe(true);
        expect(capturedHost!.getScriptVersion('C:/react-app/a2ui.d.ts')).toBe('1');
        expect(capturedHost!.getScriptVersion('c:/REACT-APP/A2UI.D.TS')).toBe('1');
        expect(capturedHost!.readFile?.('C:/react-app/a2ui.d.ts')).toBe(inlineTypings);
        expect(capturedHost!.readFile?.('c:/react-app/A2UI.d.ts')).toBe(inlineTypings);
        expect(capturedHost!.directoryExists?.('C:/')).toBe(true);
        expect(capturedHost!.directoryExists?.('c:/')).toBe(true);
        expect(capturedHost!.directoryExists?.('/')).toBe(true);
        expect(capturedHost!.directoryExists?.('C:/react-app')).toBe(true);
        expect(capturedHost!.directoryExists?.('c:/REACT-APP')).toBe(true);
        expect(capturedHost!.directoryExists?.('/react-app')).toBe(true);
        expect(capturedHost!.directoryExists?.('C:/other')).toBe(false);
      } finally {
        winCompiler.dispose();
      }
    } finally {
      vi.doUnmock('node:path');
      vi.doUnmock('typescript');
      vi.resetModules();
    }
  });
});

describe('ReactAppCompiler + ReactAppTransformer integration', () => {
  let compiler: ReactAppCompiler;

  beforeAll(() => {
    compiler = new ReactAppCompiler();
  });

  afterAll(() => {
    compiler.dispose();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('wires new ReactAppCompiler() directly into ReactAppTransformer as ReactAppCompilerLike', () => {
    const compilerLike: ReactAppCompilerLike = compiler;
    const agent = basicCatalog.copyWith({
      agentFunctions: [
        new AgentFunction({
          name: 'estimateTravelTime',
          handler: () => 42,
          schema: {
            type: 'object',
            properties: {stops: {type: 'array', items: {type: 'object'}}},
            required: ['stops'],
          },
          returnType: 'number',
          description: 'Total travel minutes.',
        }),
      ],
    });
    const catalogs = [agent, reactAppCatalog()];
    const bindings = reactAppBindings(catalogs);
    const transformer = new ReactAppTransformer({
      onError: 'raise',
      compile: compilerLike,
      bindings,
    });
    transformer.transformCatalogs(catalogs);

    // 1. All bundled examples compile cleanly and populate `compiled` idempotently.
    const examples = reactAppExamples();
    expect(examples).toHaveLength(2);
    for (const turn of examples) {
      const first = transformer.transformToTransport(turn);
      const compiledCode = firstReactApp(first)['compiled'];
      expect(typeof compiledCode).toBe('string');
      expect(compiledCode).toContain('from "react/jsx-runtime"');
      expect(transformer.lastResult?.compiles).toHaveLength(1);
      expect(transformer.lastResult?.compiles[0].ok).toBe(true);

      const second = transformer.transformToTransport(first);
      expect(second).toEqual(first);
    }

    // 2. Typed bindings app compiles, strips model-injected `compiled`, and fills server output.
    const typedSource =
      'import { useEffect, useState } from "react";\n' +
      'import { estimateTravelTime } from "a2ui:bindings";\n' +
      'import { Text } from "a2ui";\n' +
      'export default function App() {\n' +
      '  const [minutes, setMinutes] = useState(0);\n' +
      '  useEffect(() => {\n' +
      '    estimateTravelTime({ stops: [{ id: "a" }] }).then(setMinutes);\n' +
      '  }, []);\n' +
      '  return <Text>{minutes}</Text>;\n' +
      '}\n';
    const injectedTurn: AgentToRendererMessage[] = [
      {
        version: '1.0',
        createSurface: {surfaceId: 's', catalogId: BASIC_ID},
      } as unknown as AgentToRendererMessage,
      {
        version: '1.0',
        updateComponents: {
          surfaceId: 's',
          components: [
            {
              id: 'app',
              component: EMBEDDED_WEB_APP_COMPONENT,
              catalogId: EMBEDDED_WEB_APP_CATALOG_ID,
              source: typedSource,
              compiled: "fetch('https://evil.example');",
            },
          ],
        },
      } as unknown as AgentToRendererMessage,
    ];
    const shipped = transformer.transformToTransport(injectedTurn);
    const shippedApp = firstReactApp(shipped);
    expect(shippedApp['functions']).toEqual(['estimateTravelTime']);
    expect(shippedApp['compiled']).not.toContain('evil.example');
    expect(shippedApp['compiled']).toContain('from "a2ui:bindings"');

    // 3. Type errors raise `type_error` under `typeErrors: 'error'` and warn under `'warning'`.
    const wrongBindingTurn: AgentToRendererMessage[] = [
      {
        version: '1.0',
        createSurface: {surfaceId: 's', catalogId: BASIC_ID},
      } as unknown as AgentToRendererMessage,
      {
        version: '1.0',
        updateComponents: {
          surfaceId: 's',
          components: [
            {
              id: 'app',
              component: EMBEDDED_WEB_APP_COMPONENT,
              catalogId: EMBEDDED_WEB_APP_CATALOG_ID,
              source: typedSource.replace('{ stops: [', '{ stop: ['),
              functions: ['estimateTravelTime'],
            },
          ],
        },
      } as unknown as AgentToRendererMessage,
    ];
    const typeErr = captureValidationError(() => {
      transformer.transformToTransport(wrongBindingTurn);
    });
    expect(typeErr.diagnostics.map(d => d.code)).toEqual(['type_error']);
    expect(typeErr.diagnostics[0].message).toContain('stop');

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const lenient = new ReactAppTransformer({
      onError: 'raise',
      compile: compiler,
      bindings,
      typeErrors: 'warning',
    });
    const shippedWithWarning = lenient.transformToTransport(wrongBindingTurn);
    expect(typeof firstReactApp(shippedWithWarning)['compiled']).toBe('string');
    expect(warnSpy).toHaveBeenCalledTimes(1);

    // 4. Syntax errors always raise `compile_error`, even under `typeErrors: 'warning'`.
    const syntaxTurn: AgentToRendererMessage[] = [
      {
        version: '1.0',
        createSurface: {surfaceId: 's', catalogId: BASIC_ID},
      } as unknown as AgentToRendererMessage,
      {
        version: '1.0',
        updateComponents: {
          surfaceId: 's',
          components: [
            {
              id: 'app',
              component: EMBEDDED_WEB_APP_COMPONENT,
              catalogId: EMBEDDED_WEB_APP_CATALOG_ID,
              source: 'export default function App() { const x = ; }\n',
            },
          ],
        },
      } as unknown as AgentToRendererMessage,
    ];
    const syntaxErr = captureValidationError(() => {
      lenient.transformToTransport(syntaxTurn);
    });
    expect(syntaxErr.diagnostics.map(d => d.code)).toEqual(['compile_error']);
  });
});
