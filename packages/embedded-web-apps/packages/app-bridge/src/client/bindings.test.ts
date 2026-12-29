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

import {bindingNames, bindingsModuleSource, isBindingName, linkBindings} from './bindings.js';

const BLOB = 'blob:bindings-1';

function link(code: string): {linked: string; made: string[]} {
  const made: string[] = [];
  const linked = linkBindings(code, source => {
    made.push(source);
    return BLOB;
  });
  return {linked, made};
}

describe('bindingNames', () => {
  it('finds named imports, aliases and namespace members', () => {
    const code = [
      'import { estimateTravelTime, formatCurrency as money } from "a2ui:bindings";',
      "import * as fns from 'a2ui:bindings';",
      'fns.querySales({region: "EMEA"}); fns.querySales({});',
    ].join('\n');

    expect(bindingNames(code)).toEqual(['estimateTravelTime', 'formatCurrency', 'querySales']);
  });

  it('finds the named part of a default plus named import, and members of the default', () => {
    const code = 'import fns, { formatCurrency } from "a2ui:bindings";\nfns.querySales({});';

    expect(bindingNames(code)).toEqual(['formatCurrency', 'querySales']);
  });

  it('finds members of namespaces whose names start with $', () => {
    const code = 'import * as $f from "a2ui:bindings";\n$f.go({}); $f?.stop({});';

    expect(bindingNames(code)).toEqual(['go', 'stop']);
  });

  it('treats {default as d} as the default import', () => {
    const code = 'import { default as d } from "a2ui:bindings";\nd.go({});';

    expect(bindingNames(code)).toEqual(['go']);
  });

  it('finds re-exported names', () => {
    expect(bindingNames('export { go, stop as halt } from "a2ui:bindings";')).toEqual([
      'go',
      'stop',
    ]);
  });

  it('leaves out reserved words and names that are not ASCII identifiers', () => {
    const code =
      'import { delete as del, package as pkg, eval as ev, café, go } from "a2ui:bindings";';

    expect(bindingNames(code)).toEqual(['go']);
  });

  it('ignores members of objects that do not come from the module', () => {
    const code = 'import { go } from "a2ui:bindings";\nconst fns = {}; fns.other();';

    expect(bindingNames(code)).toEqual(['go']);
  });
});

describe('isBindingName', () => {
  it('accepts ASCII identifiers and rejects reserved and strict-mode words', () => {
    expect(['go', '$f', '_x1'].map(isBindingName)).toEqual([true, true, true]);
    expect(
      ['default', 'delete', 'eval', 'arguments', 'package', 'interface', 'implements', 'await'].map(
        isBindingName,
      ),
    ).toEqual(Array(8).fill(false));
    expect(['café', '1go', 'go\n', 'a-b', ''].map(isBindingName)).toEqual(Array(5).fill(false));
  });
});

describe('bindingsModuleSource', () => {
  it('builds named and default exports of callFunction wrappers', () => {
    expect(bindingsModuleSource(['estimateTravelTime', 'go'])).toBe(
      [
        'import {callFunction as __a2uiCallFunction} from "a2ui";',
        'export const estimateTravelTime = (args, options) => __a2uiCallFunction("estimateTravelTime", args ?? {}, options);',
        'export const go = (args, options) => __a2uiCallFunction("go", args ?? {}, options);',
        'export default {estimateTravelTime, go};',
      ].join('\n'),
    );
  });

  it('deduplicates names and never exports a name that would make the module fail to load', () => {
    const source = bindingsModuleSource(['default', 'go\n', 'go', 'go']);

    expect(source).not.toContain('export const default');
    expect(source.match(/export const go =/g)).toHaveLength(1);
    expect(source).toContain('export default {go};');
  });

  it('builds a module that loads and calls callFunction, even for names like bind and callFunction', async () => {
    const stub = 'export const callFunction = (name, args, options) => ({name, args, options});';
    const source = bindingsModuleSource([
      'go',
      'bind',
      'callFunction',
      '__a2uiCallFunction',
    ]).replace('"a2ui"', JSON.stringify(`data:text/javascript,${encodeURIComponent(stub)}`));

    const module = (await import(
      /* @vite-ignore */ `data:text/javascript,${encodeURIComponent(source)}`
    )) as {
      go: (args?: unknown) => unknown;
      bind: (args?: unknown) => unknown;
      callFunction: (args?: unknown) => unknown;
      __a2uiCallFunction: (args?: unknown) => unknown;
      default: {go: unknown; bind: unknown; callFunction: unknown};
    };

    expect(module.go({to: 'x'})).toEqual({name: 'go', args: {to: 'x'}, options: undefined});
    expect(module.go()).toEqual({name: 'go', args: {}, options: undefined});
    expect(module.bind({k: 1})).toEqual({name: 'bind', args: {k: 1}, options: undefined});
    expect(module.callFunction({k: 2})).toEqual({
      name: 'callFunction',
      args: {k: 2},
      options: undefined,
    });
    expect(module.__a2uiCallFunction({k: 3})).toEqual({
      name: '__a2uiCallFunction',
      args: {k: 3},
      options: undefined,
    });
    expect(module.default.go).toBe(module.go);
    expect(module.default.bind).toBe(module.bind);
    expect(module.default.callFunction).toBe(module.callFunction);
  });
});

