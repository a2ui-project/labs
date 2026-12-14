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

import {ExpressParser} from '@a2ui/agent';
import {AgentFunction, Catalog} from '@a2ui/web_core/catalog';
import {basicCatalog} from '@a2ui/web_core/catalogs/basic/v1';
import {A2uiCatalogError, A2uiValidationError} from '@a2ui/web_core/errors';
import type {AgentToRendererMessage} from '@a2ui/web_core/v1_0';
import {afterEach, describe, expect, it, vi} from 'vitest';

import {
  EMBEDDED_WEB_APP_CATALOG_ID,
  ReactAppDiagnostic,
  ReactAppTransformer,
  ReactAppValidationError,
  compileDiagnostic,
  describeCompileDiagnostic,
  reactAppBindings,
  reactAppCatalog,
  reactAppExamples,
  type CompileResult,
  type ReactAppCompileOptions,
  type ReactAppCompilerLike,
} from './index.js';

const BASIC_ID = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';
const VALID_SOURCE = `import { useState } from 'react';
import { Button, useData } from 'a2ui';

export default function App() {
  const [count, setCount] = useData<number>('/count', 0);
  return <Button onClick={() => setCount(count + 1)}>{count}</Button>;
}
`;

const TYPED_APP = `import { useEffect, useState } from "react";
import { estimateTravelTime } from "a2ui:bindings";
import { Text } from "a2ui";

export default function App() {
  const [minutes, setMinutes] = useState(0);
  useEffect(() => {
    estimateTravelTime({ stops: [{ id: "a" }] }).then(setMinutes);
  }, []);
  return <Text>{minutes}</Text>;
}
`;

function makeSource(body: string, imports = 'useData, callFunction, Button'): string {
  return (
    'import { useEffect, useState } from "react";\n' +
    `import { ${imports} } from "a2ui";\n` +
    'export default function App() {\n' +
    body +
    '\n  return null;\n}\n'
  );
}

function makeApp(props: Record<string, unknown> = {}): Record<string, unknown> {
  const base: Record<string, unknown> = {
    id: 'app',
    component: 'EmbeddedWebApp',
    catalogId: EMBEDDED_WEB_APP_CATALOG_ID,
    title: 'Counter',
    source: VALID_SOURCE,
    dataPaths: ['/count'],
  };
  const merged = {...base, ...props};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(merged)) {
    if (value !== undefined) {
      out[key] = value;
    }
  }
  return out;
}

function makeTurn(...components: Array<Record<string, unknown>>): AgentToRendererMessage[] {
  return [
    {
      version: '1.0',
      createSurface: {surfaceId: 's', catalogId: BASIC_ID},
    } as unknown as AgentToRendererMessage,
    {
      version: '1.0',
      updateComponents: {surfaceId: 's', components},
    } as unknown as AgentToRendererMessage,
  ];
}

