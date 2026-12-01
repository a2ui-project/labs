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
  AccessibilityAttributesSchema,
  Catalog,
  ComponentContext,
  DynamicNumberSchema,
  MessageProcessor,
  renderA2uiNode,
  type ComponentApi,
  type SurfaceModel,
  type WebComponentImplementation,
} from '@a2ui/web_core/v1_0';
import {render} from 'lit';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {z} from 'zod';

import {A2uiSandboxMessageType, SandboxErrorCode} from './sandbox.js';
import type {SandboxProtocol, SandboxResource} from './sandbox_bootstrap.js';
import {resetSandboxConfig, resolveSandboxUrl, type SandboxMode} from './sandbox_config.js';
import {
  frameHeightFromProp,
  frameTitleFromProps,
  SANDBOX_ERROR_EVENT,
  SandboxedFrameElement,
} from './sandboxed_frame_element.js';

const CATALOG_ID = 'https://example.com/catalogs/sandboxed-frame-test.json';
const SURFACE_ID = 'sandboxed-frame-surface';
const COMPONENT_ID = 'frame';

const TestFrameApi = {
  name: 'TestFrame',
  schema: z.object({
    'content': z.string().optional(),
    'height': DynamicNumberSchema.optional(),
    'accessibility': AccessibilityAttributesSchema.optional(),
    'csp': z
      .object({
        'connectDomains': z.array(z.string()).optional(),
      })
      .optional(),
  }),
} satisfies ComponentApi;

/** One call to `connectFrame` and whether its disconnect function has run. */
interface Connection {
  readonly frame: HTMLIFrameElement;
  readonly sandboxOrigin: string;
  disconnected: boolean;
}

class TestFrameElement extends SandboxedFrameElement<typeof TestFrameApi> {
  protected override readonly api = TestFrameApi;
  protected readonly sandboxMode: SandboxMode = 'html';
  protected readonly sandboxProtocol: SandboxProtocol = 'a2ui';

  readonly connections: Connection[] = [];

  protected resolveResource(): SandboxResource | null {
    const {content, csp} = this.controller.props;
    return typeof content === 'string' && content !== '' ? {html: content, csp} : null;
  }

  protected resolveHeight(): number | undefined {
    return frameHeightFromProp(this.controller.props.height);
  }

  protected resolveTitle(): string {
    return frameTitleFromProps(this.controller.props.accessibility, 'Test frame');
  }

  protected connectFrame(frame: HTMLIFrameElement, sandboxOrigin: string): () => void {
    const connection: Connection = {frame, sandboxOrigin, disconnected: false};
    this.connections.push(connection);
    return () => {
      connection.disconnected = true;
    };
  }

  /** Exposes the protected sizing hook to the tests. */
  requestSize(width?: number, height?: number): void {
    this.requestFrameSize(width, height);
  }
}

const TestFrame: WebComponentImplementation = {
  ...TestFrameApi,
  tagName: 'a2ui-test-sandboxed-frame',
  element: TestFrameElement,
};

