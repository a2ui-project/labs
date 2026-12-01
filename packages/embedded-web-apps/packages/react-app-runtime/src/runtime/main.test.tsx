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

import {afterEach, describe, expect, it, vi} from 'vitest';

import {
  APP_INITIALIZE_METHOD,
  BRIDGE_PROTOCOL_VERSION,
  applyTheme,
  theme,
} from '@a2ui-labs/app-bridge/client';

import packageJson from '../../package.json' with {type: 'json'};
import {useData} from './data_api.js';
import {
  APP_CONFIG_ELEMENT_ID,
  LEGACY_APP_CONFIG_ELEMENT_ID,
  PROTOCOL_VERSION,
  RUNTIME_VERSION,
  readConfig,
  start,
} from './main.js';
import {getSession, setSession} from './session.js';
import {FakeHost, flush} from './testing/fake_host.js';

function createAppDocument(
  config: Record<string, unknown> | string,
  elementId: string = APP_CONFIG_ELEMENT_ID,
): Document {
  const doc = document.implementation.createHTMLDocument('app');
  const script = doc.createElement('script');
  script.id = elementId;
  script.type = 'application/json';
  script.textContent = typeof config === 'string' ? config : JSON.stringify(config);
  doc.head.appendChild(script);
  const root = doc.createElement('div');
  root.id = 'root';
  doc.body.appendChild(root);
  return doc;
}

function fakeConsole(): Console {
  return {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
    log: () => {},
  } as unknown as Console;
}

describe('readConfig', () => {
  it('reads a2ui-embedded-app-config first and falls back to a2ui-react-app-config', () => {
    const primary = createAppDocument(
      {source: 'export default function App() { return null; }', title: 'Primary'},
      APP_CONFIG_ELEMENT_ID,
    );
    expect(readConfig(primary)).toEqual({
      source: 'export default function App() { return null; }',
      compiled: undefined,
      title: 'Primary',
    });

    const legacy = createAppDocument(
      {source: 'legacy', compiled: 'compiled', title: 'Legacy'},
      LEGACY_APP_CONFIG_ELEMENT_ID,
    );
    expect(readConfig(legacy)).toEqual({
      source: 'legacy',
      compiled: 'compiled',
      title: 'Legacy',
    });

    const both = createAppDocument({source: 'from-primary'}, APP_CONFIG_ELEMENT_ID);
    const fallbackScript = both.createElement('script');
    fallbackScript.id = LEGACY_APP_CONFIG_ELEMENT_ID;
    fallbackScript.type = 'application/json';
    fallbackScript.textContent = JSON.stringify({source: 'from-legacy'});
    both.head.appendChild(fallbackScript);
    expect(readConfig(both).source).toBe('from-primary');
  });

  it('handles empty textContent and non-object JSON arrays gracefully', () => {
    expect(readConfig(createAppDocument('   '))).toEqual({
      source: '',
      compiled: undefined,
      title: undefined,
    });
    expect(readConfig(createAppDocument('["not", "an", "object"]'))).toEqual({
      source: '',
      compiled: undefined,
      title: undefined,
    });
  });

  it('keeps RUNTIME_VERSION aligned with package.json', () => {
    expect(RUNTIME_VERSION).toBe(packageJson.version);
    expect(PROTOCOL_VERSION).toBe(BRIDGE_PROTOCOL_VERSION);
  });
});