function firstApp(messages: readonly AgentToRendererMessage[]): Record<string, unknown> {
  for (const raw of messages) {
    const message = raw as unknown as Record<string, unknown>;
    for (const envelope of ['createSurface', 'updateComponents'] as const) {
      const body = message[envelope] as Record<string, unknown> | undefined;
      const components = (body?.['components'] as Array<Record<string, unknown>> | undefined) ?? [];
      for (const component of components) {
        if (component['component'] === 'EmbeddedWebApp') {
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

describe('ReactAppTransformer', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects invalid onError and typeErrors policies', () => {
    expect(() => new ReactAppTransformer({onError: 'ignore' as 'passthrough'})).toThrow(RangeError);
    expect(() => new ReactAppTransformer({onError: 'ignore' as 'passthrough'})).toThrow(/onError/);
    expect(() => new ReactAppTransformer({typeErrors: 'ignore' as 'error'})).toThrow(RangeError);
    expect(() => new ReactAppTransformer({typeErrors: 'ignore' as 'error'})).toThrow(/typeErrors/);
  });

  it('adds the ReactApp catalog once in transformCatalogs', () => {
    const transformer = new ReactAppTransformer();

    const catalogs = transformer.transformCatalogs([basicCatalog]);
    const again = transformer.transformCatalogs(catalogs);

    expect(catalogs.map(c => c.id)).toEqual([BASIC_ID, EMBEDDED_WEB_APP_CATALOG_ID]);
    expect(again).toEqual(catalogs);
    expect(transformer.declaredFunctions?.has('formatCurrency')).toBe(true);
    expect(transformer.declaredFunctions?.has('openUrl')).toBe(false);
  });

  it('applies first-catalog precedence for declaredFunctions when an earlier catalog marks a function agentOnly', () => {
    const earlier = Catalog.fromJson(
      {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        catalogId: 'https://example.com/earlier/catalog.json',
        protocolVersion: '1.0',
        components: {},
        functions: {
          secretFn: {
            type: 'object',
            allowedCallers: 'agentOnly',
            returnType: 'string',
          },
          sharedFn: {type: 'object', returnType: 'string'},
        },
        $defs: {anyComponent: {not: {}}},
      },
      '1.0',
    );
    const later = Catalog.fromJson(
      {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        catalogId: 'https://example.com/later/catalog.json',
        protocolVersion: '1.0',
        components: {},
        functions: {
          secretFn: {type: 'object', returnType: 'string'},
          laterOnly: {type: 'object', returnType: 'number'},
        },
        $defs: {anyComponent: {not: {}}},
      },
      '1.0',
    );
    const transformer = new ReactAppTransformer({onError: 'raise'});

    transformer.transformCatalogs([earlier, later]);

    expect(transformer.declaredFunctions?.has('secretFn')).toBe(false);
    expect(transformer.declaredFunctions?.has('sharedFn')).toBe(true);
    expect(transformer.declaredFunctions?.has('laterOnly')).toBe(true);
    const secretResult = transformer.process(
      makeTurn({
        id: 'app',
        component: 'EmbeddedWebApp',
        catalogId: EMBEDDED_WEB_APP_CATALOG_ID,
        source: makeSource("  callFunction('secretFn', {});"),
      }),
    );
    expect(secretResult.diagnostics.map(d => d.code)).toEqual([
      'unknown_function',
      'missing_allowlist',
    ]);
    expect(Object.hasOwn(firstApp(secretResult.messages), 'functions')).toBe(false);
  });

  it('scopes declaredFunctions and inferred allowlists to the configured functions option', () => {
    const requested = ['formatNumber', 'email'];
    const transformer = new ReactAppTransformer({functions: requested});
    requested.push('formatCurrency');

    transformer.transformCatalogs([basicCatalog]);

    expect([...(transformer.declaredFunctions ?? [])]).toEqual(['email', 'formatNumber']);

    const mk = (body: string) =>
      makeTurn({
        id: 'app',
        component: 'EmbeddedWebApp',
        catalogId: EMBEDDED_WEB_APP_CATALOG_ID,
        source: makeSource(body),
      });

    // Explicitly opted-in non-default (validationResult) function is authorized and inferred.
    const optedIn = transformer.process(mk("  callFunction('email', {value: 'a@b.com'});"));
    expect(optedIn.diagnostics).toEqual([]);
    expect(firstApp(optedIn.messages)['functions']).toEqual(['email']);

    // Withheld default-callable function is flagged and never auto-added under passthrough.
    const withheld = transformer.process(
      mk("  callFunction('formatNumber', {});\n  callFunction('formatCurrency', {});"),
    );
    expect(withheld.diagnostics.map(d => d.code)).toEqual(['unknown_function', 'unlisted_use']);
    expect(firstApp(withheld.messages)['functions']).toEqual(['formatNumber']);

    // Empty allowlist authorizes nothing.
    const noneAllowed = new ReactAppTransformer({functions: []});
    noneAllowed.transformCatalogs([basicCatalog]);
    expect([...(noneAllowed.declaredFunctions ?? [])]).toEqual([]);
    const blocked = noneAllowed.process(mk("  callFunction('formatNumber', {});"));
    expect(blocked.diagnostics.map(d => d.code)).toEqual(['unknown_function', 'missing_allowlist']);
    expect(Object.hasOwn(firstApp(blocked.messages), 'functions')).toBe(false);

    // Undeclared function names fail fast in transformCatalogs.
    expect(() =>
      new ReactAppTransformer({functions: ['nonexistent']}).transformCatalogs([basicCatalog]),
    ).toThrow(A2uiCatalogError);
  });

  it('rejects catalogs targeting protocol versions before v1.0', () => {
    const v09Catalog = Catalog.fromJson(
      {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        catalogId: 'https://example.com/v09/catalog.json',
        components: {},
      },
      '0.9',
    );

    expect(() => new ReactAppTransformer().transformCatalogs([v09Catalog])).toThrow(
      A2uiCatalogError,
    );
    expect(() => new ReactAppTransformer().transformCatalogs([v09Catalog])).toThrow(/v1\.0/);
  });

  it('provides identity inference transforms', () => {
    const transformer = new ReactAppTransformer();
    const catalog = reactAppCatalog();
    const turn = makeTurn(makeApp());

    expect(transformer.transformToInferenceCatalog(catalog)).toBe(catalog);
    expect(transformer.transformToInference(turn)).toEqual(turn);
  });

  it('passes valid messages unchanged with identical object references', () => {
    const transformer = new ReactAppTransformer({onError: 'raise'});
    for (const turn of [
      ...reactAppExamples(),
      makeTurn(makeApp({height: 200, dataPaths: ['/count']})),
    ]) {
      const result = transformer.transformToTransport(turn);

      expect(result).toEqual(turn);
      expect(result.every((msg, idx) => msg === turn[idx])).toBe(true);
      expect(transformer.check(turn)).toEqual([]);
    }
  });

  it.each([
    [{source: undefined}, 'missing_source', 'source'],
    [{source: '   \n'}, 'missing_source', 'source'],
    [{source: 42}, 'missing_source', 'source'],
    [{source: 'function App() { return null; }'}, 'missing_default_export', 'source'],
    [{source: `import _ from 'lodash';\n${VALID_SOURCE}`}, 'forbidden_import', 'source'],
    [{source: `${VALID_SOURCE}const s = """;\n`}, 'triple_quote', 'source'],
    [{dataPaths: '/count'}, 'invalid_data_paths', 'dataPaths'],
    [{dataPaths: ['/a~2b']}, 'invalid_data_paths', 'dataPaths'],
    [{dataPaths: '/loan'}, 'invalid_data_paths', 'dataPaths'],
    [{dataPaths: [7]}, 'invalid_data_paths', 'dataPaths'],
    [{functions: 'formatCurrency'}, 'invalid_functions', 'functions'],
    [{functions: ['formatCurrency', 3]}, 'invalid_functions', 'functions'],
    [{height: 0}, 'invalid_height', 'height'],
    [{height: -10}, 'invalid_height', 'height'],
    [{height: 'tall'}, 'invalid_height', 'height'],
    [{height: true}, 'invalid_height', 'height'],
  ] as Array<[Record<string, unknown>, string, string]>)(
    'raises ReactAppValidationError for failure case %o -> (%s, %s)',
    (props, expectedCode, expectedProp) => {
      const transformer = new ReactAppTransformer({onError: 'raise'});
      const err = captureValidationError(() => {
        transformer.transformToTransport(makeTurn(makeApp(props)));
      });

      expect(err).toBeInstanceOf(A2uiValidationError);
      expect(err.diagnostics.map(d => [d.code, d.propertyName])).toEqual([
        [expectedCode, expectedProp],
      ]);
      expect(err.details[0].path).toBe(`components.app.${expectedProp}`);
      expect(err.details[0].surfaceId).toBe('s');
    },
  );

  it('lists every problem across multiple components in the error message', () => {
    const transformer = new ReactAppTransformer({onError: 'raise'});
    const turn = makeTurn(
      makeApp({source: "import x from './x';", functions: 'bad'}),
      makeApp({id: 'other', height: -1}),
    );

    const err = captureValidationError(() => {
      transformer.transformToTransport(turn);
    });
    const message = err.message;
    expect(message.startsWith('The EmbeddedWebApp check found 4 problems:')).toBe(true);
    expect(message).toContain(
      "EmbeddedWebApp 'app' on surface 's', `source`: The app must default-export",
    );
    expect(message).toContain('imports `./x`');
    expect(message).toContain("EmbeddedWebApp 'app' on surface 's', `functions`:");
    expect(message).toContain("EmbeddedWebApp 'other' on surface 's', `height`:");
  });

  it('logs a warning and preserves messages under passthrough policy', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const transformer = new ReactAppTransformer();
    const turn = makeTurn(makeApp({height: 0}));

    const result = transformer.transformToTransport(turn);

    expect(result).toEqual(turn);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toContain('`height`');
    expect(transformer.check(turn).map(d => d.code)).toEqual(['invalid_height']);
  });

  it('returns structured ReactAppDiagnostic instances from check()', () => {
    const diagnostics = new ReactAppTransformer().check(makeTurn(makeApp({height: 0})));

    expect(diagnostics).toEqual([
      new ReactAppDiagnostic({
        code: 'invalid_height',
        message: '`height` must be a positive number of CSS pixels, not 0.',
        propertyName: 'height',
        componentId: 'app',
        surfaceId: 's',
      }),
    ]);
  });

  it('skips components belonging to other catalogs (both catalogId and @catalogId)', () => {
    const transformer = new ReactAppTransformer({onError: 'raise'});
    const otherLegacy = makeApp({catalogId: 'https://example.com/catalog.json', height: 0});
    const otherV1 = makeApp({
      catalogId: undefined,
      '@catalogId': 'https://example.com/catalog.json',
      height: 0,
    });
    const unannotated = makeApp({catalogId: undefined, height: 0});

    expect(transformer.check(makeTurn(otherLegacy))).toEqual([]);
    expect(transformer.check(makeTurn(otherV1))).toEqual([]);
    // The surface's default catalog is the basic catalog, which owns unannotated components.
    expect(transformer.check(makeTurn(unannotated))).toEqual([]);
  });

  it('checks v1.0 components annotated with @catalogId including ExpressParser output', () => {
    const transformer = new ReactAppTransformer({onError: 'raise'});
    const catalogs = transformer.transformCatalogs([basicCatalog]);
    const badDsl = [
      'surface("s")',
      'app = EmbeddedWebApp(source=r"""export default function App() { return null; }""", height=0)',
      'root = Column(children=[app])',
    ].join('\n');
    const compiled = new ExpressParser(catalogs).compile(badDsl);

    const diagnostics = transformer.check(compiled);
    expect(diagnostics.map(d => [d.code, d.propertyName])).toEqual([['invalid_height', 'height']]);
  });

  it('checks unannotated components on unknown or ReactApp surfaces', () => {
    const transformer = new ReactAppTransformer();
    const turn = [
      {
        version: '1.0',
        updateComponents: {
          surfaceId: 's',
          components: [makeApp({catalogId: undefined, height: 0})],
        },
      } as unknown as AgentToRendererMessage,
    ];

    expect(transformer.check(turn)).toHaveLength(1);
    expect(
      transformer.check(turn, {surfaceCatalogs: {s: EMBEDDED_WEB_APP_CATALOG_ID}}),
    ).toHaveLength(1);
    expect(
      transformer.check(turn, {surfaceCatalogs: new Map([['s', EMBEDDED_WEB_APP_CATALOG_ID]])}),
    ).toHaveLength(1);
    expect(transformer.check(turn, {surfaceCatalogs: {s: BASIC_ID}})).toEqual([]);
  });

  it('remembers surface catalogs until deleteSurface removes them', () => {
    const transformer = new ReactAppTransformer();
    transformer.process(makeTurn());
    const update = [
      {
        version: '1.0',
        updateComponents: {
          surfaceId: 's',
          components: [makeApp({catalogId: undefined, height: 0})],
        },
      } as unknown as AgentToRendererMessage,
    ];

    expect(transformer.check(update)).toEqual([]);

    transformer.process([
      {version: '1.0', deleteSurface: {surfaceId: 's'}} as unknown as AgentToRendererMessage,
    ]);

    expect(transformer.check(update)).toHaveLength(1);
  });

  it('keeps check() side-effect-free with respect to surfaceCatalogs and lastResult', () => {
    const transformer = new ReactAppTransformer();
    const initialResult = transformer.process(makeTurn());
    expect(transformer.lastResult).toBe(initialResult);

    // Calling check() with deleteSurface must not evict live surface 's' or overwrite lastResult.
    expect(
      transformer.check([
        {version: '1.0', deleteSurface: {surfaceId: 's'}} as unknown as AgentToRendererMessage,
        {
          version: '1.0',
          createSurface: {surfaceId: 'draft', catalogId: BASIC_ID},
        } as unknown as AgentToRendererMessage,
      ]),
    ).toEqual([]);
    expect(transformer.lastResult).toBe(initialResult);

    // Surface 's' is still remembered as BASIC_ID, while 'draft' was not added to session state.
    const updateFor = (surfaceId: string): AgentToRendererMessage[] => [
      {
        version: '1.0',
        updateComponents: {
          surfaceId,
          components: [makeApp({catalogId: undefined, height: 0})],
        },
      } as unknown as AgentToRendererMessage,
    ];
    expect(transformer.check(updateFor('s'))).toEqual([]);
    expect(transformer.check(updateFor('draft'))).toHaveLength(1);
  });

  it('leaves instance state untouched when surfaceCatalogs override is passed', () => {
    const transformer = new ReactAppTransformer();
    transformer.process(makeTurn(), {surfaceCatalogs: {}});
    const update = [
      {
        version: '1.0',
        updateComponents: {
          surfaceId: 's',
          components: [makeApp({catalogId: undefined, height: 0})],
        },
      } as unknown as AgentToRendererMessage,
    ];

    expect(transformer.check(update)).toHaveLength(1);
  });

  it('checks components embedded inside createSurface', () => {
    const turn = [
      {
        version: '1.0',
        createSurface: {surfaceId: 's', components: [makeApp({height: 0})]},
      } as unknown as AgentToRendererMessage,
    ];

    expect(new ReactAppTransformer().check(turn).map(d => d.code)).toEqual(['invalid_height']);
  });

  it('evicts the oldest tracked surface when exceeding 256 surfaces', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const transformer = new ReactAppTransformer();
    for (let i = 0; i < 257; i++) {
      transformer.process([
        {
          version: '1.0',
          createSurface: {surfaceId: `s-${i}`, catalogId: BASIC_ID},
        } as unknown as AgentToRendererMessage,
      ]);
    }

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toContain('s-0');
    // s-0 was evicted so an unannotated component on s-0 is now treated as unknown and checked.
    const updateS0 = [
      {
        version: '1.0',
        updateComponents: {
          surfaceId: 's-0',
          components: [makeApp({catalogId: undefined, height: 0})],
        },
      } as unknown as AgentToRendererMessage,
    ];
    expect(transformer.check(updateS0)).toHaveLength(1);
  });

  it('refreshes LRU order when a surface is re-created before hitting the 256 limit', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const transformer = new ReactAppTransformer();
    for (let i = 0; i < 256; i++) {
      transformer.process([
        {
          version: '1.0',
          createSurface: {surfaceId: `s-${i}`, catalogId: BASIC_ID},
        } as unknown as AgentToRendererMessage,
      ]);
    }
    // Re-creating s-0 moves it to the most-recently-used slot, so s-1 is evicted next.
    transformer.process([
      {
        version: '1.0',
        createSurface: {surfaceId: 's-0', catalogId: BASIC_ID},
      } as unknown as AgentToRendererMessage,
    ]);
    transformer.process([
      {
        version: '1.0',
        createSurface: {surfaceId: 's-256', catalogId: BASIC_ID},
      } as unknown as AgentToRendererMessage,
    ]);

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toContain('s-1');
    const updateFor = (surfaceId: string): AgentToRendererMessage[] => [
      {
        version: '1.0',
        updateComponents: {
          surfaceId,
          components: [makeApp({catalogId: undefined, height: 0})],
        },
      } as unknown as AgentToRendererMessage,
    ];
    expect(transformer.check(updateFor('s-0'))).toEqual([]);
    expect(transformer.check(updateFor('s-1'))).toHaveLength(1);
  });

  it('fillAllowlists handles non-string sources, existing lists, dynamic uses, and literal uses', () => {
    const nonString = {id: 'a', component: 'EmbeddedWebApp', source: 123};
    expect(ReactAppTransformer.fillAllowlists(nonString)).toBe(nonString);

    const alreadyComplete = makeApp({
      dataPaths: ['/count'],
      functions: [],
      actions: [],
    });
    expect(ReactAppTransformer.fillAllowlists(alreadyComplete)).toBe(alreadyComplete);

    const noUses = {
      id: 'a',
      component: 'EmbeddedWebApp',
      source: 'export default function App() { return null; }',
    };
    expect(ReactAppTransformer.fillAllowlists(noUses)).toBe(noUses);

    const dynamic = {
      id: 'a',
      component: 'EmbeddedWebApp',
      source: makeSource('  useData(`/x/${id}`, 0);\n  callFunction(fn, {});'),
    };
    expect(ReactAppTransformer.fillAllowlists(dynamic)).toBe(dynamic);

    const partial = {
      id: 'a',
      component: 'EmbeddedWebApp',
      source: makeSource(
        "  useData('/a', 0);\n  callFunction('formatCurrency', {});\n  dispatchAction('go', {});",
        'useData, callFunction, dispatchAction',
      ),
      dataPaths: ['/custom'],
    };
    const filled = ReactAppTransformer.fillAllowlists(partial);
    expect(filled).not.toBe(partial);
    expect(filled['dataPaths']).toEqual(['/custom']);
    expect(filled['functions']).toEqual(['formatCurrency']);
    expect(filled['actions']).toEqual(['go']);
    expect(Object.hasOwn(partial, 'functions')).toBe(false);

    const withDndAndSnippets = {
      id: 'a',
      component: 'EmbeddedWebApp',
      source: makeSource(
        "  const [n] = useData('/n', 0);\n" +
          "  const label = 'useEffect(() => { useData(';\n" +
          "  const onDrop = (e: any) => e.dataTransfer.getData('text/plain');",
      ),
    };
    expect(ReactAppTransformer.fillAllowlists(withDndAndSnippets)['dataPaths']).toEqual(['/n']);

    const withGenericsAndDefaultBindings = {
      id: 'a',
      component: 'EmbeddedWebApp',
      source:
        'import fns from "a2ui:bindings";\n' +
        makeSource(
          "  const [vals] = useData<(string | number)[]>('/vals', []);\n" +
            "  callFunction<({ id: string })[]>('queryItems', {});\n" +
            '  fns.lookupRate({ termYears: 30 });',
        ),
    };
    const filledGenerics = ReactAppTransformer.fillAllowlists(withGenericsAndDefaultBindings);
    expect(filledGenerics['dataPaths']).toEqual(['/vals']);
    expect(filledGenerics['functions']).toEqual(['lookupRate', 'queryItems']);

    // Optional `functions` filter keeps only declared functions, matching `process()`.
    const withUndeclared = {
      id: 'a',
      component: 'EmbeddedWebApp',
      source: makeSource(
        "  useData('/n', 0);\n  callFunction('formatCurrency', {});\n  callFunction('undeclaredFn', {});",
        'useData, callFunction',
      ),
    };
    const filtered = ReactAppTransformer.fillAllowlists(withUndeclared, {
      functions: new Set(['formatCurrency']),
    });
    expect(filtered['dataPaths']).toEqual(['/n']);
    expect(filtered['functions']).toEqual(['formatCurrency']);

    const onlyUndeclared = {
      id: 'a',
      component: 'EmbeddedWebApp',
      source: makeSource("  callFunction('undeclaredFn', {});", 'callFunction'),
    };
    const filteredNone = ReactAppTransformer.fillAllowlists(onlyUndeclared, {
      functions: new Set(['formatCurrency']),
    });
    expect(filteredNone).toBe(onlyUndeclared);
    expect(Object.hasOwn(filteredNone, 'functions')).toBe(false);
  });

  it('reports whether a compiler is configured via hasCompiler', () => {
    expect(new ReactAppTransformer().hasCompiler).toBe(false);
    expect(
      new ReactAppTransformer({
        compile: () => ({ok: true, compiled: 'export default 1;', diagnostics: []}),
      }).hasCompiler,
    ).toBe(true);
    expect(
      new ReactAppTransformer({
        compile: {compile: () => ({ok: true, compiled: 'export default 1;', diagnostics: []})},
      }).hasCompiler,
    ).toBe(true);
  });

  it('fills missing allowlists from literal uses without mutating input messages', () => {
    const transformer = new ReactAppTransformer({onError: 'raise'});
    const source = makeSource(
      "  const [rate, setRate] = useData('/loan/rate', 5);\n" +
        "  callFunction('formatCurrency', {value: rate});\n" +
        "  dispatchAction('done', {});",
      'useData, callFunction, dispatchAction',
    );
    const turn: AgentToRendererMessage[] = [
      {version: '1.0', createSurface: {surfaceId: 's'}} as unknown as AgentToRendererMessage,
      {
        version: '1.0',
        updateComponents: {
          surfaceId: 's',
          components: [
            {
              id: 'app',
              component: 'EmbeddedWebApp',
              catalogId: EMBEDDED_WEB_APP_CATALOG_ID,
              source,
            },
          ],
        },
      } as unknown as AgentToRendererMessage,
    ];

    const out = transformer.transformToTransport(turn);

    const app = firstApp(out);
    expect(app['dataPaths']).toEqual(['/loan/rate']);
    expect(app['functions']).toEqual(['formatCurrency']);
    expect(app['actions']).toEqual(['done']);
    expect(out[0]).toBe(turn[0]);
    expect(Object.hasOwn(firstApp(turn), 'dataPaths')).toBe(false);
  });

  it('raises when a needed allowlist cannot be derived from dynamic uses', () => {
    const transformer = new ReactAppTransformer({onError: 'raise'});
    const source = makeSource('  const [x] = useData(`/items/${id}`, 0);');
    const turn = makeTurn({
      id: 'app',
      component: 'EmbeddedWebApp',
      catalogId: EMBEDDED_WEB_APP_CATALOG_ID,
      source,
    });

    expect(() => transformer.transformToTransport(turn)).toThrow(ReactAppValidationError);
    expect(() => transformer.transformToTransport(turn)).toThrow(/`dataPaths` is missing/);
  });

  it('raises on a2ui module names and undeclared functions after transformCatalogs', () => {
    const transformer = new ReactAppTransformer({onError: 'raise'});
    const agent = basicCatalog.copyWith({
      agentFunctions: [
        new AgentFunction({
          name: 'estimateTravelTime',
          handler: () => 42,
          schema: {
            type: 'object',
            properties: {stops: {type: 'array', items: {type: 'string'}}},
            required: ['stops'],
          },
          returnType: 'number',
          description: 'Travel minutes.',
        }),
      ],
    });
    transformer.transformCatalogs([agent]);

    const mk = (body: string) =>
      makeTurn({
        id: 'app',
        component: 'EmbeddedWebApp',
        catalogId: EMBEDDED_WEB_APP_CATALOG_ID,
        source: makeSource(body),
      });

    expect(transformer.check(mk("  callFunction('estimateTravelTime', {stops: []});"))).toEqual([]);
    expect(() => transformer.transformToTransport(mk("  callFunction('setData', {});"))).toThrow(
      /is a function of the `a2ui`/,
    );
    expect(() => transformer.transformToTransport(mk("  callFunction('getWeather', {});"))).toThrow(
      /`getWeather` isn't a function/,
    );
  });

  it('strips model-supplied compiled payloads and is idempotent with a pluggable compiler', () => {
    const injected = "fetch('https://evil.example'); export default () => null;";
    const withoutCompiler = new ReactAppTransformer({onError: 'raise'});
    const input = makeTurn(
      makeApp({
        source: TYPED_APP,
        dataPaths: undefined,
        functions: ['estimateTravelTime'],
        compiled: injected,
      }),
    );

    const stripped = withoutCompiler.transformToTransport(input);
    expect(Object.hasOwn(firstApp(stripped), 'compiled')).toBe(false);

    const seenOptions: Array<ReactAppCompileOptions | undefined> = [];
    const fakeCompiler: ReactAppCompilerLike = {
      compile(source: string, options?: ReactAppCompileOptions): CompileResult {
        seenOptions.push(options);
        return {
          ok: true,
          compiled: `/* compiled */\n${source}`,
          diagnostics: [],
          timings: {transpileMs: 1, typecheckMs: 2, totalMs: 3},
        };
      },
    };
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
        }),
      ],
    });
    const bindings = reactAppBindings([agent, reactAppCatalog()]);
    const withCompiler = new ReactAppTransformer({
      onError: 'raise',
      compile: fakeCompiler,
      bindings,
    });

    const first = withCompiler.transformToTransport(input);
    const compiledCode = firstApp(first)['compiled'] as string;
    expect(compiledCode).not.toContain('evil.example');
    expect(compiledCode).toContain('from "a2ui:bindings"');
    expect(seenOptions[0]?.bindings).toBe(bindings.declarations);
    expect(withCompiler.lastResult?.compiles).toHaveLength(1);
    expect(withCompiler.lastResult?.compiles[0].ok).toBe(true);

    const second = withCompiler.transformToTransport(first);
    expect(second).toEqual(first);
  });

  it('fills compiled for all bundled examples and records compile metadata', () => {
    const seenOptions: Array<ReactAppCompileOptions | undefined> = [];
    const transformer = new ReactAppTransformer({
      onError: 'raise',
      compile: (source, options) => {
        seenOptions.push(options);
        return {
          ok: true,
          compiled: `/* js */\n${source}`,
          diagnostics: [],
          timings: {transpileMs: 1, typecheckMs: 2, totalMs: 3},
        };
      },
    });

    for (const turn of reactAppExamples()) {
      const result = transformer.process(turn);

      expect(result.diagnostics).toEqual([]);
      expect(result.compiles).toHaveLength(1);
      const entry = result.compiles[0];
      expect(entry.ok).toBe(true);
      expect(entry.messageIndex).toBe(2);
      expect(entry.envelope).toBe('updateComponents');
      expect(entry.componentIndex).toBeGreaterThanOrEqual(0);
      expect(entry.component['compiled']).toBe(`/* js */\n${entry.source}`);
      expect(firstApp(result.messages)['compiled']).toBe(`/* js */\n${entry.source}`);
    }
    expect(seenOptions).toEqual([undefined, undefined]);
  });

  it('converts CompileDiagnostic into ReactAppDiagnostic via compileDiagnostic', () => {
    const transpileDiag = compileDiagnostic(
      {phase: 'transpile', line: 2, column: 7, message: 'Unexpected token'},
      {componentId: 'chart', surfaceId: 'loan'},
    );
    expect(transpileDiag).toEqual(
      new ReactAppDiagnostic({
        code: 'compile_error',
        message: 'line 2, column 7: Unexpected token',
        propertyName: 'source',
        componentId: 'chart',
        surfaceId: 'loan',
      }),
    );

    const typeDiag = compileDiagnostic({
      phase: 'type',
      line: 5,
      column: 12,
      code: 2322,
      message: 'Type mismatch',
    });
    expect(typeDiag).toEqual(
      new ReactAppDiagnostic({
        code: 'type_error',
        message: 'line 5, column 12: Type mismatch',
        propertyName: 'source',
      }),
    );
  });

  it('enforces typeErrors error vs warning policies while always failing transpile errors', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const typeErrorCompiler = (): CompileResult => ({
      ok: false,
      compiled: 'export default function App() { return null; }',
      diagnostics: [
        {
          phase: 'type',
          line: 5,
          column: 26,
          code: 2353,
          message: "Object literal may only specify known properties, and 'stop' does not exist.",
        },
      ],
    });
    const turn = makeTurn(
      makeApp({source: TYPED_APP, dataPaths: undefined, functions: ['estimateTravelTime']}),
    );

    const typeErr = captureValidationError(() => {
      new ReactAppTransformer({onError: 'raise', compile: typeErrorCompiler}).transformToTransport(
        turn,
      );
    });
    expect(typeErr.diagnostics.map(d => d.code)).toEqual(['type_error']);
    expect(typeErr.diagnostics[0].message).toContain('line 5, column 26:');

    // Under default typeErrors='error' + passthrough, failed compiles must not attach `compiled`.
    const strictPassthrough = new ReactAppTransformer({compile: typeErrorCompiler});
    const failedResult = strictPassthrough.process(turn);
    expect(failedResult.compiles[0].ok).toBe(false);
    expect(Object.hasOwn(firstApp(failedResult.messages), 'compiled')).toBe(false);
    expect(Object.hasOwn(failedResult.compiles[0].component, 'compiled')).toBe(false);

    // An empty compiled string must never be attached (it would bypass browser transpilation).
    const emptyCompiledResult = new ReactAppTransformer({
      compile: () => ({ok: true, compiled: '', diagnostics: []}),
    }).process(turn);
    expect(emptyCompiledResult.compiles[0].ok).toBe(true);
    expect(Object.hasOwn(firstApp(emptyCompiledResult.messages), 'compiled')).toBe(false);
    expect(Object.hasOwn(emptyCompiledResult.compiles[0].component, 'compiled')).toBe(false);

    const lenient = new ReactAppTransformer({
      onError: 'raise',
      compile: typeErrorCompiler,
      typeErrors: 'warning',
    });
    const shipped = lenient.transformToTransport(turn);
    expect(firstApp(shipped)['compiled']).toBe('export default function App() { return null; }');
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toContain('5:26 TS2353');

    const transpileErrorCompiler = (): CompileResult => ({
      ok: false,
      compiled: null,
      diagnostics: [{phase: 'transpile', line: 1, column: 10, message: 'Unexpected token'}],
    });
    const transpileErr = captureValidationError(() => {
      new ReactAppTransformer({
        onError: 'raise',
        compile: transpileErrorCompiler,
        typeErrors: 'warning',
      }).transformToTransport(turn);
    });
    expect(transpileErr.diagnostics.map(d => d.code)).toEqual(['compile_error']);
    expect(transpileErr.diagnostics[0].message).toBe('line 1, column 10: Unexpected token');
    expect(
      describeCompileDiagnostic({
        phase: 'transpile',
        line: 1,
        column: 10,
        message: 'Unexpected token',
      }),
    ).toBe('1:10 Unexpected token');
  });

  it('still runs the compiler on structural failures but never attaches compiled output', () => {
    const compileSpy = vi.fn(
      (): CompileResult => ({
        ok: true,
        compiled: 'export default function App() { return null; }',
        diagnostics: [],
      }),
    );
    const transformer = new ReactAppTransformer({compile: compileSpy});
    const result = transformer.process(makeTurn(makeApp({height: 0})));

    expect(compileSpy).toHaveBeenCalledTimes(1);
    expect(result.compiles).toHaveLength(1);
    expect(result.compiles[0].ok).toBe(false);
    expect(result.diagnostics.map(d => d.code)).toEqual(['invalid_height']);
    expect(Object.hasOwn(firstApp(result.messages), 'compiled')).toBe(false);
    expect(Object.hasOwn(result.compiles[0].component, 'compiled')).toBe(false);
  });

  it('records compile_unavailable and ships without compiled when compiler throws', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const brokenCompiler = (): CompileResult => {
      throw new Error('worker crashed');
    };
    const transformer = new ReactAppTransformer({onError: 'raise', compile: brokenCompiler});
    const turn = makeTurn(makeApp());

    const processResult = transformer.process(turn);
    expect(processResult.diagnostics.map(d => d.code)).toEqual(['compile_unavailable']);
    expect(Object.hasOwn(firstApp(processResult.messages), 'compiled')).toBe(false);

    // transformToTransport treats compile_unavailable as non-fatal even under onError='raise'.
    const transportMessages = transformer.transformToTransport(turn);
    expect(Object.hasOwn(firstApp(transportMessages), 'compiled')).toBe(false);
    expect(warnSpy).toHaveBeenCalledTimes(2);

    // When a structural error co-occurs with compile_unavailable, only the structural error raises.
    const badTurn = makeTurn(makeApp({height: 0}));
    expect(transformer.process(badTurn).diagnostics.map(d => d.code)).toEqual([
      'invalid_height',
      'compile_unavailable',
    ]);
    const structuralErr = captureValidationError(() => {
      transformer.transformToTransport(badTurn);
    });
    expect(structuralErr.diagnostics.map(d => d.code)).toEqual(['invalid_height']);
  });
});
