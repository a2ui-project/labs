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

import {readFileSync, readdirSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

import {validatePayload} from '@a2ui/agent';
import {basicCatalog} from '@a2ui/web_core/catalogs/basic/v1';
import {describe, expect, it} from 'vitest';

import {A2UI_TYPINGS} from './assets/a2ui_typings.js';
import {
  EMBEDDED_WEB_APP_CATALOG_ID,
  EMBEDDED_WEB_APP_COMPONENT,
  reactAppCatalog,
  reactAppExamples,
} from './index.js';

const SRC_DIR = dirname(fileURLToPath(import.meta.url));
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

  it('has zero Node.js filesystem or path imports in runtime source files', () => {
    const files = collectRuntimeSourceFiles(SRC_DIR);
    expect(files.length).toBeGreaterThanOrEqual(8);
    for (const filePath of files) {
      const content = readFileSync(filePath, 'utf8');
      expect(content, `Node built-in import found in ${filePath}`).not.toMatch(NODE_IMPORT_RE);
    }
  });
});
