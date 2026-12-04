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

import {existsSync, readFileSync, readdirSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

import {validatePayload} from '@a2ui/agent';
import {basicCatalog} from '@a2ui/web_core/catalogs/basic/v1';
import {describe, expect, it} from 'vitest';

import {A2UI_TYPINGS} from './assets/a2ui_typings.js';
import {
  ALLOWED_MODULES,
  BINDINGS_MODULE,
  EMBEDDED_WEB_APP_CATALOG_ID,
  EMBEDDED_WEB_APP_COMPONENT,
  reactAppCatalog,
  reactAppExamples,
} from './index.js';
import {A2UI_MODULE_EXPORTS} from './source.js';

const SRC_DIR = dirname(fileURLToPath(import.meta.url));
const RUNTIME_DIR = join(SRC_DIR, '..', '..', 'react-app-runtime');
const NODE_IMPORT_RE =
  /(?:from\s+|import\s+|import\s*\(\s*|require\s*\(\s*)['"](?:node:[^'"]+|fs|path|os|child_process|module|url)['"]/;

function collectRuntimeSourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, {withFileTypes: true})) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectRuntimeSourceFiles(fullPath));
    } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
      files.push(fullPath);
    }
  }
  return files;
}

describe('reactAppCatalog and reactAppExamples', () => {
  it('defines the EmbeddedWebApp component for A2UI v1.0', () => {
    const catalog = reactAppCatalog();

    expect(catalog.id).toBe(EMBEDDED_WEB_APP_CATALOG_ID);
    expect(EMBEDDED_WEB_APP_CATALOG_ID).toBe(
      'https://a2ui.org/labs/embedded_web_app/v1/catalog.json',
    );
    expect(EMBEDDED_WEB_APP_COMPONENT).toBe('EmbeddedWebApp');
    expect(catalog.protocolVersion).toBe('1.0');
    const doc = catalog.toJson();
    const components = doc['components'] as Record<string, Record<string, unknown>>;
    const component = components['EmbeddedWebApp'];
    expect(component['required']).toEqual(['component', 'source']);
    expect(new Set(Object.keys(component['properties'] as Record<string, unknown>))).toEqual(
      new Set([
        'component',
        'source',
        'title',
        'height',
        'dataPaths',
        'functions',
        'actions',
        'compiled',
      ]),
    );
  });

  it('ships example turns that validate against the basic and embedded web app catalogs', () => {
    const catalogs = [basicCatalog, reactAppCatalog()];
    const examples = reactAppExamples();

    expect(examples.length).toBe(2);
    for (const turn of examples) {
      expect(() => validatePayload(catalogs, turn)).not.toThrow();
      const components = turn.flatMap(message => {
        const record = message as unknown as Record<string, unknown>;
        const update = record['updateComponents'] as Record<string, unknown> | undefined;
        return (update?.['components'] as Array<Record<string, unknown>> | undefined) ?? [];
      });
      expect(components.some(component => component['component'] === 'EmbeddedWebApp')).toBe(true);
    }
  });

  it('returns fresh clones so callers cannot mutate bundled examples', () => {
    const first = reactAppExamples();
    const firstMsg = first[0][0] as unknown as Record<string, unknown>;
    (firstMsg['createSurface'] as Record<string, unknown>)['surfaceId'] = 'mutated';

    const second = reactAppExamples();
    const secondMsg = second[0][0] as unknown as Record<string, unknown>;
    expect((secondMsg['createSurface'] as Record<string, unknown>)['surfaceId']).toBe('timer');
  });

  it('bundles the full a2ui module typings without reading from disk', () => {
    expect(A2UI_TYPINGS).toContain("declare module 'a2ui'");
    expect(A2UI_TYPINGS).toContain('export function useData');
    expect(A2UI_TYPINGS).toContain('export function VegaChart');
  });

  it('rejects non-positive heights and empty strings in schema validation', () => {
    const catalogs = [basicCatalog, reactAppCatalog()];
    const makePayload = (overrides: Record<string, unknown>) => [
      {
        version: '1.0',
        createSurface: {surfaceId: 's', catalogId: EMBEDDED_WEB_APP_CATALOG_ID},
      },
      {
        version: '1.0',
        updateComponents: {
          surfaceId: 's',
          components: [
            {
              id: 'root',
              component: EMBEDDED_WEB_APP_COMPONENT,
              source: 'export default function App() { return null; }',
              ...overrides,
            },
          ],
        },
      },
    ];

    expect(() => validatePayload(catalogs, makePayload({height: 120}))).not.toThrow();
    for (const invalid of [
      {height: 0},
      {height: -10},
      {source: ''},
      {dataPaths: ['']},
      {functions: ['']},
      {actions: ['']},
    ]) {
      expect(() => validatePayload(catalogs, makePayload(invalid))).toThrow();
    }
  });

  it('has zero Node.js filesystem or path imports in runtime source files', () => {
    const files = collectRuntimeSourceFiles(SRC_DIR);
    expect(files.length).toBeGreaterThanOrEqual(8);
    for (const filePath of files) {
      const content = readFileSync(filePath, 'utf8');
      expect(content, `Node built-in import found in ${filePath}`).not.toMatch(NODE_IMPORT_RE);
    }
  });
});

