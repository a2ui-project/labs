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

import {A2uiValidationError} from '@a2ui/web_core/errors';
import {describe, expect, it} from 'vitest';

import {
  ALLOWED_MODULES,
  ReactAppDiagnostic,
  ReactAppValidationError,
  checkReactApp,
  type CheckReactAppOptions,
} from './index.js';

const HEADER = 'import { useEffect, useState } from "react";\n';

const VALID_SOURCE = `import { useState } from 'react';
import { Button, useData } from 'a2ui';

export default function App() {
  const [count, setCount] = useData<number>('/count', 0);
  return <Button onClick={() => setCount(count + 1)}>{count}</Button>;
}
`;

function makeSource(body: string, imports = 'useData, callFunction, Button'): string {
  return (
    HEADER +
    `import { ${imports} } from "a2ui";\n` +
    'export default function App() {\n' +
    body +
    '\n  return null;\n}\n'
  );
}

function makeApp(props: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'app',
    component: 'EmbeddedWebApp',
    source: VALID_SOURCE,
    dataPaths: ['/count'],
    ...props,
  };
}

function codes(
  component: Readonly<Record<string, unknown>>,
  options?: CheckReactAppOptions,
): Array<readonly [string, string]> {
  return checkReactApp(component, options).map(d => [d.code, d.propertyName] as const);
}

