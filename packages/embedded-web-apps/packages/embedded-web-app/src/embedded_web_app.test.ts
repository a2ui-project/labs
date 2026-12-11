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
  APP_ERROR_CODE,
  APP_INITIALIZE_METHOD,
  AppBridgeErrorCode,
  BRIDGE_PROTOCOL_VERSION,
  type AppBridgeEvent,
  type AppError,
} from '@a2ui-labs/app-bridge/host';
import {A2uiSandboxMessageType, resolveSandboxUrl, type SandboxResource} from '@a2ui/sandbox';
import {
  Catalog,
  ComponentContext,
  MessageProcessor,
  NodeResolver,
  peekValue,
  renderA2uiNode,
  type ActionPayload,
  type FunctionImplementation,
  type SurfaceModel,
  type WebComponentImplementation,
} from '@a2ui/web_core/v1_0';
import {render} from 'lit';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {z} from 'zod';

import {APP_CONFIG_ELEMENT_ID} from './app_document.js';
import {
  EMBEDDED_WEB_APP_CATALOG_ID,
  createEmbeddedWebAppCatalog,
  embeddedWebAppCatalog,
} from './catalog.js';
import {
  A2uiEmbeddedWebApp,
  DEFAULT_EMBEDDED_WEB_APP_HEIGHT,
  DEFAULT_EMBEDDED_WEB_APP_TITLE,
  EMBEDDED_WEB_APP_BRIDGE_EVENT,
  EMBEDDED_WEB_APP_ERROR_EVENT,
  EMBEDDED_WEB_APP_INNER_SANDBOX,
  EMBEDDED_WEB_APP_RENDERED_EVENT,
  EmbeddedWebAppElement,
  type EmbeddedWebAppRenderedDetail,
} from './embedded_web_app.js';
import {
  configureEmbeddedWebApp,
  resetEmbeddedWebAppConfig,
  type EmbeddedWebAppRuntimeManifest,
} from './runtime_config.js';

const SURFACE_ID = 'embedded-app-surface';
const COMPONENT_ID = 'app';
const RUNTIME_BASE_URL = 'https://runtime.example/embedded/v1/';
const MANIFEST: EmbeddedWebAppRuntimeManifest = {
  version: '0.1.0',
  protocolVersion: '1',
  importMap: {
    imports: {
      'a2ui': './a2ui-AAAA1111.js',
      'a2ui-runtime': './a2ui-runtime-BBBB2222.js',
    },
  },
  entry: 'a2ui-runtime',
  stylesheet: './a2ui-lite-CCCC3333.css',
  preload: ['./a2ui-AAAA1111.js'],
};

const doubleFunction: FunctionImplementation = {
  name: 'doubleValue',
  returnType: 'number',
  schema: z.object({'n': z.number()}),
  execute: args => Number(args['n']) * 2,
};

const functionsCatalog = new Catalog<WebComponentImplementation>(
  'https://example.com/catalogs/functions.json',
  '1.0',
  [],
  [doubleFunction],
);

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 6; i++) {
    await Promise.resolve();
  }
}