describe('linkBindings', () => {
  it('rewrites module imports to the generated bindings URL', () => {
    const code =
      'import { estimateTravelTime } from "a2ui:bindings";\nexport default function App() { estimateTravelTime({stops: []}); return null; }\n';

    const {linked, made} = link(code);

    expect(linked).toContain(`from "${BLOB}"`);
    expect(linked).not.toContain('a2ui:bindings');
    expect(made).toEqual([bindingsModuleSource(['estimateTravelTime'])]);
  });

  it('rewrites only import and export specifiers, not other strings', () => {
    const code = [
      'import { go } from "a2ui:bindings";',
      'export { stop } from "a2ui:bindings";',
      'const label = "a2ui:bindings";',
      "const other = 'a2ui:bindings';",
    ].join('\n');

    const {linked} = link(code);

    expect(linked).toBe(
      [
        `import { go } from "${BLOB}";`,
        `export { stop } from "${BLOB}";`,
        'const label = "a2ui:bindings";',
        "const other = 'a2ui:bindings';",
      ].join('\n'),
    );
  });

  it('leaves code that does not import the module untouched', () => {
    const {linked, made} = link('const label = "a2ui:bindings";\nexport default 1;');

    expect(linked).toBe('const label = "a2ui:bindings";\nexport default 1;');
    expect(made).toEqual([]);
  });

  it('does not rewrite import snippets inside inline strings or multiline template literals', () => {
    const code = [
      'const help = "Use import from \'a2ui:bindings\'";',
      'const example = "Try import { fake } from \'a2ui:bindings\'";',
      'const semi = "Tip; import { stop } from \'a2ui:bindings\'";',
      'const doc = `',
      "  import { templated } from 'a2ui:bindings';",
      '`;',
      'export default function App() { return help + example + semi + doc; }',
    ].join('\n');

    expect(bindingNames(code)).toEqual([]);
    const {linked, made} = link(code);
    expect(linked).toBe(code);
    expect(made).toEqual([]);
  });

  it('preserves matched specifier quotes and leading indentation while leaving strings intact', () => {
    const code = [
      'const a = 1;',
      "  import { go } from 'a2ui:bindings';",
      'const help = "Use import from \'a2ui:bindings\'";',
      'const semi = "Tip; import { stop } from \'a2ui:bindings\'";',
    ].join('\n');

    const linked = linkBindings(code, () => "blob:o'clock");

    expect(linked).toBe(
      [
        'const a = 1;',
        "  import { go } from 'blob:o\\'clock';",
        'const help = "Use import from \'a2ui:bindings\'";',
        'const semi = "Tip; import { stop } from \'a2ui:bindings\'";',
      ].join('\n'),
    );
  });

  it('strips comments inside import lists and handles semicolon-free preceding exports', () => {
    const code = [
      'export const config = {a: 1}',
      'import {',
      '  // line comment before binding',
      '  estimateTravelTime,',
      '  /* block comment */ formatCurrency as money,',
      "} from 'a2ui:bindings'",
      'export {go} from "a2ui:bindings"',
    ].join('\n');

    expect(bindingNames(code)).toEqual(['estimateTravelTime', 'formatCurrency', 'go']);
    const {linked} = link(code);
    expect(linked).toContain(`} from '${BLOB}'`);
    expect(linked).toContain(`export {go} from "${BLOB}"`);
    expect(linked).toContain('export const config = {a: 1}');
  });

  it('finds namespace members inside template interpolations and handles regexes and division', () => {
    const code = [
      'const re = /"import"/g;',
      'const ratio = a / b / c;',
      "import * as fns from 'a2ui:bindings';",
      "const out = `import { fake } from 'a2ui:bindings' ${fns.formatCurrency({value: ratio})}`;",
    ].join('\n');

    expect(bindingNames(code)).toEqual(['formatCurrency']);
    const {linked} = link(code);
    expect(linked).toContain(`import * as fns from '${BLOB}';`);
    expect(linked).toContain(
      "`import { fake } from 'a2ui:bindings' ${fns.formatCurrency({value: ratio})}`",
    );
  });

  it('distinguishes division after ++/--, keyword properties, and regexes after control headers', () => {
    const code = [
      'if (ok) /a`b/.test(s);',
      'if (ok) /{/.test(s);',
      "import * as fns from 'a2ui:bindings';",
      'const x = a++ / fns.first() / 2;',
      'const y = b-- / fns.second() / 2;',
      'const z = obj.in / fns.third() / 2;',
    ].join('\n');

    expect(bindingNames(code)).toEqual(['first', 'second', 'third']);
    const {linked} = link(code);
    expect(linked).toContain(`import * as fns from '${BLOB}';`);
  });

  it('does not treat re-export aliases as local objects and supports string-literal specifiers', () => {
    const code = [
      "export * as ns from 'a2ui:bindings';",
      "export { default as d, 'quotedFn' as aliasFn } from 'a2ui:bindings';",
      'ns.unrelated();',
      'd.alsoUnrelated();',
    ].join('\n');

    expect(bindingNames(code)).toEqual(['quotedFn']);
    const {linked} = link(code);
    expect(linked).toContain(`export * as ns from '${BLOB}';`);
    expect(linked).toContain(`export { default as d, 'quotedFn' as aliasFn } from '${BLOB}';`);
  });
});
