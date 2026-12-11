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

import {describe, expect, it} from 'vitest';

import {reactAppSourceFacts} from './index.js';
import {stripComments} from './source.js';

const HEADER = 'import { useEffect, useState } from "react";\n';

function makeSource(body: string, imports = 'useData, callFunction, Button'): string {
  return (
    HEADER +
    `import { ${imports} } from "a2ui";\n` +
    'export default function App() {\n' +
    body +
    '\n  return null;\n}\n'
  );
}

describe('reactAppSourceFacts', () => {
  it('reads literal paths, function names, actions, and imports', () => {
    const facts = reactAppSourceFacts(
      makeSource(
        "  const [rate, setRate] = useData<number>('/loan/rate', 5);\n" +
          '  const [years] = useData(`/loan/years`, 30);\n' +
          "  setData('/loan/saved', true);\n" +
          "  callFunction('formatCurrency', {value: rate});\n" +
          '  useFunction("estimateTravelTime", {stops: []});\n' +
          "  dispatchAction('book', {});\n" +
          '  setRate(rate + 1);',
        'useData, setData, callFunction, useFunction, dispatchAction',
      ) + 'import { querySales } from "a2ui:bindings";\n',
    );

    expect(facts.readPaths).toEqual(new Set(['/loan/rate', '/loan/years']));
    expect(facts.writtenPaths).toEqual(new Set(['/loan/saved', '/loan/rate']));
    expect(facts.paths).toEqual(new Set(['/loan/rate', '/loan/years', '/loan/saved']));
    expect(facts.functions).toEqual(new Set(['formatCurrency', 'estimateTravelTime']));
    expect(facts.boundFunctions).toEqual(new Set(['querySales']));
    expect(facts.calledFunctions).toEqual(
      new Set(['formatCurrency', 'estimateTravelTime', 'querySales']),
    );
    expect(facts.actions).toEqual(new Set(['book']));
    expect(facts.dynamicPaths).toBe(false);
    expect(facts.dynamicFunctions).toBe(false);
    expect(facts.dynamicActions).toBe(false);
    expect(facts.a2uiImports).toEqual(
      new Set(['useData', 'setData', 'callFunction', 'useFunction', 'dispatchAction']),
    );
  });

  it('tracks called named and aliased a2ui:bindings imports', () => {
    const source =
      'import { estimateTravelTime as travel, unusedFn } from "a2ui:bindings";\n' +
      'export default function App() {\n' +
      '  travel({ stops: [] });\n' +
      '  return null;\n' +
      '}\n';
    const facts = reactAppSourceFacts(source);

    expect(facts.boundFunctions).toEqual(new Set(['estimateTravelTime', 'unusedFn']));
    expect(facts.functions).toEqual(new Set(['estimateTravelTime']));
    expect(facts.calledFunctions).toEqual(new Set(['estimateTravelTime', 'unusedFn']));
  });

  it('tracks getData and subscribe as read paths', () => {
    const facts = reactAppSourceFacts(
      makeSource("  getData('/a');\n  subscribe('/b', () => {});", 'getData, subscribe'),
    );

    expect(facts.readPaths).toEqual(new Set(['/a', '/b']));
    expect(facts.writtenPaths).toEqual(new Set());
  });

  it('flags computed paths, function names, and action names', () => {
    const facts = reactAppSourceFacts(
      makeSource(
        '  const [x] = useData(`/items/${id}`, 0);\n' +
          '  callFunction(name, {});\n' +
          "  dispatchAction('go' + suffix, {});",
      ),
    );

    expect(facts.dynamicPaths).toBe(true);
    expect(facts.dynamicFunctions).toBe(true);
    expect(facts.dynamicActions).toBe(true);
    expect(facts.paths).toEqual(new Set());
    expect(facts.functions).toEqual(new Set());
    expect(facts.actions).toEqual(new Set());
  });

  it('ignores comments while preserving string literals', () => {
    const facts = reactAppSourceFacts(
      makeSource(
        "  // fetch('https://example.com'); useData('/hidden', 0);\n" +
          "  /* callFunction('nope', {}) */\n" +
          '  const url = "https://example.com // not a comment";',
      ),
    );

    expect(facts.forbiddenApis).toEqual([]);
    expect(facts.paths).toEqual(new Set());
    expect(facts.functions).toEqual(new Set());
    expect(stripComments('const a = "x // y"; // z\n/* b */ const c = 1;')).toContain('"x // y"');
    expect(stripComments('const a = "x // y"; // z\n/* b */ const c = 1;')).not.toContain('z');
  });

  it('finds namespace binding members including $ identifiers', () => {
    const facts = reactAppSourceFacts(
      makeSource('  $b.querySales({});') + 'import * as $b from "a2ui:bindings";\n',
    );

    expect(facts.boundFunctions).toEqual(new Set(['querySales']));
    expect(facts.functions).toEqual(new Set(['querySales']));
  });

  it('tracks default, aliased-default, and multiline a2ui:bindings imports without matching strings', () => {
    const defaultSource =
      'import fns from "a2ui:bindings";\n' +
      'export default function App() {\n' +
      '  fns.querySales({});\n' +
      '  const help = "fns.notCalled()";\n' +
      '  return null;\n' +
      '}\n';
    const defaultFacts = reactAppSourceFacts(defaultSource);
    expect(defaultFacts.boundFunctions).toEqual(new Set(['querySales']));
    expect(defaultFacts.functions).toEqual(new Set(['querySales']));
    expect(defaultFacts.calledFunctions).toEqual(new Set(['querySales']));

    const aliasedDefaultSource =
      'import {\n  default as api,\n  estimateTravelTime,\n} from "a2ui:bindings";\n' +
      'export default function App() {\n' +
      '  api.lookupRate({ termYears: 30 });\n' +
      '  return null;\n' +
      '}\n';
    const aliasedFacts = reactAppSourceFacts(aliasedDefaultSource);
    expect(aliasedFacts.boundFunctions).toEqual(new Set(['estimateTravelTime', 'lookupRate']));
    expect(aliasedFacts.functions).toEqual(new Set(['lookupRate']));
    expect(aliasedFacts.calledFunctions).toEqual(new Set(['estimateTravelTime', 'lookupRate']));
  });

  it('handles parenthesized, nested, and arrow type arguments in calls and hooks', () => {
    const body =
      "  const [vals, setVals] = useData<(string | number)[]>('/vals', []);\n" +
      "  const [nested] = useData<Array<{ a: (string | number)[] }>>('/nested', []);\n" +
      "  const [cb] = useData<(x: number) => void>('/cb', () => {});\n" +
      "  callFunction<({ id: string })[]>('queryItems', {});\n" +
      '  setVals([1]);\n' +
      '  const bad = useMemo<(string | number)[]>(() => useState<(string | number)[]>([]), []);';

    const facts = reactAppSourceFacts(makeSource(body));
    expect(facts.readPaths).toEqual(new Set(['/vals', '/nested', '/cb']));
    expect(facts.writtenPaths).toEqual(new Set(['/vals']));
    expect(facts.functions).toEqual(new Set(['queryItems']));
    expect(facts.dynamicPaths).toBe(false);
    expect(facts.dynamicFunctions).toBe(false);
    expect(facts.misplacedHooks).toEqual([['useState', 'a `useMemo` callback']]);
  });

  it('handles RegExp literals with slashes/brackets, JSX closing tags, and JSX contractions', () => {
    const body =
      '  const clean = useMemo(() => path.replace(/^\\//, ""), [path]);\n' +
      '  const parens = useMemo(() => text.replace(/\\(/g, "["), [text]);\n' +
      '  const [ok] = useState(0);\n' +
      "  const el = <div><span>Don't</span><Button onClick={() => setData('/saved', true)}>Can't</Button><span>/path</span><span>{useData('/live', 0)[0]}</span></div>;";

    const facts = reactAppSourceFacts(makeSource(body, 'useData, setData, Button'));
    expect(facts.misplacedHooks).toEqual([]);
    expect(facts.readPaths).toEqual(new Set(['/live']));
    expect(facts.writtenPaths).toEqual(new Set(['/saved']));
    expect(facts.dynamicPaths).toBe(false);
  });

  it.each([
    ["  fetch('https://api.example.com/price');", 'fetch'],
    ["  window.fetch('https://api.example.com/price');", 'fetch'],
    ["  self.fetch('https://api.example.com/price');", 'fetch'],
    ["  globalThis.fetch('https://api.example.com/price');", 'fetch'],
    ['  const r = new XMLHttpRequest();', 'XMLHttpRequest'],
    ["  const ws = new WebSocket('wss://x');", 'WebSocket'],
    ["  const es = new EventSource('/s');", 'EventSource'],
    ["  navigator.sendBeacon('/b', '');", 'navigator.sendBeacon'],
    ["  location.href = 'https://evil.example';", 'location navigation'],
    ["  window.location = 'https://evil.example';", 'location navigation'],
    ["  window.location.href = 'https://evil.example';", 'location navigation'],
    ["  document.location = 'https://evil.example';", 'location navigation'],
    ["  self.location = 'https://evil.example';", 'location navigation'],
    ["  globalThis.location = 'https://evil.example';", 'location navigation'],
    ["  location.assign('https://evil.example');", 'location navigation'],
    ["  location.replace('https://evil.example');", 'location navigation'],
    ['  location.reload();', 'location navigation'],
    ["  window.location.replace('https://evil.example');", 'location navigation'],
    ["  window.open('https://x');", 'window.open'],
    ["  self.open('https://x');", 'window.open'],
    ["  globalThis.open('https://x');", 'window.open'],
  ])('reports forbidden browser API: %s -> %s', (body, api) => {
    expect(reactAppSourceFacts(makeSource(body)).forbiddenApis).toEqual([api]);
  });

  it('allows lookalikes of forbidden APIs and ordinary location identifiers', () => {
    const body =
      '  const prefetch = () => 1; prefetch();\n' +
      '  const isLocation = location === undefined;\n' +
      "  const location = 'Paris';\n" +
      '  const item = { location: "NYC" };\n' +
      '  item.location = location;\n' +
      '  const renamed = item.location.replace("NYC", "LA");\n' +
      '  const pin = <Pin location={item.location} />;\n' +
      "  const label = 'fetch(';";

    expect(reactAppSourceFacts(makeSource(body)).forbiddenApis).toEqual([]);
  });

  it('ignores member calls and string literals resembling a2ui calls', () => {
    const body =
      "  const [count] = useData('/count', 0);\n" +
      "  const onDrop = (e: any) => e.dataTransfer.getData('text/plain');\n" +
      "  const onDragStart = (e: any) => e.dataTransfer.setData('text/plain', 'id');\n" +
      '  obs.subscribe(fn);\n' +
      "  client.callFunction('other', {});\n" +
      "  store.dispatchAction('other', {});\n" +
      "  const help = 'useEffect(() => { useData('; \n" +
      "  const snippet = \"callFunction('nope', {}) dispatchAction('nope', {})\";\n" +
      "  const interpolated = `Count is ${getData('/fromTemplate')}`;";

    const facts = reactAppSourceFacts(makeSource(body));

    expect(facts.paths).toEqual(new Set(['/count', '/fromTemplate']));
    expect(facts.dynamicPaths).toBe(false);
    expect(facts.calledFunctions).toEqual(new Set());
    expect(facts.dynamicFunctions).toBe(false);
    expect(facts.actions).toEqual(new Set());
    expect(facts.dynamicActions).toBe(false);
  });

  it('tracks theming signals and hard-coded color counts', () => {
    const themed = reactAppSourceFacts(
      makeSource(
        "  const c = 'var(--a2ui-color-primary)';\n" +
          '  const p = theme.colors.primary;\n' +
          "  const bad = ['#fff', '#123456', 'rgb(1,2,3)', 'hsla(0,0%,0%,0.5)'];",
        'Card, Button, theme',
      ),
    );

    expect(themed.primitives).toEqual(new Set(['Card', 'Button']));
    expect(themed.usesCssVars).toBe(true);
    expect(themed.usesTheme).toBe(true);
    expect(themed.themed).toBe(true);
    expect(themed.hardCodedColors).toBe(4);

    const unthemed = reactAppSourceFacts(makeSource("  const c = '#abc';", 'useData'));
    expect(unthemed.primitives).toEqual(new Set());
    expect(unthemed.usesCssVars).toBe(false);
    expect(unthemed.usesTheme).toBe(false);
    expect(unthemed.themed).toBe(false);
    expect(unthemed.hardCodedColors).toBe(1);
  });

  it('returns empty facts when given a non-string source', () => {
    const facts = reactAppSourceFacts(42);
    expect(facts.paths).toEqual(new Set());
    expect(facts.calledFunctions).toEqual(new Set());
    expect(facts.forbiddenApis).toEqual([]);
    expect(facts.misplacedHooks).toEqual([]);
    expect(facts.themed).toBe(false);
  });
});