describe('start', () => {
  afterEach(() => {
    try {
      getSession().client.dispose();
    } catch {
      // No active session.
    }
    setSession(null);
    applyTheme({});
    vi.restoreAllMocks();
  });

  it('sends app/initialize, seeds snapshot and theme, reacts to theme/changed, and reports ui/rendered', async () => {
    const host = new FakeHost();
    host.handleInitialize({
      theme: {
        colorScheme: 'dark',
        cssVars: {'--a2ui-color-primary': '#c8553d'},
      },
      dataSnapshot: {'/loan/rate': 6},
      deniedPaths: ['/secret'],
    });
    host.handlers.set('data/subscribe', () => ({result: {}}));
    const doc = createAppDocument({
      title: 'Loan',
      source:
        'const [rate] = useData<number>("/loan/rate", 5); const [s] = useData("/secret", ""); export default function App() { return null; }',
    });
    const win = new EventTarget() as unknown as Window;

    function DemoApp() {
      const [rate] = useData<number>('/loan/rate', 0);
      return <p>rate:{rate}</p>;
    }

    await start({
      peer: host,
      events: host.events,
      doc,
      win,
      console: fakeConsole(),
      loadModule: async () => ({default: DemoApp}),
    });

    const initRequests = host.requests(APP_INITIALIZE_METHOD);
    expect(initRequests).toHaveLength(1);
    expect(initRequests[0]?.params).toEqual({
      protocolVersion: PROTOCOL_VERSION,
      runtimeVersion: RUNTIME_VERSION,
      paths: ['/loan/rate', '/secret'],
    });
    expect(theme.colorScheme).toBe('dark');
    expect(theme.colors.primary).toBe('#c8553d');
    expect(doc.getElementById('root')?.textContent).toBe('rate:6');

    // Denied paths are not marked host-subscribed, so watching them triggers data/subscribe.
    const stop = getSession().store.watch('/secret', () => {});
    stop();
    expect(host.requests('data/subscribe').map(r => r.params)).toEqual([{path: '/secret'}]);

    // theme/changed updates the shared theme.
    host.notify('theme/changed', {
      colorScheme: 'light',
      cssVars: {'--a2ui-color-primary': '#0f9d58'},
    });
    expect(theme.colorScheme).toBe('light');
    expect(theme.colors.primary).toBe('#0f9d58');

    const rendered = host.received.filter(message => message.method === 'ui/rendered');
    expect(rendered).toHaveLength(1);
    expect(rendered[0]?.params?.['timings']).toMatchObject({
      runtimeReady: expect.any(Number),
      initialized: expect.any(Number),
      compiled: expect.any(Number),
      rendered: expect.any(Number),
      transpileMs: expect.any(Number),
    });

    // Uncaught errors pass through decodeReactError before being reported.
    const errEvent = Object.assign(new Event('error'), {
      error: new Error(
        'Minified React error #321; visit https://react.dev/errors/321 for the full message.',
      ),
    });
    win.dispatchEvent(errEvent);
    const runtimeErrors = host.received.filter(
      message => message.method === 'ui/error' && message.params?.['phase'] === 'runtime',
    );
    expect(runtimeErrors).toHaveLength(1);
    expect(runtimeErrors[0]?.params?.['message']).toContain('React error #321:');
  });

  it('skips in-browser transpilation when config.compiled is provided', async () => {
    const host = new FakeHost();
    host.handleInitialize();
    const doc = createAppDocument({
      title: 'Precompiled',
      source: 'not valid tsx {{{',
      compiled: 'export default function App() { return null; }',
    });
    const win = new EventTarget() as unknown as Window;
    const loadModule = vi.fn(async () => ({default: () => <p>fast</p>}));

    await start({
      peer: host,
      events: host.events,
      doc,
      win,
      console: fakeConsole(),
      loadModule,
    });

    expect(loadModule).toHaveBeenCalledWith('export default function App() { return null; }');
    expect(doc.getElementById('root')?.textContent).toBe('fast');
    const rendered = host.received.filter(message => message.method === 'ui/rendered');
    expect((rendered[0]?.params?.['timings'] as {transpileMs?: number})?.transpileMs).toBe(0);
  });

  it('shows an error card and reports a load error for malformed config JSON', async () => {
    const host = new FakeHost();
    host.handleInitialize();
    const doc = createAppDocument('{bad json');
    const win = new EventTarget() as unknown as Window;

    await start({
      peer: host,
      events: host.events,
      doc,
      win,
      console: fakeConsole(),
    });
    await flush();

    const loadErrors = host.received.filter(
      message => message.method === 'ui/error' && message.params?.['phase'] === 'load',
    );
    expect(loadErrors).toHaveLength(1);
    expect(loadErrors[0]?.params?.['message']).toContain('Invalid app configuration:');
    expect(doc.getElementById('root')?.querySelector('[role="alert"]')?.textContent).toContain(
      'The app could not be loaded.',
    );
  });

  it('shows an error card and reports a compile error for invalid TSX', async () => {
    const host = new FakeHost();
    host.handleInitialize();
    const doc = createAppDocument({
      title: 'Broken',
      source: 'export default function App() {\n  const x = ;\n  return null;\n}\n',
    });
    const win = new EventTarget() as unknown as Window;

    await start({
      peer: host,
      events: host.events,
      doc,
      win,
      console: fakeConsole(),
    });
    await flush();

    const compileErrors = host.received.filter(
      message => message.method === 'ui/error' && message.params?.['phase'] === 'compile',
    );
    expect(compileErrors).toHaveLength(1);
    expect(compileErrors[0]?.params?.['line']).toBe(2);
    expect(doc.getElementById('root')?.querySelector('[role="alert"]')?.textContent).toContain(
      'The app has a syntax error.',
    );
  });

  it('shows an error card when app/initialize rejects or returns an unsupported protocol version', async () => {
    const hostReject = new FakeHost();
    hostReject.handlers.set(APP_INITIALIZE_METHOD, () => ({
      error: {code: -32602, message: 'Protocol mismatch'},
    }));
    const doc1 = createAppDocument({
      title: 'Rejected',
      source: 'export default function App() { return null; }',
    });
    await start({
      peer: hostReject,
      events: hostReject.events,
      doc: doc1,
      win: new EventTarget() as unknown as Window,
      console: fakeConsole(),
    });
    await flush();
    expect(
      hostReject.received.find(m => m.method === 'ui/error' && m.params?.['phase'] === 'bridge')
        ?.params?.['message'],
    ).toBe('Protocol mismatch');
    expect(doc1.getElementById('root')?.querySelector('[role="alert"]')?.textContent).toContain(
      'The app could not connect to the page.',
    );

    const hostMismatch = new FakeHost();
    hostMismatch.handleInitialize({protocolVersion: '999'});
    const doc2 = createAppDocument({
      title: 'Mismatch',
      source: 'export default function App() { return null; }',
    });
    await start({
      peer: hostMismatch,
      events: hostMismatch.events,
      doc: doc2,
      win: new EventTarget() as unknown as Window,
      console: fakeConsole(),
    });
    await flush();
    expect(
      hostMismatch.received.find(m => m.method === 'ui/error' && m.params?.['phase'] === 'bridge')
        ?.params?.['message'],
    ).toContain('Unsupported protocol version 999');
  });

  it('reports load errors for unresolved bare imports, missing default exports, and top-level minified React errors', async () => {
    const cases: Array<{
      loadModule: () => Promise<Record<string, unknown>>;
      expectedHeading: string;
      expectedSnippet: string;
    }> = [
      {
        loadModule: async () => {
          throw new TypeError('Failed to resolve module specifier "lodash".');
        },
        expectedHeading: 'The app imports a module that is not available.',
        expectedSnippet: 'The app imports "lodash", which is not available.',
      },
      {
        loadModule: async () => ({default: 'not-a-component'}),
        expectedHeading: 'The app could not be loaded.',
        expectedSnippet: 'The app must default-export a component',
      },
      {
        loadModule: async () => {
          throw new Error(
            'Minified React error #321; visit https://react.dev/errors/321 for the full message.',
          );
        },
        expectedHeading: 'The app could not be loaded.',
        expectedSnippet: 'React error #321: Hooks can only be called inside the body',
      },
    ];

    for (const testCase of cases) {
      const host = new FakeHost();
      host.handleInitialize();
      const doc = createAppDocument({
        title: 'LoadFail',
        compiled: 'export default null;',
      });

      await start({
        peer: host,
        events: host.events,
        doc,
        win: new EventTarget() as unknown as Window,
        console: fakeConsole(),
        loadModule: testCase.loadModule,
      });
      await flush();

      const loadError = host.received.find(
        message => message.method === 'ui/error' && message.params?.['phase'] === 'load',
      );
      expect(loadError?.params?.['message']).toContain(testCase.expectedSnippet);
      const alertText = doc.getElementById('root')?.querySelector('[role="alert"]')?.textContent;
      expect(alertText).toContain(testCase.expectedHeading);
      expect(alertText).toContain(testCase.expectedSnippet);
    }
  });

  it('reports a decoded render error and omits ui/rendered when the app throws during render', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const host = new FakeHost();
    host.handleInitialize();
    const doc = createAppDocument({
      title: 'RenderCrash',
      compiled: 'export default function App() {}',
    });

    function CrashingApp(): null {
      throw new Error(
        'Minified React error #301; visit https://react.dev/errors/301 for the full message.',
      );
    }

    await start({
      peer: host,
      events: host.events,
      doc,
      win: new EventTarget() as unknown as Window,
      console: fakeConsole(),
      loadModule: async () => ({default: CrashingApp}),
    });
    await flush();

    const renderErrors = host.received.filter(
      message => message.method === 'ui/error' && message.params?.['phase'] === 'render',
    );
    expect(renderErrors).toHaveLength(1);
    expect(renderErrors[0]?.params?.['message']).toContain('React error #301: Too many re-renders');
    expect(host.received.filter(message => message.method === 'ui/rendered')).toEqual([]);
  });
});
