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

import {Catalog, type CatalogApi} from '@a2ui/web_core/catalog';
import {basicCatalog} from '@a2ui/web_core/catalogs/basic/v1';
import {A2uiCatalogError} from '@a2ui/web_core/errors';
import {describe, expect, it} from 'vitest';

import {BINDINGS_MODULE, reactAppBindings, reactAppCatalog, reactAppPrompt} from './index.js';

const AGENT_CATALOG_ID = 'https://example.com/agent/v1/catalog.json';

function makeFunction(
  description: string,
  args: Record<string, unknown>,
  returnType: string,
): Record<string, unknown> {
  return {
    type: 'object',
    description,
    returnType,
    properties: {args},
    required: ['args'],
  };
}

function makeAgentCatalog(functions: Record<string, Record<string, unknown>>): CatalogApi {
  return Catalog.fromJson(
    {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      catalogId: AGENT_CATALOG_ID,
      protocolVersion: '1.0',
      components: {},
      functions,
      $defs: {anyComponent: {not: {}}},
    },
    '1.0',
    AGENT_CATALOG_ID,
  );
}

const TRAVEL = makeFunction(
  'Total travel minutes for the stops, in order.',
  {
    type: 'object',
    properties: {
      stops: {
        type: 'array',
        items: {type: 'object'},
        description: 'The stops to visit.',
      },
    },
    required: ['stops'],
  },
  'number',
);

const NO_ARGS = makeFunction('Now, as an ISO string.', {type: 'object'}, 'string');

function makeCatalogs(extra: Record<string, Record<string, unknown>> = {}): CatalogApi[] {
  const agent = makeAgentCatalog({estimateTravelTime: TRAVEL, ...extra});
  return [basicCatalog, reactAppCatalog(), agent];
}

describe('reactAppBindings', () => {
  it('declares typed async wrappers with JSDoc for catalog and agent functions', () => {
    const bindings = reactAppBindings(makeCatalogs());

    expect(bindings.names).toContain('estimateTravelTime');
    expect(bindings.names).toContain('formatCurrency');
    expect([...bindings.names]).toEqual([...bindings.names].sort());
    expect(bindings.declarations.startsWith(`declare module '${BINDINGS_MODULE}' {\n`)).toBe(true);
    expect(bindings.declarations).toContain(
      '  export function estimateTravelTime(args: { stops: ({ [key: string]: JsonValue })[] }, options?: CallFunctionOptions): Promise<number>;',
    );
    expect(bindings.declarations).toContain('   * @param args.stops The stops to visit.');
  });

  it('makes args optional when no argument is required', () => {
    const bindings = reactAppBindings(makeCatalogs({now: NO_ARGS}), ['now']);

    expect(bindings.names).toEqual(['now']);
    expect(bindings.declarations).toContain(
      '  export function now(args?: {}, options?: CallFunctionOptions): Promise<string>;',
    );
  });

  it('binds only the explicitly named functions', () => {
    const bindings = reactAppBindings(makeCatalogs(), ['estimateTravelTime']);

    expect(bindings.names).toEqual(['estimateTravelTime']);
    expect(bindings.declarations).not.toContain('formatCurrency');
  });

  it('refuses unknown function names with A2uiCatalogError', () => {
    expect(() => reactAppBindings(makeCatalogs(), ['getWeather'])).toThrow(A2uiCatalogError);
    expect(() => reactAppBindings(makeCatalogs(), ['getWeather'])).toThrow(/\['getWeather'\]/);
  });

  it.each([
    'delete',
    'default',
    'package',
    'interface',
    'implements',
    'eval',
    'arguments',
    'await',
    'café',
  ])('leaves out non-importable name: %s', name => {
    const bindings = reactAppBindings(makeCatalogs({[name]: NO_ARGS}), [
      name,
      'estimateTravelTime',
    ]);

    expect(bindings.names).toEqual(['estimateTravelTime']);
    expect(bindings.declarations).not.toContain(`function ${name}(`);
  });

  it('returns a valid empty bindings object when nothing can be bound', () => {
    const bindings = reactAppBindings(makeCatalogs({delete: NO_ARGS}), ['delete']);

    expect(bindings.names).toEqual([]);
    expect(bindings.declarations).toBe(
      `declare module '${BINDINGS_MODULE}' {\n` +
        "  import type { CallFunctionOptions, JsonValue } from 'a2ui';\n" +
        '}\n',
    );
  });

  it('includes bindings in reactAppPrompt only when at least one function is bound', () => {
    const catalogs = makeCatalogs();
    const bindings = reactAppBindings(catalogs);

    const withBindings = reactAppPrompt(catalogs, {bindings});
    expect(withBindings).toContain('Import only from `react`, `a2ui`, and `a2ui:bindings`.');
    expect(withBindings).toContain('### Typed functions: `a2ui:bindings`');
    expect(withBindings).toContain(bindings.declarations.trimEnd());
    expect(reactAppPrompt(catalogs)).not.toContain('a2ui:bindings');

    const emptyCatalogs = makeCatalogs({delete: NO_ARGS});
    const emptyPrompt = reactAppPrompt(emptyCatalogs, {
      bindings: reactAppBindings(emptyCatalogs, ['delete']),
    });
    expect(emptyPrompt).not.toContain('a2ui:bindings');
  });

  it('escapes comment terminators inside function and parameter descriptions', () => {
    const globFn = makeFunction(
      'Matches files such as src/**/*.ts and */end.',
      {
        type: 'object',
        properties: {
          pattern: {
            type: 'string',
            description: 'Glob pattern like app/**/*.tsx.',
          },
        },
        required: ['pattern'],
      },
      'array',
    );
    const bindings = reactAppBindings(makeCatalogs({findFiles: globFn}), ['findFiles']);

    expect(bindings.declarations).toContain(
      '   * Matches files such as src/**\\/*.ts and *\\/end.',
    );
    expect(bindings.declarations).toContain(
      '   * @param args.pattern Glob pattern like app/**\\/*.tsx.',
    );
    // Only the closing delimiter of the JSDoc block itself should contain `*/`.
    expect(bindings.declarations.match(/\*\//g)).toEqual(['*/']);
  });

  it('generates typed args and JSDoc for list-layout catalog functions using parameters', () => {
    const listCatalog = Catalog.fromJson(
      {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        catalogId: 'https://example.com/list-bindings/catalog.json',
        protocolVersion: '1.0',
        components: {},
        functions: [
          {
            name: 'lookupRate',
            description: 'Looks up an interest rate.',
            returnType: 'number',
            parameters: {
              type: 'object',
              properties: {
                termYears: {type: 'integer', description: 'Loan term in years.'},
                region: {type: 'string'},
              },
              required: ['termYears'],
            },
          },
        ],
        $defs: {anyComponent: {not: {}}},
      },
      '1.0',
    );
    const bindings = reactAppBindings([listCatalog, reactAppCatalog()]);

    expect(bindings.names).toEqual(['lookupRate']);
    expect(bindings.declarations).toContain(
      '  export function lookupRate(args: { termYears: number; region?: string }, options?: CallFunctionOptions): Promise<number>;',
    );
    expect(bindings.declarations).toContain('   * @param args.termYears Loan term in years.');
    const prompt = reactAppPrompt([listCatalog, reactAppCatalog()], {bindings});
    expect(prompt).toContain(
      '- `lookupRate(args: { termYears: number; region?: string }): number`',
    );
  });
});
