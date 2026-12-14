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

import {
  EMBEDDED_WEB_APP_CATALOG_ID,
  EMBEDDED_WEB_APP_COMPONENT,
  ReactAppTransformer,
  reactAppBindings,
  reactAppCatalog,
  type ReactAppBindings,
  type ReactAppCompileFn,
} from '@a2ui-labs/react-app-agent';
import {Catalog} from '@a2ui/web_core/catalog';
import {basicCatalog} from '@a2ui/web_core/catalogs/basic/v1';
import type {AgentToRendererMessage} from '@a2ui/web_core/v1_0';
import {afterAll, afterEach, beforeAll, describe, expect, it, vi} from 'vitest';

import {
  ReactAppCompiler,
  compileAndRepair,
  repairPrompt,
  repairReactApp,
  repairSystemInstruction,
  type GenerateFn,
} from './index.js';
import {extractSource} from './repair.js';

const BASIC_ID = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';
const AGENT_CATALOG_ID = 'https://example.com/agent/v1/catalog.json';
const AGENT_CATALOG = Catalog.fromJson(
  {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    catalogId: AGENT_CATALOG_ID,
    protocolVersion: '1.0',
    components: {},
    functions: {
      estimateTravelTime: {
        type: 'object',
        description: 'Total travel minutes for the stops, in order.',
        returnType: 'number',
        properties: {
          '@call': {const: 'estimateTravelTime'},
          args: {
            type: 'object',
            properties: {
              stops: {type: 'array', items: {type: 'object'}},
            },
            required: ['stops'],
          },
        },
        required: ['@call', 'args'],
      },
    },
    $defs: {
      anyComponent: {not: {}},
      anyFunction: {oneOf: [{$ref: '#/functions/estimateTravelTime'}]},
    },
  },
  '1.0',
);
const CATALOGS = [basicCatalog, reactAppCatalog(), AGENT_CATALOG];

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

function appMessages(
  source: string,
  extra: Record<string, unknown> = {},
): AgentToRendererMessage[] {
  return [
    {
      version: '1.0',
      createSurface: {surfaceId: 's'},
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
            source,
            functions: ['estimateTravelTime'],
            ...extra,
          },
        ],
      },
    } as unknown as AgentToRendererMessage,
  ];
}