describe('EmbeddedWebAppElement', () => {
  const originalMatchMedia = window.matchMedia;
  const originalUserActivation = Object.getOwnPropertyDescriptor(navigator, 'userActivation');
  let container: HTMLDivElement;
  let processor: MessageProcessor<WebComponentImplementation>;
  let surface: SurfaceModel;
  const resolvers: NodeResolver[] = [];

  function setComponentProps(
    props: Record<string, unknown>,
    componentName = 'EmbeddedWebApp',
    targetSurface: SurfaceModel = surface,
    componentId = COMPONENT_ID,
  ): void {
    processor.processMessages([
      {
        version: '1.0',
        updateComponents: {
          surfaceId: targetSurface.id,
          components: [{id: componentId, component: componentName, ...props}],
        },
      },
    ]);
  }

  async function mountApp(
    props: Record<string, unknown>,
    options: {
      catalog?: Catalog<WebComponentImplementation>;
      componentName?: string;
      tagName?: string;
      targetSurface?: SurfaceModel;
      useNodeLayer?: boolean;
    } = {},
  ): Promise<{
    element: EmbeddedWebAppElement;
    frame: HTMLIFrameElement;
    postMessage: ReturnType<typeof vi.spyOn>;
  }> {
    const activeCatalog = options.catalog ?? embeddedWebAppCatalog;
    const activeSurface = options.targetSurface ?? surface;
    const componentName = options.componentName ?? 'EmbeddedWebApp';
    const tagName = options.tagName ?? A2uiEmbeddedWebApp.tagName;
    const componentId = options.useNodeLayer ? 'root' : COMPONENT_ID;

    setComponentProps(props, componentName, activeSurface, componentId);
    if (options.useNodeLayer) {
      const resolver = new NodeResolver(activeSurface);
      resolvers.push(resolver);
      const node = peekValue(resolver.rootNode);
      expect(node).toBeDefined();
      render(renderA2uiNode(node!), container);
    } else {
      render(
        renderA2uiNode(new ComponentContext(activeSurface, componentId), activeCatalog),
        container,
      );
    }
    const node = container.querySelector(tagName);
    expect(node).toBeInstanceOf(EmbeddedWebAppElement);
    const element = node as EmbeddedWebAppElement;
    await flushMicrotasks();
    await element.updateComplete;
    await flushMicrotasks();
    await element.updateComplete;
    const frame = element.querySelector('iframe');
    expect(frame).not.toBeNull();
    const postMessage = vi.spyOn(frame!.contentWindow!, 'postMessage').mockImplementation(() => {});
    return {element, frame: frame!, postMessage};
  }

  function fromFrame(
    frame: HTMLIFrameElement,
    data: unknown,
    origin = window.location.origin,
  ): void {
    window.dispatchEvent(
      new MessageEvent('message', {
        data,
        origin,
        source: frame.contentWindow,
      }),
    );
  }

  function announceProxyReady(frame: HTMLIFrameElement): void {
    fromFrame(frame, {type: A2uiSandboxMessageType.SandboxProxyReady});
  }

  function postedMessages(
    postMessage: ReturnType<typeof vi.spyOn>,
  ): Array<Record<string, unknown>> {
    return postMessage.mock.calls.map(call => call[0] as Record<string, unknown>);
  }

  beforeEach(() => {
    document.body.innerHTML = '';
    container = document.createElement('div');
    container.style.width = '640px';
    document.body.appendChild(container);

    configureEmbeddedWebApp({
      runtimeBaseUrl: RUNTIME_BASE_URL,
      manifest: MANIFEST,
      themeVariables: ['--brand-surface'],
      fontFaces: [{family: 'TestSans', src: 'data:font/woff2;base64,AAAA', weight: '400'}],
    });

    processor = new MessageProcessor([embeddedWebAppCatalog, functionsCatalog]);
    processor.processMessages([
      {
        version: '1.0',
        createSurface: {
          surfaceId: SURFACE_ID,
          catalogId: EMBEDDED_WEB_APP_CATALOG_ID,
        },
      },
      {
        version: '1.0',
        updateDataModel: {
          surfaceId: SURFACE_ID,
          path: '/counter',
          value: 7,
        },
      },
      {
        version: '1.0',
        updateDataModel: {
          surfaceId: SURFACE_ID,
          path: '/secret',
          value: 'hidden',
        },
      },
    ]);
    surface = processor.model.getSurface(SURFACE_ID)!;
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    document.body.innerHTML = '';
    while (resolvers.length > 0) {
      resolvers.pop()!.dispose();
    }
    processor.model.dispose();
    resetEmbeddedWebAppConfig();
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: originalMatchMedia,
    });
    if (originalUserActivation) {
      Object.defineProperty(navigator, 'userActivation', originalUserActivation);
    } else {
      delete (navigator as {userActivation?: unknown}).userActivation;
    }
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('renders the sandbox proxy frame with default height and title and sends the app document on ready', async () => {
    const {element, frame, postMessage} = await mountApp({
      source: 'export default function App() {}',
      compiled: 'export default function App() { return 1; }',
      title: '   ',
    });

    expect(element.shadowRoot).toBeNull();
    expect(frame.src).toBe(resolveSandboxUrl('html').href);
    expect(frame.hasAttribute('sandbox')).toBe(false);
    expect(frame.title).toBe(DEFAULT_EMBEDDED_WEB_APP_TITLE);
    expect(element.style.height).toBe(`${DEFAULT_EMBEDDED_WEB_APP_HEIGHT}px`);

    announceProxyReady(frame);

    const resourceMessages = postedMessages(postMessage).filter(
      message => message['type'] === A2uiSandboxMessageType.SandboxResourceReady,
    );
    expect(resourceMessages.length).toBe(1);
    const payload = resourceMessages[0];
    expect(payload['sandbox']).toBe(EMBEDDED_WEB_APP_INNER_SANDBOX);
    expect(payload['csp']).toEqual({resourceDomains: ['https://runtime.example']});

    const doc = new DOMParser().parseFromString(String(payload['html']), 'text/html');
    const config = JSON.parse(doc.getElementById(APP_CONFIG_ELEMENT_ID)!.textContent!);
    expect(config).toEqual({
      source: 'export default function App() {}',
      compiled: 'export default function App() { return 1; }',
      title: '   ',
    });
  });

  it('applies custom title and height and attaches no bridge or matchMedia listener for whitespace-only source', async () => {
    const addEventListener = vi.fn();
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn(() => ({matches: false, addEventListener, removeEventListener: vi.fn()})),
    });

    const {element, frame, postMessage} = await mountApp({
      source: '   ',
      title: 'Portfolio Chart',
      height: 480,
    });

    expect(frame.title).toBe('Portfolio Chart');
    expect(element.style.height).toBe('480px');
    expect(addEventListener).not.toHaveBeenCalled();

    announceProxyReady(frame);
    expect(postMessage).not.toHaveBeenCalled();
  });

  it('wires AppBridge for initialize, data sync, multi-catalog functions, actions, live allowlist updates, and resize clamping', async () => {
    vi.useFakeTimers();
    Object.defineProperty(navigator, 'userActivation', {
      configurable: true,
      value: {isActive: true, hasBeenActive: true},
    });
    const dispatchedActions: ActionPayload[] = [];
    surface.onAction.subscribe(action => {
      dispatchedActions.push(action);
    });

    const {element, frame, postMessage} = await mountApp({
      source: 'export default function App() {}',
      height: 300,
      dataPaths: ['/counter'],
      functions: ['doubleValue'],
      actions: ['save'],
    });
    // Set CSS custom properties directly on the element because jsdom does not inherit custom
    // properties across parent/child computed styles.
    element.style.setProperty('--a2ui-color-primary', '#1a73e8');
    element.style.setProperty('--brand-surface', '#fafafa');
    announceProxyReady(frame);
    postMessage.mockClear();

    // Handshake: initialize returns theme tokens, allowed data snapshot, and denied paths.
    fromFrame(frame, {
      jsonrpc: '2.0',
      id: 1,
      method: APP_INITIALIZE_METHOD,
      params: {
        protocolVersion: BRIDGE_PROTOCOL_VERSION,
        runtimeVersion: '0.1.0',
        paths: ['/counter', '/secret'],
      },
    });
    await flushMicrotasks();

    const initReply = postedMessages(postMessage).find(message => message['id'] === 1);
    expect(initReply).toBeDefined();
    expect(initReply!['result']).toEqual({
      protocolVersion: BRIDGE_PROTOCOL_VERSION,
      theme: {
        colorScheme: 'light',
        cssVars: {
          '--a2ui-color-primary': '#1a73e8',
          '--brand-surface': '#fafafa',
        },
        fontFaces: [{family: 'TestSans', src: 'data:font/woff2;base64,AAAA', weight: '400'}],
      },
      containerSize: {width: 0, height: 0},
      dataSnapshot: {'/counter': 7},
      deniedPaths: ['/secret'],
    });

    // data/set mutates the surface DataModel.
    fromFrame(frame, {
      jsonrpc: '2.0',
      id: 2,
      method: 'data/set',
      params: {path: '/counter', value: 42, seq: 1},
    });
    await flushMicrotasks();
    expect(surface.dataModel.get('/counter')).toBe(42);

    // function/call invokes a function declared in the sibling catalog through AppFrameHost.
    fromFrame(frame, {
      jsonrpc: '2.0',
      id: 3,
      method: 'function/call',
      params: {name: 'doubleValue', args: {n: 21}},
    });
    await flushMicrotasks();
    const fnReply = postedMessages(postMessage).find(message => message['id'] === 3);
    expect(fnReply).toEqual({jsonrpc: '2.0', id: 3, result: {value: 42}});

    // action/dispatch enforces the allowlist and dispatches allowed actions to the surface.
    fromFrame(frame, {
      jsonrpc: '2.0',
      id: 4,
      method: 'action/dispatch',
      params: {name: 'deleteAll', context: {}},
    });
    fromFrame(frame, {
      jsonrpc: '2.0',
      id: 5,
      method: 'action/dispatch',
      params: {name: 'save', context: {count: 42}},
    });
    await flushMicrotasks();
    expect(postedMessages(postMessage).find(message => message['id'] === 4)).toMatchObject({
      jsonrpc: '2.0',
      id: 4,
      error: {code: AppBridgeErrorCode.ActionNotAllowed},
    });
    expect(postedMessages(postMessage).find(message => message['id'] === 5)).toEqual({
      jsonrpc: '2.0',
      id: 5,
      result: {},
    });
    expect(dispatchedActions.length).toBe(1);
    expect(dispatchedActions[0]).toMatchObject({
      name: 'save',
      sourceComponentId: COMPONENT_ID,
      context: {count: 42},
    });

    // Live allowlist and height updates apply to the running bridge without reloading the frame.
    postMessage.mockClear();
    setComponentProps({
      source: 'export default function App() {}',
      height: 320,
      dataPaths: ['/counter', '/secret'],
      functions: ['doubleValue'],
      actions: ['save'],
    });
    await element.updateComplete;
    expect(
      postedMessages(postMessage).filter(
        message => message['type'] === A2uiSandboxMessageType.SandboxResourceReady,
      ),
    ).toEqual([]);
    expect(element.style.height).toBe('320px');

    fromFrame(frame, {
      jsonrpc: '2.0',
      id: 6,
      method: 'data/get',
      params: {path: '/secret'},
    });
    await flushMicrotasks();
    expect(postedMessages(postMessage).find(message => message['id'] === 6)).toEqual({
      jsonrpc: '2.0',
      id: 6,
      result: {value: 'hidden'},
    });

    // ui/resize grows above height (320) and never shrinks below height (320).
    fromFrame(frame, {jsonrpc: '2.0', method: 'ui/resize', params: {height: 520}});
    vi.advanceTimersByTime(100);
    expect(element.style.height).toBe('520px');
    expect(frame.style.height).toBe('520px');

    fromFrame(frame, {jsonrpc: '2.0', method: 'ui/resize', params: {height: 120}});
    vi.advanceTimersByTime(100);
    expect(element.style.height).toBe('320px');
    expect(frame.style.height).toBe('320px');
  });

  it('dispatches bridge, rendered, and error events and reports rate-limited app errors to the surface', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bridgeEvents: AppBridgeEvent[] = [];
    const renderedEvents: EmbeddedWebAppRenderedDetail[] = [];
    const errorEvents: AppError[] = [];
    const surfaceErrors: Array<Record<string, unknown>> = [];

    container.addEventListener(EMBEDDED_WEB_APP_BRIDGE_EVENT, event => {
      bridgeEvents.push((event as CustomEvent<AppBridgeEvent>).detail);
    });
    container.addEventListener(EMBEDDED_WEB_APP_RENDERED_EVENT, event => {
      renderedEvents.push((event as CustomEvent<EmbeddedWebAppRenderedDetail>).detail);
    });
    container.addEventListener(EMBEDDED_WEB_APP_ERROR_EVENT, event => {
      errorEvents.push((event as CustomEvent<AppError>).detail);
    });
    surface.onError.subscribe(error => {
      surfaceErrors.push(error);
    });

    const {element, frame} = await mountApp({source: 'export default function App() {}'});
    announceProxyReady(frame);

    fromFrame(frame, {
      jsonrpc: '2.0',
      method: 'ui/rendered',
      params: {timings: {runtimeReady: 10, initialized: 20, compiled: 30, rendered: 40}},
    });
    expect(renderedEvents.length).toBe(1);
    expect(renderedEvents[0].timings).toEqual({
      runtimeReady: 10,
      initialized: 20,
      compiled: 30,
      rendered: 40,
    });
    expect(element.lastRendered).toEqual(renderedEvents[0]);
    expect(bridgeEvents.some(event => event.frameId === `${SURFACE_ID}/${COMPONENT_ID}`)).toBe(
      true,
    );

    // First render error is dispatched to DOM and forwarded to surface.onError.
    fromFrame(frame, {
      jsonrpc: '2.0',
      method: 'ui/error',
      params: {phase: 'render', message: 'Cannot read map', line: 12, column: 5},
    });
    // Second error on the same document still dispatches DOM event, but AgentErrorReporter deduplicates it.
    fromFrame(frame, {
      jsonrpc: '2.0',
      method: 'ui/error',
      params: {phase: 'runtime', message: 'Secondary failure'},
    });
    // Bridge-phase errors are never reported to the agent.
    fromFrame(frame, {
      jsonrpc: '2.0',
      method: 'ui/error',
      params: {phase: 'bridge', message: 'Path not allowed'},
    });

    expect(errorEvents.length).toBe(3);
    expect(errorEvents[0]).toEqual({
      phase: 'render',
      message: 'Cannot read map',
      line: 12,
      column: 5,
    });
    expect(surfaceErrors.length).toBe(1);
    expect(surfaceErrors[0]).toMatchObject({
      code: APP_ERROR_CODE,
      surfaceId: SURFACE_ID,
      componentId: COMPONENT_ID,
      phase: 'render',
      line: 12,
      column: 5,
    });

    // Updating source creates a new document, so the next error is reported to the agent again.
    setComponentProps({source: 'export default function AppV2() {}'});
    await element.updateComplete;
    expect(element.lastRendered).toBeNull();
    fromFrame(frame, {
      jsonrpc: '2.0',
      method: 'ui/error',
      params: {phase: 'compile', message: 'Unexpected token', line: 1},
    });
    expect(surfaceErrors.length).toBe(2);
    expect(surfaceErrors[1]['phase']).toBe('compile');
  });

  it('pushes theme/changed on refreshTheme() and color-scheme media query changes with a single bridge attachment', async () => {
    const schemeListeners: Array<() => void> = [];
    const addEventListener = vi.fn((_type: string, listener: () => void) => {
      schemeListeners.push(listener);
    });
    const removeEventListener = vi.fn((_type: string, listener: () => void) => {
      const idx = schemeListeners.indexOf(listener);
      if (idx >= 0) {
        schemeListeners.splice(idx, 1);
      }
    });
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn(() => ({
        matches: false,
        addEventListener,
        removeEventListener,
      })),
    });

    const {element, frame, postMessage} = await mountApp({
      source: 'export default function App() {}',
    });
    // Only one bridge/media-query listener is attached (after runtime resolves).
    expect(addEventListener).toHaveBeenCalledTimes(1);

    fromFrame(frame, {
      jsonrpc: '2.0',
      id: 1,
      method: APP_INITIALIZE_METHOD,
      params: {protocolVersion: BRIDGE_PROTOCOL_VERSION},
    });
    await flushMicrotasks();
    postMessage.mockClear();

    element.style.setProperty('--a2ui-color-primary', '#d93025');
    element.refreshTheme();

    const themeUpdates = postedMessages(postMessage).filter(
      message => message['method'] === 'theme/changed',
    );
    expect(themeUpdates.length).toBe(1);
    expect((themeUpdates[0]['params'] as Record<string, unknown>)['cssVars']).toMatchObject({
      '--a2ui-color-primary': '#d93025',
    });

    // Triggering the media query change listener pushes another theme/changed notification.
    expect(schemeListeners.length).toBe(1);
    schemeListeners[0]();
    expect(
      postedMessages(postMessage).filter(message => message['method'] === 'theme/changed').length,
    ).toBe(2);

    // Removing the element detaches the media query listener cleanly.
    render(null, container);
    expect(removeEventListener).toHaveBeenCalledTimes(1);
    expect(schemeListeners.length).toBe(0);
  });

  it('forwards own sandbox errors and ignores a2ui-sandbox-error bubbled from descendants', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const errorEvents: AppError[] = [];
    const surfaceErrors: Array<Record<string, unknown>> = [];
    container.addEventListener(EMBEDDED_WEB_APP_ERROR_EVENT, event => {
      errorEvents.push((event as CustomEvent<AppError>).detail);
    });
    surface.onError.subscribe(error => {
      surfaceErrors.push(error);
    });

    const {element, frame} = await mountApp({source: 'export default function App() {}'});
    announceProxyReady(frame);

    // Descendant sandbox error event must be ignored by this element.
    const child = document.createElement('div');
    element.appendChild(child);
    child.dispatchEvent(
      new CustomEvent('a2ui-sandbox-error', {
        detail: {code: 'inner_frame_navigated', message: 'from descendant'},
        bubbles: true,
        composed: true,
      }),
    );
    expect(errorEvents).toEqual([]);
    expect(surfaceErrors).toEqual([]);

    element.dispatchEvent(
      new CustomEvent('a2ui-sandbox-error', {
        detail: {
          code: 'inner_frame_navigated',
          message: 'The sandboxed content navigated away from the document the host sent.',
        },
        bubbles: true,
        composed: true,
      }),
    );

    expect(errorEvents).toEqual([
      {
        phase: 'runtime',
        message: 'The sandboxed content navigated away from the document the host sent.',
      },
    ]);
    expect(surfaceErrors.length).toBe(1);
    expect(surfaceErrors[0]).toMatchObject({
      code: APP_ERROR_CODE,
      phase: 'runtime',
    });
  });

  it('dispatches a load error without reporting to the agent or attaching a bridge when runtime loading fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const addEventListener = vi.fn();
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn(() => ({matches: false, addEventListener, removeEventListener: vi.fn()})),
    });
    resetEmbeddedWebAppConfig();
    configureEmbeddedWebApp({
      runtimeBaseUrl: 'https://broken.example/rt/v1/',
      inlineDataUrls: false,
    });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('not found', {status: 404}));

    const errorEvents: AppError[] = [];
    const surfaceErrors: Array<Record<string, unknown>> = [];
    container.addEventListener(EMBEDDED_WEB_APP_ERROR_EVENT, event => {
      errorEvents.push((event as CustomEvent<AppError>).detail);
    });
    surface.onError.subscribe(error => {
      surfaceErrors.push(error);
    });

    await mountApp({source: 'export default function App() {}'});

    expect(errorEvents).toEqual([
      {
        phase: 'load',
        message: 'Loading the embedded web app runtime manifest failed: HTTP 404',
      },
    ]);
    expect(surfaceErrors).toEqual([]);
    expect(addEventListener).not.toHaveBeenCalled();
  });

  it('ignores stale in-flight runtime loads across disconnect, reconfigure, and reconnect', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    resetEmbeddedWebAppConfig();
    configureEmbeddedWebApp({
      runtimeBaseUrl: 'https://slow-old-ok.example/rt/v1/',
      inlineDataUrls: false,
    });
    let resolveOldOk!: (response: Response) => void;
    let resolveOldFail!: (response: Response) => void;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const url = String(input);
      if (url.startsWith('https://slow-old-ok.example/')) {
        return new Promise<Response>(resolve => {
          resolveOldOk = resolve;
        });
      }
      if (url.startsWith('https://slow-old-fail.example/')) {
        return new Promise<Response>(resolve => {
          resolveOldFail = resolve;
        });
      }
      return new Response(JSON.stringify(MANIFEST));
    });

    const errorEvents: AppError[] = [];
    container.addEventListener(EMBEDDED_WEB_APP_ERROR_EVENT, event => {
      errorEvents.push((event as CustomEvent<AppError>).detail);
    });

    setComponentProps({source: 'export default function App() {}'});
    render(
      renderA2uiNode(new ComponentContext(surface, COMPONENT_ID), embeddedWebAppCatalog),
      container,
    );
    const element = container.querySelector(A2uiEmbeddedWebApp.tagName) as EmbeddedWebAppElement;
    await element.updateComplete;

    // Disconnect while first load is pending, start a second slow load that will fail, then
    // disconnect again, reconfigure to the fast runtime, and reconnect.
    element.remove();
    configureEmbeddedWebApp({
      runtimeBaseUrl: 'https://slow-old-fail.example/rt/v1/',
      inlineDataUrls: false,
    });
    container.appendChild(element);
    await element.updateComplete;

    element.remove();
    configureEmbeddedWebApp({
      runtimeBaseUrl: 'https://new-fast.example/rt/v1/',
      inlineDataUrls: false,
    });
    container.appendChild(element);
    await flushMicrotasks();
    await element.updateComplete;

    // Resolving a stale valid response must not overwrite the new runtime, and rejecting another
    // stale load must not dispatch a load error on the reconnected element.
    resolveOldOk(new Response(JSON.stringify(MANIFEST)));
    resolveOldFail(new Response('gone', {status: 500}));
    await flushMicrotasks();
    await element.updateComplete;

    const frame = element.querySelector('iframe')!;
    const postMessage = vi.spyOn(frame.contentWindow!, 'postMessage').mockImplementation(() => {});
    announceProxyReady(frame);

    const resourceMsg = postedMessages(postMessage).find(
      message => message['type'] === A2uiSandboxMessageType.SandboxResourceReady,
    );
    expect(resourceMsg).toBeDefined();
    expect(resourceMsg!['csp']).toEqual({resourceDomains: ['https://new-fast.example']});
    expect(errorEvents).toEqual([]);
    expect(fetchSpy).toHaveBeenCalledWith('https://new-fast.example/rt/v1/manifest.json');
  });

  it('skips runtime loading and session startup when a pending update flushes after disconnect', async () => {
    const messageListeners = new Set<EventListenerOrEventListenerObject>();
    const origAdd = window.addEventListener.bind(window);
    const origRemove = window.removeEventListener.bind(window);
    vi.spyOn(window, 'addEventListener').mockImplementation((type, listener, options) => {
      if (type === 'message' && listener) {
        messageListeners.add(listener);
      }
      origAdd(type, listener, options);
    });
    vi.spyOn(window, 'removeEventListener').mockImplementation((type, listener, options) => {
      if (type === 'message' && listener) {
        messageListeners.delete(listener);
      }
      origRemove(type, listener, options);
    });

    resetEmbeddedWebAppConfig();
    configureEmbeddedWebApp({
      runtimeBaseUrl: 'https://old.example/rt/v1/',
      inlineDataUrls: false,
    });
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response(JSON.stringify(MANIFEST)));

    const {element} = await mountApp({source: 'export default function App() {}'});
    expect(messageListeners.size).toBeGreaterThan(0);

    // Queue an update, detach before Lit flushes updated(), and clear the runtime cache via
    // reconfigure so a detached ensureRuntimeLoaded() call would visibly issue a fetch.
    fetchSpy.mockClear();
    setComponentProps({source: 'export default function AppV2() {}'});
    expect(element.isUpdatePending).toBe(true);
    element.remove();
    configureEmbeddedWebApp({
      runtimeBaseUrl: 'https://detached.example/rt/v1/',
      inlineDataUrls: false,
    });
    await flushMicrotasks();
    await element.updateComplete;

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(messageListeners.size).toBe(0);

    // Reconnecting after another reconfigure fetches the newly configured runtime instead of
    // reusing state populated while detached.
    configureEmbeddedWebApp({
      runtimeBaseUrl: 'https://reconnected.example/rt/v1/',
      inlineDataUrls: false,
    });
    container.appendChild(element);
    await flushMicrotasks();
    await element.updateComplete;

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledWith('https://reconnected.example/rt/v1/manifest.json');
  });

  it('caches resolveResource across non-document prop updates and clears the cache on disconnect', async () => {
    const {element, frame, postMessage} = await mountApp({
      source: 'export default function App() {}',
      height: 300,
      dataPaths: ['/counter'],
    });
    const readResource = () =>
      (element as unknown as {resolveResource(): SandboxResource | null}).resolveResource();

    const firstResource = readResource();
    expect(firstResource).not.toBeNull();
    announceProxyReady(frame);
    postMessage.mockClear();

    // Changing non-document props reuses the exact cached SandboxResource reference.
    setComponentProps({
      source: 'export default function App() {}',
      height: 450,
      dataPaths: ['/counter', '/secret'],
      functions: ['doubleValue'],
      actions: ['save'],
    });
    await element.updateComplete;
    expect(readResource()).toBe(firstResource);
    expect(
      postedMessages(postMessage).filter(
        message => message['type'] === A2uiSandboxMessageType.SandboxResourceReady,
      ),
    ).toEqual([]);

    // Changing a document prop (title, compiled, or source) invalidates the cache.
    setComponentProps({
      source: 'export default function App() {}',
      title: 'Updated Chart',
      height: 450,
    });
    await element.updateComplete;
    const updatedResource = readResource();
    expect(updatedResource).not.toBeNull();
    expect(updatedResource).not.toBe(firstResource);
    const doc = new DOMParser().parseFromString(updatedResource!.html!, 'text/html');
    expect(JSON.parse(doc.getElementById(APP_CONFIG_ELEMENT_ID)!.textContent!)).toEqual({
      source: 'export default function App() {}',
      title: 'Updated Chart',
    });

    // Disconnecting drops the cached resource; reconnecting builds a fresh resource object.
    element.remove();
    expect(readResource()).toBeNull();
    container.appendChild(element);
    await flushMicrotasks();
    await element.updateComplete;
    const reconnectedResource = readResource();
    expect(reconnectedResource).not.toBeNull();
    expect(reconnectedResource).not.toBe(updatedResource);
    expect(reconnectedResource).toEqual(updatedResource);
  });

  it('recovers after a synchronous fetch throw on initial connect', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    resetEmbeddedWebAppConfig();
    configureEmbeddedWebApp({
      runtimeBaseUrl: 'https://flaky-sync.example/rt/v1/',
      inlineDataUrls: false,
    });
    let attempt = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      attempt++;
      if (attempt === 1) {
        throw new Error('sync network failure');
      }
      return Promise.resolve(new Response(JSON.stringify(MANIFEST)));
    });

    const errorEvents: AppError[] = [];
    container.addEventListener(EMBEDDED_WEB_APP_ERROR_EVENT, event => {
      errorEvents.push((event as CustomEvent<AppError>).detail);
    });

    const {element, frame} = await mountApp({source: 'export default function App() {}'});
    expect(attempt).toBe(1);
    expect(errorEvents).toEqual([{phase: 'load', message: 'sync network failure'}]);

    // Disconnect and reconnect retries cleanly instead of remaining wedged.
    element.remove();
    container.appendChild(element);
    await new Promise(resolve => setTimeout(resolve, 0));
    await element.updateComplete;
    await flushMicrotasks();
    await element.updateComplete;
    expect(attempt).toBe(2);
    const postMessage = vi.spyOn(frame.contentWindow!, 'postMessage').mockImplementation(() => {});
    announceProxyReady(frame);
    expect(
      postedMessages(postMessage).filter(
        message => message['type'] === A2uiSandboxMessageType.SandboxResourceReady,
      ).length,
    ).toBe(1);
  });

  it('uses custom catalog runtimeBaseUrl, errorCode, and componentLabel under both legacy and v1.0 Node Layer rendering', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    resetEmbeddedWebAppConfig();
    configureEmbeddedWebApp({inlineDataUrls: false});
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response(JSON.stringify(MANIFEST));
    });

    const customCatalogId = 'https://example.com/custom_runtime/v1/catalog.json';
    const customCatalog = createEmbeddedWebAppCatalog({
      catalogId: customCatalogId,
      componentName: 'CustomRuntimeApp',
      runtimeBaseUrl: '/a2ui-sandbox/custom-runtime/v1/',
      errorCode: 'CUSTOM_APP_ERROR',
      componentLabel: 'CustomRuntimeApp',
    });
    // A second catalog sharing the default tag name with its own runtimeBaseUrl.
    const defaultTagCatalogId = 'https://example.com/custom_default_tag/v1/catalog.json';
    const defaultTagCatalog = createEmbeddedWebAppCatalog({
      catalogId: defaultTagCatalogId,
      runtimeBaseUrl: '/a2ui-sandbox/default-tag-runtime/v1/',
    });
    // A third custom catalog rendered via legacy ComponentContext (useNodeLayer: false).
    const legacyCatalogId = 'https://example.com/legacy_custom_runtime/v1/catalog.json';
    const legacyCatalog = createEmbeddedWebAppCatalog({
      catalogId: legacyCatalogId,
      componentName: 'LegacyCustomApp',
      runtimeBaseUrl: '/a2ui-sandbox/legacy-custom-runtime/v1/',
      errorCode: 'LEGACY_CUSTOM_ERROR',
      componentLabel: 'LegacyCustomApp',
    });

    processor.model.dispose();
    processor = new MessageProcessor([customCatalog, defaultTagCatalog, legacyCatalog]);
    processor.processMessages([
      {version: '1.0', createSurface: {surfaceId: 'custom-surface', catalogId: customCatalogId}},
      {
        version: '1.0',
        createSurface: {surfaceId: 'default-tag-surface', catalogId: defaultTagCatalogId},
      },
      {version: '1.0', createSurface: {surfaceId: 'legacy-surface', catalogId: legacyCatalogId}},
    ]);
    const customSurface = processor.model.getSurface('custom-surface')!;
    const surfaceErrors: Array<Record<string, unknown>> = [];
    customSurface.onError.subscribe(error => {
      surfaceErrors.push(error);
    });

    // Render custom catalog via v1.0 NodeResolver + renderA2uiNode(node).
    const {frame} = await mountApp(
      {source: 'export default function App() {}'},
      {
        catalog: customCatalog,
        componentName: 'CustomRuntimeApp',
        tagName: 'a2ui-custom-runtime-app',
        targetSurface: customSurface,
        useNodeLayer: true,
      },
    );

    expect(fetchSpy).toHaveBeenCalledWith(
      'http://localhost/a2ui-sandbox/custom-runtime/v1/manifest.json',
    );
    announceProxyReady(frame);
    fromFrame(frame, {
      jsonrpc: '2.0',
      method: 'ui/error',
      params: {phase: 'render', message: 'boom'},
    });

    expect(surfaceErrors.length).toBe(1);
    expect(surfaceErrors[0]).toMatchObject({
      code: 'CUSTOM_APP_ERROR',
      surfaceId: 'custom-surface',
      componentId: 'root',
      phase: 'render',
    });
    expect(String(surfaceErrors[0]['message'])).toContain('The CustomRuntimeApp root failed');

    // Render second catalog reusing default <a2ui-embedded-web-app> tag via NodeResolver without
    // tag collision and verifying it fetches its own bound runtimeBaseUrl.
    render(null, container);
    const defaultTagSurface = processor.model.getSurface('default-tag-surface')!;
    await mountApp(
      {source: 'export default function App() {}'},
      {
        catalog: defaultTagCatalog,
        componentName: 'EmbeddedWebApp',
        tagName: A2uiEmbeddedWebApp.tagName,
        targetSurface: defaultTagSurface,
        useNodeLayer: true,
      },
    );
    expect(fetchSpy).toHaveBeenCalledWith(
      'http://localhost/a2ui-sandbox/default-tag-runtime/v1/manifest.json',
    );

    // Render third custom catalog via legacy ComponentContext (useNodeLayer: false) to exercise
    // resolveCatalogApi()'s context.componentModel lookup path.
    render(null, container);
    const legacySurface = processor.model.getSurface('legacy-surface')!;
    const legacyErrors: Array<Record<string, unknown>> = [];
    legacySurface.onError.subscribe(error => {
      legacyErrors.push(error);
    });
    const {element: legacyElement, frame: legacyFrame} = await mountApp(
      {source: 'export default function App() {}'},
      {
        catalog: legacyCatalog,
        componentName: 'LegacyCustomApp',
        tagName: 'a2ui-legacy-custom-app',
        targetSurface: legacySurface,
        useNodeLayer: false,
      },
    );
    expect(legacyElement.node).toBeUndefined();
    expect(legacyElement.context).toBeDefined();
    expect((legacyElement as unknown as {api?: unknown}).api).toBeUndefined();
    expect(fetchSpy).toHaveBeenCalledWith(
      'http://localhost/a2ui-sandbox/legacy-custom-runtime/v1/manifest.json',
    );
    announceProxyReady(legacyFrame);
    fromFrame(legacyFrame, {
      jsonrpc: '2.0',
      method: 'ui/error',
      params: {phase: 'render', message: 'legacy boom'},
    });
    expect(legacyErrors.length).toBe(1);
    expect(legacyErrors[0]).toMatchObject({
      code: 'LEGACY_CUSTOM_ERROR',
      surfaceId: 'legacy-surface',
      componentId: COMPONENT_ID,
      phase: 'render',
    });
    expect(String(legacyErrors[0]['message'])).toContain(
      `The LegacyCustomApp ${COMPONENT_ID} failed`,
    );
  });
});