describe('parity with @a2ui-labs/react-app-runtime', () => {
  it('matches catalog.json, a2ui.d.ts, and example documents verbatim', () => {
    expect(readFileSync(join(SRC_DIR, 'assets', 'catalog.json'), 'utf8')).toBe(
      readFileSync(join(RUNTIME_DIR, 'catalog', 'v1', 'catalog.json'), 'utf8'),
    );
    expect(A2UI_TYPINGS).toBe(readFileSync(join(RUNTIME_DIR, 'src', 'a2ui.d.ts'), 'utf8'));
    for (const file of ['lap_timer.json', 'loan_explorer.json']) {
      expect(readFileSync(join(SRC_DIR, 'assets', 'examples', file), 'utf8')).toBe(
        readFileSync(join(RUNTIME_DIR, 'catalog', 'v1', 'examples', file), 'utf8'),
      );
    }
  });

  it('matches runtime import map modules and a2ui value exports', () => {
    const buildScript = readFileSync(join(RUNTIME_DIR, 'scripts', 'build.mjs'), 'utf8');
    const shimsMatch = /const REACT_SHIMS = \{([\s\S]*?)\};/.exec(buildScript);
    expect(shimsMatch).not.toBeNull();
    const reactModules = [...shimsMatch![1].matchAll(/(?:'([^']+)'|(\w+))\s*:/g)].map(
      m => m[1] ?? m[2],
    );
    expect([...ALLOWED_MODULES].sort()).toEqual([...reactModules, 'a2ui', BINDINGS_MODULE].sort());

    const manifestPath = join(RUNTIME_DIR, 'dist', 'v1', 'manifest.json');
    if (existsSync(manifestPath)) {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
        entry: string;
        importMap: {imports: Record<string, string>};
      };
      const manifestModules = Object.keys(manifest.importMap.imports).filter(
        name => name !== manifest.entry,
      );
      expect([...ALLOWED_MODULES].sort()).toEqual([...manifestModules, BINDINGS_MODULE].sort());
    }

    const moduleSource = readFileSync(
      join(RUNTIME_DIR, 'src', 'runtime', 'a2ui_module.ts'),
      'utf8',
    );
    const runtimeExports: string[] = [];
    for (const match of moduleSource.matchAll(/export\s*\{([^}]+)\}/g)) {
      for (const entry of match[1].split(',')) {
        const trimmed = entry.trim();
        if (trimmed && !trimmed.startsWith('type ')) {
          runtimeExports.push(trimmed);
        }
      }
    }
    expect([...A2UI_MODULE_EXPORTS].sort()).toEqual(runtimeExports.sort());

    const typingsSource = readFileSync(join(RUNTIME_DIR, 'src', 'a2ui.d.ts'), 'utf8');
    const declaredValues = [
      ...typingsSource.matchAll(/^\s*export\s+(?:const|function)\s+([A-Za-z_$][\w$]*)/gm),
    ].map(m => m[1]);
    expect([...A2UI_MODULE_EXPORTS].sort()).toEqual([...new Set(declaredValues)].sort());
  });
});