describe('SandboxedFrameElement', () => {
  let container: HTMLDivElement;
  let catalog: Catalog<WebComponentImplementation>;
  let processor: MessageProcessor<WebComponentImplementation>;
  let surface: SurfaceModel;
  let addedListeners: EventListenerOrEventListenerObject[];
  let removedListeners: EventListenerOrEventListenerObject[];

  function componentProps(props: Record<string, unknown>) {
    processor.processMessages([
      {
        version: '1.0',
        updateComponents: {
          surfaceId: SURFACE_ID,
          components: [{id: COMPONENT_ID, component: 'TestFrame', ...props}],
        },
      },
    ]);
  }

  async function renderFrame(props: Record<string, unknown>): Promise<{
    element: TestFrameElement;
    frame: HTMLIFrameElement;
    postMessage: ReturnType<typeof vi.spyOn>;
  }> {
    componentProps(props);
    render(renderA2uiNode(new ComponentContext(surface, COMPONENT_ID), catalog), container);
    const element = container.querySelector(TestFrame.tagName);
    expect(element).toBeInstanceOf(TestFrameElement);
    const frameElement = element as TestFrameElement;
    await frameElement.updateComplete;
    const frame = frameElement.querySelector('iframe');
    expect(frame).not.toBeNull();
    const postMessage = vi.spyOn(frame!.contentWindow!, 'postMessage').mockImplementation(() => {});
    return {element: frameElement, frame: frame!, postMessage};
  }

  function announceProxyReady(frame: HTMLIFrameElement, origin = window.location.origin): void {
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {type: A2uiSandboxMessageType.SandboxProxyReady},
        origin,
        source: frame.contentWindow,
      }),
    );
  }

  function reportSandboxError(
    frame: HTMLIFrameElement,
    code: string,
    message: string,
    origin = window.location.origin,
  ): void {
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {type: A2uiSandboxMessageType.SandboxError, code, message},
        origin,
        source: frame.contentWindow,
      }),
    );
  }

  beforeEach(() => {
    addedListeners = [];
    removedListeners = [];
    const origAdd = window.addEventListener.bind(window);
    const origRemove = window.removeEventListener.bind(window);
    vi.spyOn(window, 'addEventListener').mockImplementation(
      (type: string, listener: EventListenerOrEventListenerObject | null, options) => {
        if (!listener) {
          return;
        }
        if (type === 'message') {
          addedListeners.push(listener);
        }
        origAdd(type, listener, options);
      },
    );
    vi.spyOn(window, 'removeEventListener').mockImplementation(
      (type: string, listener: EventListenerOrEventListenerObject | null, options) => {
        if (!listener) {
          return;
        }
        if (type === 'message') {
          removedListeners.push(listener);
        }
        origRemove(type, listener, options);
      },
    );

    container = document.createElement('div');
    container.style.width = '600px';
    document.body.appendChild(container);

    catalog = new Catalog<WebComponentImplementation>(CATALOG_ID, '1.0', [TestFrame]);
    processor = new MessageProcessor([catalog]);
    processor.processMessages([
      {version: '1.0', createSurface: {surfaceId: SURFACE_ID, catalogId: CATALOG_ID}},
    ]);
    surface = processor.model.getSurface(SURFACE_ID)!;
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    surface.dispose();
    resetSandboxConfig();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('renders the proxy frame in the light DOM, titled and without a sandbox attribute', async () => {
    const {element, frame} = await renderFrame({
      content: '<p>hello</p>',
      accessibility: {label: 'Counter app'},
    });

    expect(element.shadowRoot).toBeNull();
    expect(frame.parentElement).toBe(element);
    expect(frame.src).toBe(resolveSandboxUrl('html').href);
    expect(frame.title).toBe('Counter app');
    expect(frame.hasAttribute('sandbox')).toBe(false);
  });

  it('falls back to the default title without an accessibility label', async () => {
    const {frame} = await renderFrame({content: '<p>hello</p>', accessibility: {label: '  '}});

    expect(frame.title).toBe('Test frame');
  });

  it('connects the bridge once the frame renders and disconnects it on removal', async () => {
    const {element, frame} = await renderFrame({content: '<p>hello</p>'});

    expect(element.connections.length).toBe(1);
    expect(element.connections[0].frame).toBe(frame);
    expect(element.connections[0].sandboxOrigin).toBe(window.location.origin);
    expect(element.connections[0].disconnected).toBe(false);
    expect(addedListeners.length).toBe(2);

    render(null, container);

    expect(element.connections[0].disconnected).toBe(true);
    expect(removedListeners).toEqual(addedListeners);
  });

  it('hands the content to the proxy once it announces itself ready', async () => {
    const {frame, postMessage} = await renderFrame({content: '<p id="app">hello</p>'});

    expect(postMessage).not.toHaveBeenCalled();

    announceProxyReady(frame);

    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenCalledWith(
      {
        type: A2uiSandboxMessageType.SandboxResourceReady,
        html: '<p id="app">hello</p>',
        htmlContent: '<p id="app">hello</p>',
      },
      window.location.origin,
    );
  });

  it('reconnects the bridge and sends updated content when the content changes', async () => {
    const {element, frame, postMessage} = await renderFrame({content: '<p>first</p>'});
    announceProxyReady(frame);
    postMessage.mockClear();

    componentProps({content: '<p>second</p>'});
    await element.updateComplete;

    expect(element.connections.length).toBe(2);
    expect(element.connections[0].disconnected).toBe(true);
    expect(element.connections[1].disconnected).toBe(false);
    expect(element.connections[1].frame).toBe(frame);
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: A2uiSandboxMessageType.SandboxResourceReady,
        html: '<p>second</p>',
      }),
      window.location.origin,
    );
  });

  it('reconnects the bridge and reloads the content when the csp changes', async () => {
    const {element, frame, postMessage} = await renderFrame({content: '<p>first</p>'});
    announceProxyReady(frame);
    postMessage.mockClear();

    componentProps({content: '<p>first</p>', csp: {connectDomains: ['https://api.example.com']}});
    await element.updateComplete;

    expect(element.connections.length).toBe(2);
    expect(element.connections[0].disconnected).toBe(true);
    expect(element.connections[1].disconnected).toBe(false);
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: A2uiSandboxMessageType.SandboxResourceReady,
        html: '<p>first</p>',
        csp: {connectDomains: ['https://api.example.com']},
      }),
      window.location.origin,
    );
  });

  it('reloads the proxy and waits for proxy-ready again when content is cleared', async () => {
    const {element, frame, postMessage} = await renderFrame({content: '<p>loaded</p>'});
    announceProxyReady(frame);
    postMessage.mockClear();

    componentProps({content: ''});
    await element.updateComplete;

    expect(element.connections.length).toBe(2);
    expect(element.connections[1].disconnected).toBe(false);
    expect(postMessage).not.toHaveBeenCalled();

    // Reloading `frame.src` creates a fresh browsing context; spy on the reloaded window.
    const reloadedPost = vi.spyOn(frame.contentWindow!, 'postMessage').mockImplementation(() => {});

    // New content is held until the reloaded proxy announces itself ready again.
    componentProps({content: '<p>back</p>'});
    await element.updateComplete;
    expect(reloadedPost).not.toHaveBeenCalled();

    announceProxyReady(frame);
    expect(reloadedPost).toHaveBeenCalledTimes(1);
    expect(reloadedPost).toHaveBeenCalledWith(
      expect.objectContaining({html: '<p>back</p>'}),
      window.location.origin,
    );
  });

  it('keeps the bridge when a property other than the content changes', async () => {
    const {element} = await renderFrame({content: '<p>first</p>', height: 200});

    componentProps({content: '<p>first</p>', height: 300});
    await element.updateComplete;

    expect(element.connections.length).toBe(1);
    expect(element.style.height).toBe('300px');
  });

  it('reconnects the bridge when the context changes', async () => {
    const {element} = await renderFrame({content: '<p>first</p>'});

    element.context = new ComponentContext(surface, COMPONENT_ID);
    await element.updateComplete;

    expect(element.connections.length).toBe(2);
    expect(element.connections[0].disconnected).toBe(true);
  });

  it('ignores ready signals from other windows or other origins', async () => {
    const {frame, postMessage} = await renderFrame({content: '<p>hello</p>'});

    announceProxyReady(frame, 'https://evil.example');
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {type: A2uiSandboxMessageType.SandboxProxyReady},
        origin: window.location.origin,
        source: window,
      }),
    );

    expect(postMessage).not.toHaveBeenCalled();
  });

  it('applies the height property and lets the app resize the frame with a 1px threshold', async () => {
    vi.useFakeTimers();
    const {element, frame} = await renderFrame({content: '<p>hello</p>', height: 240});
    expect(element.style.height).toBe('240px');
    expect(frame.style.height).toBe('');

    element.requestSize(undefined, 320);
    vi.advanceTimersByTime(100);
    expect(frame.style.height).toBe('320px');
    expect(element.style.height).toBe('320px');

    // A 1px resize is accepted because SandboxedFrameElement uses threshold: 1.
    element.requestSize(undefined, 321);
    vi.advanceTimersByTime(100);
    expect(frame.style.height).toBe('321px');
    expect(element.style.height).toBe('321px');

    componentProps({content: '<p>hello</p>', height: 200});
    await element.updateComplete;
    expect(element.style.height).toBe('200px');
    expect(frame.style.height).toBe('');
  });

  it('leaves the height unset without a height property and ignores non-positive heights', async () => {
    const {element, frame} = await renderFrame({content: '<p>hello</p>'});
    expect(element.style.height).toBe('');
    expect(frame.style.height).toBe('');

    componentProps({content: '<p>hello</p>', height: -5});
    await element.updateComplete;
    expect(element.style.height).toBe('');
  });

  it('starts a new session when the element is attached again', async () => {
    const {element, frame} = await renderFrame({content: '<p>hello</p>'});
    announceProxyReady(frame);

    element.remove();
    expect(element.connections[0].disconnected).toBe(true);

    container.appendChild(element);
    await element.updateComplete;

    expect(element.connections.length).toBe(2);
    expect(element.connections[1].disconnected).toBe(false);
    const reattachedPost = vi
      .spyOn(frame.contentWindow!, 'postMessage')
      .mockImplementation(() => {});
    announceProxyReady(frame);
    expect(reattachedPost).toHaveBeenCalledWith(
      expect.objectContaining({html: '<p>hello</p>'}),
      window.location.origin,
    );
  });

  it('disconnects the bridge and shows an alert when the proxy reports an error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const errors: unknown[] = [];
    container.addEventListener(SANDBOX_ERROR_EVENT, event => {
      errors.push((event as CustomEvent).detail);
    });
    const {element, frame, postMessage} = await renderFrame({content: '<p>first</p>'});
    announceProxyReady(frame);
    postMessage.mockClear();

    reportSandboxError(
      frame,
      SandboxErrorCode.InnerFrameNavigated,
      'The sandboxed content navigated away from the document the host sent.',
    );

    expect(errors).toEqual([
      {
        code: SandboxErrorCode.InnerFrameNavigated,
        message: 'The sandboxed content navigated away from the document the host sent.',
      },
    ]);
    expect(element.connections.length).toBe(1);
    expect(element.connections[0].disconnected).toBe(true);
    await element.updateComplete;
    expect(element.querySelector('[role="alert"]')?.textContent).toContain('navigated away');
    expect(frame.hidden).toBe(true);

    // A new resource clears the error and connects a new bridge in a single update cycle.
    componentProps({content: '<p id="app">again</p>'});
    await element.updateComplete;
    expect(element.querySelector('[role="alert"]')).toBeNull();
    expect(frame.hidden).toBe(false);
    expect(element.connections.length).toBe(2);
    expect(element.connections[1].disconnected).toBe(false);
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({html: '<p id="app">again</p>'}),
      window.location.origin,
    );
  });
});