describe('checkReactApp', () => {
  it('exposes the runtime allowed modules list', () => {
    expect(ALLOWED_MODULES).toEqual([
      'react',
      'react/jsx-runtime',
      'react-dom',
      'react-dom/client',
      'a2ui',
      'a2ui:bindings',
    ]);
  });

  it.each([
    ["  fetch('https://api.example.com/price');", 'fetch'],
    ['  const r = new XMLHttpRequest();', 'XMLHttpRequest'],
    ["  const ws = new WebSocket('wss://x');", 'WebSocket'],
    ["  const es = new EventSource('/s');", 'EventSource'],
    ["  navigator.sendBeacon('/b', '');", 'navigator.sendBeacon'],
    ["  location.href = 'https://evil.example';", 'location navigation'],
    ["  window.location = 'https://evil.example';", 'location navigation'],
    ["  location.assign('https://evil.example');", 'location navigation'],
    ["  window.open('https://x');", 'window.open'],
  ])('reports forbidden browser APIs with guidance: %s', (body, api) => {
    const diagnostics = checkReactApp({
      id: 'app',
      component: 'EmbeddedWebApp',
      source: makeSource(body),
    });

    expect(diagnostics.map(d => [d.code, d.propertyName])).toEqual([['forbidden_api', 'source']]);
    expect(diagnostics[0].message).toContain(api);
    expect(diagnostics[0].message).toContain('never simulate');
  });

  it.each([
    [
      "  useEffect(() => { useData('/route/m', 1)[1](2); }, []);",
      'useData',
      'a `useEffect` callback',
    ],
    ['  const v = useMemo(() => useState(0), []);', 'useState', 'a `useMemo` callback'],
    [
      '  const el = <Button onClick={() => { const [a] = useState(0); }} />;',
      'useState',
      'the `onClick` handler',
    ],
    ['  const rows = [1, 2].map(i => useData(`/rows/${i}`, 0));', 'useData', 'a `.map` callback'],
  ])('reports misplaced hooks: %s', (body, hook, where) => {
    const diagnostics = checkReactApp({
      id: 'app',
      component: 'EmbeddedWebApp',
      source: makeSource(body),
    });

    const misplaced = diagnostics.filter(d => d.code === 'misplaced_hook');
    expect(misplaced).toHaveLength(1);
    expect(misplaced[0].message.startsWith(`\`${hook}\` is called inside ${where}.`)).toBe(true);
    expect(misplaced[0].message).toContain('#321');
  });

  it('passes top-level hooks and brackets inside string literals', () => {
    const body =
      "  const [n, setN] = useData<number>('/n', 0);\n" +
      "  const label = 'useEffect(() => { useData(';\n" +
      '  useEffect(() => { setN(n + 1); }, [n]);\n' +
      "  const el = <Button onClick={() => setN(0)}>Don't</Button>;";

    expect(
      codes({id: 'app', component: 'EmbeddedWebApp', source: makeSource(body), dataPaths: ['/n']}),
    ).toEqual([]);
  });

  it('rejects a2ui module exports passed to callFunction or listed in functions', () => {
    const component = {
      id: 'app',
      component: 'EmbeddedWebApp',
      source: makeSource("  callFunction('setData', {path: '/x', value: 1});"),
      functions: ['getData'],
    };

    const diagnostics = checkReactApp(component);

    expect(diagnostics.map(d => [d.code, d.propertyName])).toEqual([
      ['unknown_function', 'source'],
      ['unknown_function', 'functions'],
    ]);
    expect(
      diagnostics[0].message.startsWith(
        "`setData` is a function of the `a2ui` module, not a catalog function: import it from 'a2ui' and call `setData(...)` directly.",
      ),
    ).toBe(true);
  });

  it('reports undeclared functions when catalog functions are provided', () => {
    const component = {
      id: 'app',
      component: 'EmbeddedWebApp',
      source: makeSource("  callFunction('getWeather', {});"),
      functions: ['getWeather'],
    };

    expect(codes(component)).toEqual([]);
    const diagnostics = checkReactApp(component, {
      functions: new Set(['formatCurrency', 'now']),
    });
    expect(diagnostics.map(d => [d.code, d.propertyName])).toEqual([
      ['unknown_function', 'source'],
      ['unknown_function', 'functions'],
    ]);
    expect(diagnostics[0].message).toBe(
      "`getWeather` isn't a function the catalogs declare. The app can call only these: `formatCurrency`, `now`.",
    );

    const noneKnown = checkReactApp(component, {functions: []});
    expect(noneKnown[0].message).toBe(
      "`getWeather` isn't a function the catalogs declare. The app can call only these: none.",
    );
  });

  it('checks that allowlists cover every literal path, function, and action used', () => {
    const source = makeSource(
      "  const [rate] = useData('/loan/rate', 5);\n" +
        "  const [x] = useData('/other/x', 5);\n" +
        "  callFunction('formatCurrency', {});\n" +
        "  dispatchAction('submit', {});",
      'useData, callFunction, dispatchAction',
    );

    expect(
      codes({
        id: 'app',
        component: 'EmbeddedWebApp',
        source,
        dataPaths: ['/loan'],
        functions: ['formatCurrency'],
        actions: ['submit'],
      }),
    ).toEqual([['unlisted_use', 'dataPaths']]);

    expect(
      codes({
        id: 'app',
        component: 'EmbeddedWebApp',
        source,
        dataPaths: ['/loan', '/other/x'],
        actions: ['submit'],
      }),
    ).toEqual([['missing_allowlist', 'functions']]);

    expect(
      codes({
        id: 'app',
        component: 'EmbeddedWebApp',
        source,
        dataPaths: ['/loan', '/other/x'],
        functions: ['formatCurrency'],
      }),
    ).toEqual([['missing_allowlist', 'actions']]);

    // Trailing slash normalizes prefix; sibling prefix `/loan` does not match `/loan2/rate`.
    const siblingSource = makeSource(
      "  const [a] = useData('/loan/rate', 1);\n  const [b] = useData('/loan2/rate', 2);",
    );
    expect(
      codes({
        id: 'app',
        component: 'EmbeddedWebApp',
        source: siblingSource,
        dataPaths: ['/loan/'],
      }),
    ).toEqual([['unlisted_use', 'dataPaths']]);
  });

  it('accepts relative data paths and escaped JSON pointers but rejects empty root pointer', () => {
    const relativeSource = makeSource("  const [name] = useData('name', '');");
    expect(
      codes({
        id: 'app',
        component: 'EmbeddedWebApp',
        source: relativeSource,
        dataPaths: ['name', '/a~0b'],
      }),
    ).toEqual([]);

    expect(codes(makeApp({dataPaths: ['/count', '/a~0b/c~1d', '/items/0']}))).toEqual([]);
    expect(codes(makeApp({dataPaths: ['']}))).toEqual([['invalid_data_paths', 'dataPaths']]);
    expect(codes(makeApp({dataPaths: ['/__proto__/polluted']}))).toEqual([
      ['invalid_data_paths', 'dataPaths'],
    ]);
    expect(codes(makeApp({dataPaths: ['/items/constructor/x']}))).toEqual([
      ['invalid_data_paths', 'dataPaths'],
    ]);
    expect(codes(makeApp({dataPaths: ['/prototype']}))).toEqual([
      ['invalid_data_paths', 'dataPaths'],
    ]);

    // Root '/' allows absolute paths but does not match relative or empty paths.
    expect(codes(makeApp({dataPaths: ['/']}))).toEqual([]);
    expect(
      codes({
        id: 'app',
        component: 'EmbeddedWebApp',
        source: relativeSource,
        dataPaths: ['/'],
      }),
    ).toEqual([['unlisted_use', 'dataPaths']]);
    expect(
      codes({
        id: 'app',
        component: 'EmbeddedWebApp',
        source: makeSource("  const [x] = useData('', 0);"),
        dataPaths: ['/'],
      }),
    ).toEqual([['unlisted_use', 'dataPaths']]);
  });

  it('flags compiled when checkReactApp is called directly', () => {
    expect(codes(makeApp({compiled: 'x'}))).toEqual([['compiled_set', 'compiled']]);
  });

  it.each([
    "import React, { useState } from 'react';\nexport default function App() {}",
    'import {\n  useEffect,\n  useState,\n} from "react";\nexport default App;',
    "import * as R from 'react';\nexport default () => null;",
    "import type { JsonValue } from 'a2ui';\nexport default () => null;",
    "import { jsx } from 'react/jsx-runtime';\nexport default () => null;",
    "import { createRoot } from 'react-dom/client';\nexport default () => null;",
    "// import _ from 'lodash';\nexport default () => null;",
    "/* import _ from 'lodash'; */\nexport default () => null;",
    'const s = \'import _ from "lodash"\';\nexport default () => null;',
    "const url = 'https://example.com';\nexport default () => null;",
    'const help = "Use require(x) or import(\'lodash\')";\nexport default () => null;',
    'const help = "Try import a from \'b\'";\nexport default () => null;',
    "const help = `Try import a from 'b' and require('fs')`;\nexport default () => null;",
    "loader.import('plugin');\nexport default () => null;",
    "validator.require('field');\nexport default () => null;",
    'function App() {}\nexport { App as default };',
  ])('allows valid import forms and comments: %s', source => {
    expect(codes(makeApp({source, dataPaths: []}))).toEqual([]);
  });

  it('does not let string literals satisfy default export or hide template-expression imports', () => {
    expect(
      codes(
        makeApp({
          source: 'const s = "export default function App() {}";',
          dataPaths: [],
        }),
      ),
    ).toEqual([['missing_default_export', 'source']]);
    expect(
      codes(
        makeApp({
          source: "const s = `${require('fs')}`;\nexport default () => null;",
          dataPaths: [],
        }),
      ),
    ).toEqual([['forbidden_import', 'source']]);
  });

  it('allows drag-and-drop dataTransfer calls and ordinary location variables/props', () => {
    const source = makeSource(
      "  const [items] = useData('/items', []);\n" +
        "  const location = 'Paris';\n" +
        '  const onDrop = (e: any) => e.dataTransfer.getData("text/plain");\n' +
        '  const onDragStart = (e: any) => e.dataTransfer.setData("text/plain", location);\n' +
        '  return <div data-location={location} onDrop={onDrop} onDragStart={onDragStart}>{items.length}</div>;',
    );

    expect(
      codes({
        id: 'app',
        component: 'EmbeddedWebApp',
        source,
        dataPaths: ['/items'],
      }),
    ).toEqual([]);
  });

  it('does not falsely flag top-level hooks after regexes containing slashes or parens in useMemo', () => {
    const source = makeSource(
      '  const clean = useMemo(() => "a/b".replace(/^\\//, ""), []);\n' +
        '  const open = useMemo(() => "a(b".replace(/\\(/g, "["), []);\n' +
        '  const [count] = useState(0);\n' +
        '  return <div>{clean}{open}{count}</div>;',
      'useData',
    );

    expect(codes({id: 'app', component: 'EmbeddedWebApp', source})).toEqual([]);
  });

  it('allows importing from a2ui:bindings', () => {
    const component = {
      id: 'app',
      component: 'EmbeddedWebApp',
      source:
        'import { estimateTravelTime } from "a2ui:bindings";\n' +
        'export default function App() { return null; }\n',
      functions: ['estimateTravelTime'],
    };

    expect(checkReactApp(component)).toEqual([]);
  });

  it.each([
    "import 'lodash';\nexport default () => null;",
    "import d3 from 'd3';\nexport default () => null;",
    "import { a } from './a';\nexport default () => null;",
    "export { a } from 'lodash';\nexport default () => null;",
    "const m = await import('lodash');\nexport default () => null;",
    'const m = await import(name);\nexport default () => null;',
    "const m = require('lodash');\nexport default () => null;",
  ])('rejects forbidden imports and dynamic loads: %s', source => {
    expect(codes(makeApp({source, dataPaths: []}))).toEqual([['forbidden_import', 'source']]);
  });

  it('reports each forbidden module only once', () => {
    const source = "import a from 'x';\nimport { b } from 'x';\nexport default () => null;";

    expect(codes(makeApp({source, dataPaths: []}))).toEqual([['forbidden_import', 'source']]);
  });

  it('validates actions list, non-finite heights, and null vs undefined properties', () => {
    expect(codes(makeApp({actions: 'submit'}))).toEqual([['invalid_actions', 'actions']]);
    expect(codes(makeApp({actions: ['ok', '']}))).toEqual([['invalid_actions', 'actions']]);
    expect(codes(makeApp({height: Number.NaN}))).toEqual([['invalid_height', 'height']]);
    expect(codes(makeApp({height: Number.POSITIVE_INFINITY}))).toEqual([
      ['invalid_height', 'height'],
    ]);
    expect(codes(makeApp({height: null}))).toEqual([['invalid_height', 'height']]);
    expect(codes(makeApp({dataPaths: null}))).toEqual([['invalid_data_paths', 'dataPaths']]);
    expect(codes(makeApp({compiled: null}))).toEqual([['compiled_set', 'compiled']]);
    expect(codes(makeApp({height: undefined, compiled: undefined}))).toEqual([]);
  });

  it('formats ReactAppDiagnostic and ReactAppValidationError accurately', () => {
    const diag = new ReactAppDiagnostic({
      code: 'invalid_height',
      message: '`height` must be a positive number of CSS pixels, not 0.',
      propertyName: 'height',
      componentId: 'app',
      surfaceId: 's',
    });

    expect(diag.path).toBe('components.app.height');
    expect(diag.toErrorDetail()).toEqual({
      path: 'components.app.height',
      code: 'invalid_height',
      message: '`height` must be a positive number of CSS pixels, not 0.',
      surfaceId: 's',
    });
    expect(diag.describe()).toBe(
      "EmbeddedWebApp 'app' on surface 's', `height`: `height` must be a positive number of CSS pixels, not 0.",
    );

    const anonymous = new ReactAppDiagnostic({
      code: 'missing_source',
      message: 'missing',
      propertyName: 'source',
    });
    expect(anonymous.path).toBe('components.?.source');
    expect(anonymous.describe()).toBe("EmbeddedWebApp '?', `source`: missing");
    expect(anonymous.toErrorDetail()).toEqual({
      path: 'components.?.source',
      code: 'missing_source',
      message: 'missing',
    });

    const single = new ReactAppValidationError([diag]);
    expect(single).toBeInstanceOf(A2uiValidationError);
    expect(single.message).toBe(
      "The EmbeddedWebApp check found 1 problem:\n- EmbeddedWebApp 'app' on surface 's', `height`: `height` must be a positive number of CSS pixels, not 0.",
    );
    expect(single.details).toEqual([diag.toErrorDetail()]);
  });
});