function appOf(messages: readonly AgentToRendererMessage[]): Record<string, unknown> {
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

describe('repairPrompt, repairSystemInstruction, and extractSource', () => {
  it('uses dynamic backtick fences, handles CRLF and multi-digit line padding, and respects custom typings', () => {
    const sourceWithBackticks = 'const md = "```tsx\\nhi\\n```";\r\nexport default App;\r\n';
    const userOnly = repairPrompt(sourceWithBackticks, ["1:1 TS2304 Cannot find name 'App'."], {
      title: 'app',
      includeRules: false,
    });

    expect(userOnly).toContain('Problems in `app`:');
    expect(userOnly).toContain("- 1:1 TS2304 Cannot find name 'App'.");
    expect(userOnly).toContain(
      '````tsx\n1 | const md = "```tsx\\nhi\\n```";\n2 | export default App;\n````',
    );
    expect(userOnly).not.toContain('\r');
    expect(userOnly).not.toContain('Rules:');

    // Multi-digit line numbers right-align line prefixes consistently.
    const tenLines = Array.from({length: 10}, (_, i) => `const v${i + 1} = ${i + 1};`).join('\n');
    const paddedPrompt = repairPrompt(tenLines, ['err'], {includeRules: false});
    expect(paddedPrompt).toContain(' 1 | const v1 = 1;\n');
    expect(paddedPrompt).toContain('10 | const v10 = 10;\n');

    const bindings = reactAppBindings(CATALOGS);
    const sysInst = repairSystemInstruction({bindings});
    expect(sysInst).toContain('Rules:');
    expect(sysInst).toContain('The `a2ui` module:');
    expect(sysInst).toContain('The `a2ui:bindings` module:');
    expect(sysInst).toContain('estimateTravelTime');
    expect(sysInst).not.toContain('Copyright 2024 Google LLC');
    expect(sysInst).not.toContain('`react/jsx-runtime`');

    // Even if `names` is empty, non-empty declarations are still included; whitespace-only is omitted.
    const rawBindings: ReactAppBindings = {names: [], declarations: bindings.declarations};
    expect(repairSystemInstruction({bindings: rawBindings})).toContain('estimateTravelTime');
    const emptyBindings: ReactAppBindings = {names: [], declarations: '   \n'};
    expect(repairSystemInstruction({bindings: emptyBindings})).not.toContain(
      'The `a2ui:bindings` module:',
    );

    // Custom typings with a non-license leading block comment and a later Copyright comment keep declarations intact.
    const customTypings =
      '/** Custom header */\n' +
      "declare module 'a2ui' {\n" +
      '  export function keepMe(): void;\n' +
      '  /* Copyright note inside module */\n' +
      '}\n';
    const customSysInst = repairSystemInstruction({typings: customTypings});
    expect(customSysInst).toContain('export function keepMe(): void;');

    // Default `includeRules: true` prepends the system instruction.
    const combined = repairPrompt(sourceWithBackticks, ['broken'], {bindings});
    expect(combined).toContain('Rules:');
    expect(combined).toContain('estimateTravelTime');
    expect(combined).toContain('Problems:');
  });

  it('extracts TSX source from fenced code blocks, CRLF blocks, and raw triple-quoted strings', () => {
    expect(extractSource('Here:\n````tsx\nconst x = ```a```;\nexport default App;\n````')).toBe(
      'const x = ```a```;\nexport default App;\n',
    );
    // A longer backtick run inside a triple-backtick reply must not close the block early.
    expect(
      extractSource(
        '```tsx\nconst fence = "````";\nexport default function App() { return <p>{fence}</p>; }\n```',
      ),
    ).toBe('const fence = "````";\nexport default function App() { return <p>{fence}</p>; }\n');
    expect(extractSource('```ts\r\nexport default function App() { return null; }\r\n```')).toBe(
      'export default function App() { return null; }\n',
    );
    expect(extractSource('source=r"""\nexport default function App() { return null; }\n"""')).toBe(
      'export default function App() { return null; }\n',
    );
    expect(extractSource('```tsx\n   \n```')).toBeNull();
    expect(extractSource('r"""   \n  """')).toBeNull();
    expect(extractSource('No code here.')).toBeNull();
  });
});

describe('repairReactApp and compileAndRepair', () => {
  let compiler: ReactAppCompiler;
  const adHocCompilers: ReactAppCompiler[] = [];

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
  });

  it('fixes in two attempts, passes systemInstruction, and records detailed attempt telemetry', async () => {
    const reply1 =
      'Still wrong:\n```tsx\nexport default function App() { return <p>{missing}</p>; }\n```';
    const reply2 = `\`\`\`tsx\n${TYPED_APP}\`\`\``;
    const replies = [reply1, reply2];
    let replyIndex = 0;
    const calls: Array<[string, string | undefined]> = [];

    const generate: GenerateFn = async (prompt: string, systemInstruction?: string) => {
      calls.push([prompt, systemInstruction]);
      return replies[replyIndex++];
    };

    const bindings: ReactAppBindings = {
      names: [],
      declarations: reactAppBindings(CATALOGS).declarations,
    };
    const result = await repairReactApp(
      'export default function App() { return <p>{oops}</p>; }\n',
      ["1:43 TS2304 Cannot find name 'oops'."],
      {
        generate,
        compiler,
        bindings,
      },
    );

    expect(result.ok).toBe(true);
    expect(result.compiled).toContain('from "a2ui:bindings"');
    expect(result.problems).toEqual([]);
    expect(result.attempts).toHaveLength(2);
    expect(result.attempts[0]).toEqual(
      expect.objectContaining({
        attempt: 1,
        ok: false,
        problems: ["1:43 TS2304 Cannot find name 'oops'."],
        replyChars: reply1.length,
      }),
    );
    expect(result.attempts[0].modelMs).toBeGreaterThanOrEqual(0);
    expect(result.attempts[0].compileMs).toBeGreaterThanOrEqual(0);
    expect(result.attempts[1]).toEqual(
      expect.objectContaining({
        attempt: 2,
        ok: true,
        replyChars: reply2.length,
      }),
    );
    expect(result.attempts[1].problems[0]).toContain('missing');
    expect(calls).toHaveLength(2);
    expect(calls[0][1]).toContain('estimateTravelTime');
    expect(calls[0][1]).toBe(calls[1][1]);
    expect(calls[0][0]).not.toContain('Rules:');
    expect(calls[1][0]).toContain('missing');
    expect(result.source).toBe(TYPED_APP);
    expect(result.firstProblems).toEqual(["1:43 TS2304 Cannot find name 'oops'."]);
  });

  it('stops early after attempt 1 when fixed and supports maxAttempts: 0', async () => {
    const good = 'export default function App() { return <p>ok</p>; }\n';
    let calls = 0;
    const generate: GenerateFn = async (_prompt, _sys) => {
      calls += 1;
      return `\`\`\`tsx\n${good}\`\`\``;
    };

    const oneShot = await repairReactApp(
      'export default function App() { return <p>{oops}</p>; }\n',
      ["1:43 TS2304 Cannot find name 'oops'."],
      {generate, compiler, maxAttempts: 3},
    );
    expect(oneShot.ok).toBe(true);
    expect(oneShot.attempts).toHaveLength(1);
    expect(calls).toBe(1);

    const zeroAttempts = await repairReactApp(
      'export default function App() { return <p>{oops}</p>; }\n',
      ["1:43 TS2304 Cannot find name 'oops'."],
      {generate, compiler, maxAttempts: 0, initialCompiled: '/* initial */'},
    );
    expect(zeroAttempts.ok).toBe(false);
    expect(zeroAttempts.attempts).toEqual([]);
    expect(zeroAttempts.compiled).toBe('/* initial */');
    expect(calls).toBe(1);
  });

  it('checks structural rules on every candidate, preserves single-use functions iterables, and sends full prompt to one-arg callbacks', async () => {
    // Attempt 1 compiles cleanly in TS, but lacks a default export, uses a path
    // outside `dataPaths`, and calls an undeclared function. Attempt 2 fixes all three.
    const goodSource =
      'import { Text, callFunction, useData } from "a2ui";\n' +
      'export default function App() {\n' +
      '  const [rate] = useData<number>("/loan/rate", 5);\n' +
      '  callFunction("estimateTravelTime", { stops: [] });\n' +
      '  return <Text>{rate}</Text>;\n' +
      '}\n';
    const replies = [
      '```tsx\nimport { Text, callFunction, useData } from "a2ui";\n' +
        'export function NotDefault() {\n' +
        '  const [secret] = useData<number>("/other/secret", 0);\n' +
        '  callFunction("undeclaredFn", {});\n' +
        '  return <Text>{secret}</Text>;\n' +
        '}\n```',
      `\`\`\`tsx\n${goodSource}\`\`\``,
    ];
    let replyIndex = 0;
    const prompts: string[] = [];

    const generate = async (prompt: string) => {
      prompts.push(prompt);
      return replies[replyIndex++];
    };

    const component = {
      id: 'app',
      component: EMBEDDED_WEB_APP_COMPONENT,
      source: 'broken',
      dataPaths: ['/loan'],
      functions: ['estimateTravelTime'],
    };
    // Single-use iterator: must remain valid on attempt 2!
    const singleUseFunctions = new Set(['estimateTravelTime']).values();
    const result = await repairReactApp(
      'export default function App() { return <p>{oops}</p>; }\n',
      ["1:43 TS2304 Cannot find name 'oops'."],
      {
        generate,
        compiler,
        component,
        functions: singleUseFunctions,
        maxAttempts: 2,
      },
    );

    expect(result.ok).toBe(true);
    expect(result.attempts.map(a => a.ok)).toEqual([false, true]);
    expect(prompts[0]).toContain('Rules:');
    expect(prompts[1]).toContain('default-export');
    expect(prompts[1]).toContain('/other/secret');
    expect(prompts[1]).toContain('undeclaredFn');
    expect(result.source).toBe(goodSource);
    expect(result.componentId).toBe('app');
  });

  it('uses component.compiled fallback when initialCompiled is omitted, respects explicit null, and inherits custom compiler typings', async () => {
    const original = 'export default function App() { return <p>{oops}</p>; }\n';
    const fallbackResult = await repairReactApp(original, ['err'], {
      generate: async () => 'No code block',
      compiler,
      component: {
        id: 'app',
        component: EMBEDDED_WEB_APP_COMPONENT,
        source: original,
        compiled: '/* fallback */',
      },
      maxAttempts: 1,
    });
    expect(fallbackResult.compiled).toBe('/* fallback */');

    const explicitNullResult = await repairReactApp(original, ['err'], {
      generate: async () => 'No code block',
      compiler,
      component: {
        id: 'app',
        component: EMBEDDED_WEB_APP_COMPONENT,
        source: original,
        compiled: '/* fallback */',
      },
      initialCompiled: null,
      maxAttempts: 1,
    });
    expect(explicitNullResult.compiled).toBeNull();

    const customDts = `declare module 'a2ui' {\n  export function customWidget(): string;\n}\n`;
    const customCompiler = new ReactAppCompiler({typings: customDts});
    adHocCompilers.push(customCompiler);
    let capturedSystem = '';
    const customRepair = await repairReactApp(
      'import { customWidget } from "a2ui";\nexport default function App() { return <p>{oops}</p>; }\n',
      ['err'],
      {
        generate: async (_prompt, sys) => {
          capturedSystem = sys;
          return '```tsx\nimport { customWidget } from "a2ui";\nexport default function App() { return <p>{customWidget()}</p>; }\n```';
        },
        compiler: customCompiler,
        maxAttempts: 1,
      },
    );
    expect(customRepair.ok).toBe(true);
    expect(capturedSystem).toContain('customWidget');
  });

  it('keeps original source and compiled when candidates are worse or fail to transpile', async () => {
    const originalSource = TYPED_APP.replace('{ stops: [', '{ stop: [');
    const bindings = reactAppBindings(CATALOGS);
    const initial = compiler.compile(originalSource, {bindings: bindings.declarations});
    expect(initial.compiled).not.toBeNull();
    expect(initial.diagnostics).toHaveLength(1);

    // Reply 1 has no code block; Reply 2 has two type errors (worse than 1).
    const replies = [
      'I cannot fix this.',
      '```tsx\n' +
        'export default function App() {\n' +
        '  return <p>{unknownOne} {unknownTwo}</p>;\n' +
        '}\n```',
    ];
    let replyIndex = 0;

    const generate = async (_prompt: string) => replies[replyIndex++];

    const transformer = new ReactAppTransformer({compile: compiler, bindings});
    const messages = appMessages(originalSource);

    const {messages: fixed, repairs} = await compileAndRepair(messages, {
      transformer,
      compiler,
      generate,
    });

    expect(repairs).toHaveLength(1);
    expect(repairs[0].ok).toBe(false);
    expect(repairs[0].source).toBe(originalSource);
    expect(repairs[0].compiled).toBe(initial.compiled);
    expect(repairs[0].surfaceId).toBe('s');
    expect(repairs[0].componentId).toBe('app');
    expect(repairs[0].compileMs).toBeGreaterThanOrEqual(0);
    const app = appOf(fixed);
    expect(app['source']).toBe(originalSource);
    expect(Object.hasOwn(app, 'compiled')).toBe(false);

    // Also verify a candidate with fewer errors that fails to transpile never overwrites valid JS.
    const twoTypeErrorsSource =
      'export default function App() { return <p>{missingOne} {missingTwo}</p>; }\n';
    const twoErrorsInitial = compiler.compile(twoTypeErrorsSource);
    expect(twoErrorsInitial.compiled).not.toBeNull();
    expect(twoErrorsInitial.diagnostics).toHaveLength(2);

    const syntaxRepair = await repairReactApp(
      twoTypeErrorsSource,
      twoErrorsInitial.diagnostics.map(d => d.message),
      {
        generate: async () => '```tsx\nexport default function App() { const x = ; }\n```',
        compiler,
        maxAttempts: 1,
        initialCompiled: twoErrorsInitial.compiled,
      },
    );
    expect(syntaxRepair.ok).toBe(false);
    expect(syntaxRepair.source).toBe(twoTypeErrorsSource);
    expect(syntaxRepair.compiled).toBe(twoErrorsInitial.compiled);
  });

  it('preserves prior diagnostics without duplicating the missing-block instruction across prose-only replies', async () => {
    const initialProblem = "1:43 TS2304 Cannot find name 'oops'.";
    const fixedSource = 'export default function App() { return <p>ok</p>; }\n';
    const replies = [
      'Just prose on attempt 1.',
      'Still no block on attempt 2.',
      `\`\`\`tsx\n${fixedSource}\`\`\``,
    ];
    let index = 0;
    const prompts: string[] = [];

    const result = await repairReactApp(
      'export default function App() { return <p>{oops}</p>; }\n',
      [initialProblem],
      {
        generate: async (prompt, _sys) => {
          prompts.push(prompt);
          return replies[index++];
        },
        compiler,
        maxAttempts: 3,
      },
    );

    const missingBlock = 'The reply had no code block. Reply with one ```tsx block.';
    expect(result.ok).toBe(true);
    expect(result.attempts).toHaveLength(3);
    expect(result.attempts[0].problems).toEqual([initialProblem]);
    expect(result.attempts[1].problems).toEqual([missingBlock, initialProblem]);
    expect(result.attempts[2].problems).toEqual([missingBlock, initialProblem]);
    expect(prompts[1]).toContain(missingBlock);
    expect(prompts[1]).toContain(initialProblem);
    expect(prompts[2].split(missingBlock)).toHaveLength(2);
  });

  it('matches processComponent by not duplicating unknown_function or persisting undeclared functions on write-back', async () => {
    const bindings = reactAppBindings(CATALOGS);
    const transformer = new ReactAppTransformer({compile: compiler, bindings});
    transformer.transformCatalogs(CATALOGS);

    const threeErrorsSource =
      'import { Text } from "a2ui";\n' +
      'export default function App() { return <Text>{missingOne} {missingTwo} {missingThree}</Text>; }\n';
    const onlyUndeclaredFnSource =
      'import { callFunction, useData } from "a2ui";\n' +
      'export default function App() {\n' +
      '  const [count] = useData<number>("/counter/value", 0);\n' +
      '  callFunction("undeclaredFn", {});\n' +
      '  return <p>{count}</p>;\n' +
      '}\n';

    const messagesWithoutFunctions = appMessages(threeErrorsSource);
    delete appOf(messagesWithoutFunctions)['functions'];
    const {messages: improved, repairs} = await compileAndRepair(messagesWithoutFunctions, {
      transformer,
      compiler,
      generate: async () => `\`\`\`tsx\n${onlyUndeclaredFnSource}\`\`\``,
      maxAttempts: 1,
    });

    expect(repairs).toHaveLength(1);
    expect(repairs[0].ok).toBe(false);
    // Matches processComponent: 1 unknown_function + 1 missing_allowlist (not 2 unknown_function).
    expect(repairs[0].problems).toHaveLength(2);
    expect(
      repairs[0].problems.filter(problem =>
        problem.includes("isn't a function the catalogs declare"),
      ),
    ).toHaveLength(1);
    expect(repairs[0].source).toBe(onlyUndeclaredFnSource);

    const updatedApp = appOf(improved);
    expect(updatedApp['source']).toBe(onlyUndeclaredFnSource);
    expect(updatedApp['dataPaths']).toEqual(['/counter/value']);
    expect(Object.hasOwn(updatedApp, 'functions')).toBe(false);
    expect(Object.hasOwn(updatedApp, 'compiled')).toBe(false);

    // When a candidate calls both a declared and an undeclared function, write-back persists only the declared one.
    const mixedFnSource =
      'import { callFunction } from "a2ui";\n' +
      'export default function App() {\n' +
      '  callFunction("estimateTravelTime", { stops: [] });\n' +
      '  callFunction("undeclaredFn", {});\n' +
      '  return null;\n' +
      '}\n';
    const {messages: mixedImproved, repairs: mixedRepairs} = await compileAndRepair(
      messagesWithoutFunctions,
      {
        transformer,
        compiler,
        generate: async () => `\`\`\`tsx\n${mixedFnSource}\`\`\``,
        maxAttempts: 1,
      },
    );
    expect(mixedRepairs).toHaveLength(1);
    expect(mixedRepairs[0].ok).toBe(false);
    expect(
      mixedRepairs[0].problems.filter(problem =>
        problem.includes("isn't a function the catalogs declare"),
      ),
    ).toHaveLength(1);
    expect(appOf(mixedImproved)['functions']).toEqual(['estimateTravelTime']);
  });

  it('swaps partially improved candidates and omits compiled unless repair succeeds', async () => {
    const twoErrorsSource =
      'import { Text } from "a2ui";\n' +
      'export default function App() { return <Text>{missingOne} {missingTwo}</Text>; }\n';
    const oneErrorSource =
      'import { Text } from "a2ui";\n' +
      'export default function App() { return <Text>{stillMissing}</Text>; }\n';

    const {messages: improvedMessages, repairs: improvedRepairs} = await compileAndRepair(
      appMessages(twoErrorsSource, {functions: undefined}),
      {
        compiler,
        generate: async () => `\`\`\`tsx\n${oneErrorSource}\`\`\``,
        maxAttempts: 1,
      },
    );
    expect(improvedRepairs).toHaveLength(1);
    expect(improvedRepairs[0].ok).toBe(false);
    expect(improvedRepairs[0].source).toBe(oneErrorSource);
    expect(improvedRepairs[0].compiled).not.toBeNull();
    expect(appOf(improvedMessages)['source']).toBe(oneErrorSource);
    expect(Object.hasOwn(appOf(improvedMessages), 'compiled')).toBe(false);

    // Structural failure partially improved (2 structural errors -> 1 structural error):
    // source updates, but `compiled` is NOT attached to the outbound message.
    const twoStructuralSource = 'import _ from "lodash";\nfunction NotDefault() { return null; }\n';
    const oneStructuralSource = 'function StillNotDefault() { return null; }\n';
    const {messages: structuralMessages, repairs: structuralRepairs} = await compileAndRepair(
      appMessages(twoStructuralSource, {functions: undefined}),
      {
        compiler,
        generate: async () => `\`\`\`tsx\n${oneStructuralSource}\`\`\``,
        maxAttempts: 1,
      },
    );
    expect(structuralRepairs).toHaveLength(1);
    expect(structuralRepairs[0].ok).toBe(false);
    expect(structuralRepairs[0].source).toBe(oneStructuralSource);
    expect(appOf(structuralMessages)['source']).toBe(oneStructuralSource);
    expect(Object.hasOwn(appOf(structuralMessages), 'compiled')).toBe(false);
  });

  it('enforces transformer.declaredFunctions, fills allowlists on write-back, and preserves input immutability on syntax errors', async () => {
    const bindings = reactAppBindings(CATALOGS);
    const transformer = new ReactAppTransformer({compile: compiler, bindings});
    transformer.transformCatalogs(CATALOGS);

    const syntaxBroken = 'export default function App() { const x = ; }\n';
    const messages = appMessages(syntaxBroken, {functions: undefined});
    const snapshot = structuredClone(messages);

    const replies = [
      '```tsx\nimport { callFunction } from "a2ui";\n' +
        'export default function App() {\n' +
        '  callFunction("notDeclaredAnywhere", {});\n' +
        '  return null;\n' +
        '}\n```',
      '```tsx\nimport { Button, dispatchAction, useData } from "a2ui";\n' +
        'export default function App() {\n' +
        '  const [count] = useData<number>("/counter/value", 0);\n' +
        '  return <Button onClick={() => dispatchAction("save", { count })}>{count}</Button>;\n' +
        '}\n```',
    ];
    let index = 0;
    const seenPrompts: string[] = [];
    const {messages: fixed, repairs} = await compileAndRepair(messages, {
      transformer,
      compiler,
      generate: async (prompt, _sys) => {
        seenPrompts.push(prompt);
        return replies[index++];
      },
    });

    expect(repairs).toHaveLength(1);
    expect(repairs[0].ok).toBe(true);
    expect(repairs[0].attempts.map(a => a.ok)).toEqual([false, true]);
    expect(seenPrompts[1]).toContain('notDeclaredAnywhere');

    const repairedApp = appOf(fixed);
    expect(repairedApp['dataPaths']).toEqual(['/counter/value']);
    expect(repairedApp['actions']).toEqual(['save']);
    expect(typeof repairedApp['compiled']).toBe('string');
    // Original messages (even when transformer.process returned uncloned reference) were never mutated.
    expect(messages).toEqual(snapshot);
  });

  it('respects transformer.typeErrors: warning in compileAndRepair and repairReactApp', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const syntaxBroken = 'export default function App() { const x = ; }\n';
    const typeErrorOnly =
      'import { useData } from "a2ui";\n' +
      'export default function App() {\n' +
      '  const [n] = useData<number>("/n", "zero");\n' +
      '  return <p>{n}</p>;\n' +
      '}\n';

    const lenient = new ReactAppTransformer({compile: compiler, typeErrors: 'warning'});
    const {messages: fixed, repairs} = await compileAndRepair(
      appMessages(syntaxBroken, {functions: undefined}),
      {
        transformer: lenient,
        compiler,
        generate: async (_prompt, _sys) => `\`\`\`tsx\n${typeErrorOnly}\`\`\``,
        maxAttempts: 1,
      },
    );

    expect(repairs).toHaveLength(1);
    expect(repairs[0].ok).toBe(true);
    expect(repairs[0].source).toBe(typeErrorOnly);
    expect(typeof appOf(fixed)['compiled']).toBe('string');

    // Transpile errors still fail under typeErrors: 'warning'.
    const stillBroken = await repairReactApp(syntaxBroken, ['syntax'], {
      generate: async (_p, _s) => `\`\`\`tsx\n${syntaxBroken}\`\`\``,
      compiler,
      maxAttempts: 1,
      typeErrors: 'warning',
    });
    expect(stillBroken.ok).toBe(false);
  });

  it('supports plain ReactAppCompileFn callbacks and forwards surfaceCatalogs', async () => {
    const compileFn: ReactAppCompileFn = (source, opts) => compiler.compile(source, opts);
    const badSource = 'export default function App() { return <p>{missing}</p>; }\n';
    const goodSource = 'export default function App() { return <p>ok</p>; }\n';

    // Unannotated component on a surface mapped to BASIC_ID is skipped when surfaceCatalogs is forwarded.
    const unannotatedMessages: AgentToRendererMessage[] = [
      {
        version: '1.0',
        updateComponents: {
          surfaceId: 's',
          components: [{id: 'app', component: EMBEDDED_WEB_APP_COMPONENT, source: badSource}],
        },
      } as unknown as AgentToRendererMessage,
    ];
    const skippedSpy = vi.fn(async (_p: string, _s: string) => '');
    const skipped = await compileAndRepair(unannotatedMessages, {
      compiler: compileFn,
      generate: skippedSpy,
      surfaceCatalogs: {s: BASIC_ID},
    });
    expect(skipped.repairs).toEqual([]);
    expect(skippedSpy).not.toHaveBeenCalled();

    // Same message on a ReactApp surface gets compiled and repaired via the plain function compiler.
    const repaired = await compileAndRepair(unannotatedMessages, {
      compiler: compileFn,
      generate: async (_p, _s) => `\`\`\`tsx\n${goodSource}\`\`\``,
      surfaceCatalogs: new Map([['s', EMBEDDED_WEB_APP_CATALOG_ID]]),
    });
    expect(repaired.repairs).toHaveLength(1);
    expect(repaired.repairs[0].ok).toBe(true);
    expect(appOf(repaired.messages)['source']).toBe(goodSource);
  });

  it('keys by exact (messageIndex, envelope, componentIndex) slot and runs repairs in parallel', async () => {
    const bindings = reactAppBindings(CATALOGS);
    const transformer = new ReactAppTransformer({compile: compiler, bindings});
    const badFirst =
      'import { Text } from "a2ui";\n' +
      'export default function App() { return <Text>{firstMissing}</Text>; }\n';
    const badSecond =
      'import { Text } from "a2ui";\n' +
      'export default function App() { return <Text>{secondMissing}</Text>; }\n';
    const goodFirst =
      'import { Text } from "a2ui";\nexport default function App() { return <Text>first</Text>; }\n';
    const goodSecond =
      'import { Text } from "a2ui";\nexport default function App() { return <Text>second</Text>; }\n';

    // Same surfaceId ("s") and same component id ("app") in both createSurface and updateComponents.
    const messages: AgentToRendererMessage[] = [
      {
        version: '1.0',
        createSurface: {
          surfaceId: 's',
          components: [
            {
              id: 'app',
              component: EMBEDDED_WEB_APP_COMPONENT,
              catalogId: EMBEDDED_WEB_APP_CATALOG_ID,
              source: badFirst,
            },
          ],
        },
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
              source: badSecond,
            },
          ],
        },
      } as unknown as AgentToRendererMessage,
    ];
    const original = structuredClone(messages);
    let active = 0;
    let maxActive = 0;
    let releaseBarrier!: () => void;
    const barrier = new Promise<void>(resolve => {
      releaseBarrier = resolve;
    });

    const generate: GenerateFn = async (prompt: string, systemInstruction: string) => {
      expect(systemInstruction).toContain('Rules:');
      active += 1;
      maxActive = Math.max(maxActive, active);
      if (active === 2) {
        releaseBarrier();
      }
      await barrier;
      active -= 1;
      if (prompt.includes('firstMissing')) {
        return `\`\`\`tsx\n${goodFirst}\`\`\``;
      }
      return `\`\`\`tsx\n${goodSecond}\`\`\``;
    };

    const {messages: fixed, repairs} = await compileAndRepair(messages, {
      transformer,
      compiler,
      generate,
    });

    expect(repairs).toHaveLength(2);
    expect(repairs.every(r => r.ok)).toBe(true);
    expect(maxActive).toBe(2);

    const firstComp = (
      (fixed[0] as unknown as Record<string, Record<string, unknown[]>>)['createSurface'][
        'components'
      ] as Array<Record<string, unknown>>
    )[0];
    const secondComp = (
      (fixed[1] as unknown as Record<string, Record<string, unknown[]>>)['updateComponents'][
        'components'
      ] as Array<Record<string, unknown>>
    )[0];

    expect(firstComp['source']).toBe(goodFirst);
    expect(secondComp['source']).toBe(goodSecond);
    expect(firstComp['compiled']).toContain('first');
    expect(firstComp['compiled']).not.toContain('second');
    expect(secondComp['compiled']).toContain('second');
    expect(secondComp['compiled']).not.toContain('first');
    expect(messages).toEqual(original);
  });

  it('validates transformer configuration, skips passing/unavailable apps, and rejects invalid options', async () => {
    const generateSpy = vi.fn(async (_p: string, _s: string) => '');
    const bindings = reactAppBindings(CATALOGS);
    const transformer = new ReactAppTransformer({compile: compiler, bindings});

    // All apps pass -> zero repair calls.
    const passing = await compileAndRepair(appMessages(TYPED_APP), {
      transformer,
      compiler,
      generate: generateSpy,
    });
    expect(passing.repairs).toEqual([]);
    expect(generateSpy).not.toHaveBeenCalled();
    expect(typeof appOf(passing.messages)['compiled']).toBe('string');

    // Transformer without `compile` fails fast before process() even on turns with no EmbeddedWebApp
    // or multi-turn updateComponents referencing a previously created surface.
    const unconfiguredTransformer = new ReactAppTransformer({bindings});
    await expect(
      compileAndRepair(appMessages(TYPED_APP), {
        transformer: unconfiguredTransformer,
        compiler,
        generate: generateSpy,
      }),
    ).rejects.toThrow(/configured with `compile`/);

    const noAppMessages: AgentToRendererMessage[] = [
      {version: '1.0', createSurface: {surfaceId: 's'}} as unknown as AgentToRendererMessage,
    ];
    await expect(
      compileAndRepair(noAppMessages, {
        transformer: unconfiguredTransformer,
        compiler,
        generate: generateSpy,
      }),
    ).rejects.toThrow(/configured with `compile`/);
    expect(unconfiguredTransformer.lastResult).toBeUndefined();

    // Multi-turn updateComponents after an earlier createSurface also throws.
    unconfiguredTransformer.process(noAppMessages);
    const followUpTurn: AgentToRendererMessage[] = [
      {
        version: '1.0',
        updateComponents: {
          surfaceId: 's',
          components: [{id: 'app', component: EMBEDDED_WEB_APP_COMPONENT, source: TYPED_APP}],
        },
      } as unknown as AgentToRendererMessage,
    ];
    await expect(
      compileAndRepair(followUpTurn, {
        transformer: unconfiguredTransformer,
        compiler,
        generate: generateSpy,
      }),
    ).rejects.toThrow(/configured with `compile`/);

    // Conflicting `bindings` passed alongside `transformer` throws.
    await expect(
      compileAndRepair(appMessages(TYPED_APP), {
        transformer,
        compiler,
        bindings: {
          names: [],
          declarations: "declare module 'a2ui:bindings' { export const x: number; }\n",
        },
        generate: generateSpy,
      }),
    ).rejects.toThrow(/different `bindings`/);

    // `compile_unavailable` is skipped without calling generate.
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const brokenCompile = () => {
      throw new Error('compiler offline');
    };
    const brokenTransformer = new ReactAppTransformer({compile: brokenCompile});
    const unavailable = await compileAndRepair(appMessages(TYPED_APP), {
      transformer: brokenTransformer,
      compiler: brokenCompile,
      generate: generateSpy,
    });
    expect(unavailable.repairs).toEqual([]);
    expect(generateSpy).not.toHaveBeenCalled();

    // Invalid maxAttempts / typeErrors reject with RangeError.
    await expect(
      repairReactApp('export default function App() { return null; }', ['err'], {
        generate: generateSpy,
        compiler,
        maxAttempts: -1,
      }),
    ).rejects.toThrow(RangeError);

    await expect(
      repairReactApp('export default function App() { return null; }', ['err'], {
        generate: generateSpy,
        compiler,
        typeErrors: 'ignore' as 'error',
      }),
    ).rejects.toThrow(RangeError);

    await expect(
      compileAndRepair(appMessages(TYPED_APP), {
        compiler,
        generate: generateSpy,
        maxAttempts: 1.5,
      }),
    ).rejects.toThrow(RangeError);
  });
});
