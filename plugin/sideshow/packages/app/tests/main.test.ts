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

import {describe, it, expect, vi, beforeEach, afterEach} from 'vitest';
import {initPaneApp} from '../src/main.js';
import {SideshowView} from '@sideshow/renderer';

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  url: string;
  onopen: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  private listeners: Map<string, Array<(event: any) => void>> = new Map();
  closed = false;

  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: (event: any) => void) {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  emit(type: string, data: any) {
    const list = this.listeners.get(type) ?? [];
    for (const l of list) l(data);
  }

  triggerOpen() {
    this.onopen?.(new Event('open'));
  }

  triggerError(err = new Event('error')) {
    this.onerror?.(err);
  }

  close() {
    this.closed = true;
  }
}

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  url: string;
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onclose: ((event: Event) => void) | null = null;
  closed = false;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  triggerOpen() {
    this.onopen?.(new Event('open'));
  }

  triggerClose() {
    this.onclose?.(new Event('close'));
  }

  close() {
    this.closed = true;
  }
}

/** Connections opened for `conversationId`; earlier tests' panes keep listening to window events. */
function connectionsFor<T extends {url: string}>(instances: T[], conversationId: string): T[] {
  return instances.filter(
    conn =>
      new URL(conn.url, 'http://localhost/').searchParams.get('conversationId') === conversationId,
  );
}

function setViewport(width: number, height: number): void {
  Object.defineProperty(window, 'innerWidth', {
    value: width,
    configurable: true,
  });
  Object.defineProperty(window, 'innerHeight', {
    value: height,
    configurable: true,
  });
}

function lastVisibilityBody(mockFetch: ReturnType<typeof vi.fn>): unknown {
  const calls = mockFetch.mock.calls.filter(call => call[0] === './api/visibility');
  return JSON.parse(String(calls[calls.length - 1][1].body));
}

describe('initPaneApp', () => {
  let container: HTMLElement;
  let originalFetch: typeof fetch;

  beforeEach(() => {
    (window as any).__A2UI_DISABLE_AUTO_INIT__ = true;
    originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ok: true}),
    }) as any;
    FakeEventSource.instances = [];
    FakeWebSocket.instances = [];
    container = document.createElement('div');
    container.id = 'app';
    document.body.appendChild(container);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (container.parentElement) {
      document.body.removeChild(container);
    }
  });

  it('returns undefined if container is not found', async () => {
    const result = await initPaneApp({container: null});
    expect(result).toBeUndefined();
  });

  it('initializes pane with conversationId from query search and connects stream', async () => {
    const instance = await initPaneApp({
      container,
      search: '?conversationId=test-conv-1&token=tok123',
      eventSourceFactory: url => new FakeEventSource(url) as any,
    });

    expect(instance).toBeDefined();
    expect(instance?.actionSender).toBeDefined();
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(FakeEventSource.instances[0].url).toContain('conversationId=test-conv-1');

    const convBadge = container.querySelector('#conv-badge');
    expect(convBadge?.textContent).toContain('(test-conv-1)');

    const statusBadge = container.querySelector('#status-badge');
    expect(statusBadge?.textContent?.trim()).toBe('Connecting...');

    // Trigger open
    FakeEventSource.instances[0].triggerOpen();
    expect(statusBadge?.textContent?.trim()).toBe('Live');
  });

  it('falls back to fetch /api/config when conversationId is absent from query', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({conversationId: 'config-conv-456'}),
    });

    const instance = await initPaneApp({
      container,
      search: '',
      fetchFn: mockFetch as any,
      eventSourceFactory: url => new FakeEventSource(url) as any,
    });

    expect(mockFetch).toHaveBeenCalledWith(
      './api/config',
      expect.objectContaining({signal: expect.any(AbortSignal)}),
    );
    expect(instance).toBeDefined();
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(FakeEventSource.instances[0].url).toContain('conversationId=config-conv-456');
  });

  it('handles missing conversationId when config fetch fails', async () => {
    const mockFetch = vi.fn().mockRejectedValue(new Error('Network error'));

    const instance = await initPaneApp({
      container,
      search: '',
      fetchFn: mockFetch as any,
    });

    expect(instance).toBeDefined();
    expect(instance?.client).toBeUndefined();
    const statusBadge = container.querySelector('#status-badge');
    expect(statusBadge?.textContent?.trim()).toBe('No Conversation');
  });

  it('handles non-ok config response gracefully', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
    });

    const instance = await initPaneApp({
      container,
      search: '',
      fetchFn: mockFetch as any,
    });

    expect(instance?.client).toBeUndefined();
    const statusBadge = container.querySelector('#status-badge');
    expect(statusBadge?.textContent?.trim()).toBe('No Conversation');
  });

  it('treats conversationId=_new as not attached yet without falling back to /api/config', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({conversationId: 'config-conv-456'}),
    });

    const instance = await initPaneApp({
      container,
      search: '?conversationId=_new&token=tok123',
      fetchFn: mockFetch as any,
      eventSourceFactory: url => new FakeEventSource(url) as any,
    });

    expect(mockFetch).not.toHaveBeenCalled();
    expect(instance?.client).toBeUndefined();
    expect(FakeEventSource.instances).toHaveLength(0);
    const statusBadge = container.querySelector('#status-badge');
    expect(statusBadge?.textContent?.trim()).toBe('No Conversation');
  });

  it('forwards the resolved conversationId to sendMessageFn when dispatching actions', async () => {
    const sendMessageSpy = vi.fn().mockResolvedValue({ok: true});
    const instance = await initPaneApp({
      container,
      search: '?conversationId=conv_forward_id',
      sendMessageFn: sendMessageSpy,
      eventSourceFactory: url => new FakeEventSource(url) as any,
    });

    await instance!.actionSender.sendAction({
      name: 'approve',
      surfaceId: 's1',
      sourceComponentId: 'btn1',
      timestamp: '2026-10-13T00:00:00Z',
    });

    expect(sendMessageSpy).toHaveBeenCalledTimes(1);
    expect(sendMessageSpy.mock.calls[0][1]).toBe('conv_forward_id');
  });

  it('updates status badge across all connection states', async () => {
    const instance = await initPaneApp({
      container,
      search: '?conversationId=conv_states',
      eventSourceFactory: url => new FakeEventSource(url) as any,
    });

    const statusBadge = container.querySelector('#status-badge') as HTMLElement;

    instance!.updateStatus('connected');
    expect(statusBadge.textContent?.trim()).toBe('Live');

    instance!.updateStatus('connecting');
    expect(statusBadge.textContent?.trim()).toBe('Connecting...');

    instance!.updateStatus('reconnecting');
    expect(statusBadge.textContent?.trim()).toBe('Reconnecting...');

    instance!.updateStatus('disconnected');
    expect(statusBadge.textContent?.trim()).toBe('Offline');
  });

  it('displays error banner when lines fail and dismiss button clears errors', async () => {
    const instance = await initPaneApp({
      container,
      search: '?conversationId=conv_errs',
      eventSourceFactory: url => new FakeEventSource(url) as any,
    });

    const errorBanner = container.querySelector('#error-banner') as HTMLElement;
    const errorMessage = container.querySelector('#error-message') as HTMLElement;
    const dismissBtn = container.querySelector('#dismiss-error') as HTMLButtonElement;

    expect(errorBanner.style.display).toBe('none');

    // Apply an invalid line to produce an error
    instance!.applier.apply([
      {
        seq: 1,
        ts: new Date().toISOString(),
        callId: 'c1',
        message: {
          version: 'v0.9',
          updateDataModel: {
            surfaceId: 'nonexistent',
            path: '/',
            value: 1,
          },
        },
      },
    ]);

    instance!.updateErrors();
    expect(errorBanner.style.display).toBe('flex');
    expect(errorMessage.textContent).toContain('Warning: 1 A2UI update(s) failed');

    // Click dismiss button
    dismissBtn.click();
    expect(errorBanner.style.display).toBe('none');
    expect(instance!.applier.getErrors()).toHaveLength(0);
  });

  it('re-binds new processor to sideshow-view on reset', async () => {
    const instance = await initPaneApp({
      container,
      search: '?conversationId=conv_reset',
      eventSourceFactory: url => new FakeEventSource(url) as any,
    });

    const paneView = container.querySelector('#sideshow-view') as SideshowView;
    const initialProcessor = paneView.processor;

    instance!.applier.reset();
    expect(paneView.processor).not.toBe(initialProcessor);
  });

  it('triggers onAction callback when provided', async () => {
    const onActionSpy = vi.fn();
    const instance = await initPaneApp({
      container,
      search: '?conversationId=conv_action',
      eventSourceFactory: url => new FakeEventSource(url) as any,
      onAction: onActionSpy,
    });

    instance?.applier.apply([
      {
        seq: 1,
        ts: new Date().toISOString(),
        callId: 'c1',
        message: {
          version: 'v0.9',
          createSurface: {surfaceId: 'surfAct', catalogId: 'basic'},
        },
      },
    ]);

    const surface = instance?.applier.getProcessor().getSurface('surfAct');
    surface?.dispatchAction({name: 'click'});
    expect(onActionSpy).toHaveBeenCalledTimes(1);
  });

  it('triggers onError callback when stream fails', async () => {
    await initPaneApp({
      container,
      search: '?conversationId=conv_stream_err',
      eventSourceFactory: url => new FakeEventSource(url) as any,
    });
    const es = FakeEventSource.instances[0];
    es.triggerError();
    const statusBadge = container.querySelector('#status-badge');
    expect(statusBadge?.textContent?.trim()).toBe('Reconnecting...');
  });

  it('uses default onAction logger when none is passed', async () => {
    const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const instance = await initPaneApp({
      container,
      search: '?conversationId=conv_default_action',
      eventSourceFactory: url => new FakeEventSource(url) as any,
    });
    instance?.applier.apply([
      {
        seq: 1,
        ts: new Date().toISOString(),
        callId: 'c1',
        message: {
          version: 'v0.9',
          createSurface: {surfaceId: 'surfDef', catalogId: 'basic'},
        },
      },
    ]);
    const surface = instance?.applier.getProcessor().getSurface('surfDef');
    surface?.dispatchAction({name: 'testDefaultAction'});
    expect(consoleSpy).toHaveBeenCalled();
    consoleSpy.mockRestore();
  });

  it('uses globalThis.fetch when fetchFn is omitted', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({conversationId: 'global-fetch-conv'}),
    }) as any;
    const instance = await initPaneApp({
      container,
      search: '',
      eventSourceFactory: url => new FakeEventSource(url) as any,
    });
    expect(globalThis.fetch).toHaveBeenCalledWith(
      './api/config',
      expect.objectContaining({signal: expect.any(AbortSignal)}),
    );
    expect(instance?.client).toBeDefined();
    globalThis.fetch = originalFetch;
  });

  it('covers startApp branches', async () => {
    const {startApp} = await import('../src/main.js');

    // Case 1: auto init disabled
    (window as any).__A2UI_DISABLE_AUTO_INIT__ = true;
    expect(() => startApp()).not.toThrow();

    // Case 2: auto init enabled with existing container
    (window as any).__A2UI_DISABLE_AUTO_INIT__ = false;
    expect(() => startApp()).not.toThrow();

    // Case 3: loading state
    Object.defineProperty(document, 'readyState', {
      value: 'loading',
      configurable: true,
    });
    expect(() => startApp()).not.toThrow();
    document.dispatchEvent(new Event('DOMContentLoaded'));

    Object.defineProperty(document, 'readyState', {
      value: 'complete',
      configurable: true,
    });
  });

  it('reports pane visibility on init, closes SSE on resize to 0x0, and reconnects on restore', async () => {
    const mockFetch = vi.fn().mockResolvedValue({ok: true, json: async () => ({ok: true})});
    setViewport(420, 600);

    await initPaneApp({
      container,
      search: '?conversationId=conv_vis&token=tok_vis',
      fetchFn: mockFetch as any,
      eventSourceFactory: url => new FakeEventSource(url) as any,
    });

    expect(mockFetch).toHaveBeenCalledWith(
      './api/visibility',
      expect.objectContaining({
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Sidecar-Token': 'tok_vis',
        },
        body: JSON.stringify({conversationId: 'conv_vis', visible: true}),
      }),
    );
    const streams = () => connectionsFor(FakeEventSource.instances, 'conv_vis');
    expect(streams()).toHaveLength(1);

    // Resize to 0x0 (AuxPane hidden) closes the SSE stream before reporting.
    setViewport(0, 0);
    window.dispatchEvent(new Event('resize'));

    expect(streams()[0].closed).toBe(true);
    expect(mockFetch).toHaveBeenLastCalledWith(
      './api/visibility',
      expect.objectContaining({
        body: JSON.stringify({conversationId: 'conv_vis', visible: false}),
      }),
    );

    // Restoring the size opens a new stream; its open re-announces visibility.
    setViewport(420, 600);
    window.dispatchEvent(new Event('resize'));
    expect(streams()).toHaveLength(2);
    expect(streams()[1].closed).toBe(false);
    streams()[1].triggerOpen();

    expect(mockFetch).toHaveBeenLastCalledWith(
      './api/visibility',
      expect.objectContaining({
        body: JSON.stringify({conversationId: 'conv_vis', visible: true}),
      }),
    );
  });

  it('tracks HoistedFrameHost display:none transitions via ResizeObserver/IntersectionObserver, host postMessage, focus, and out-of-order fetch settlement', async () => {
    let roCallback: (() => void) | undefined;
    let ioCallback: (() => void) | undefined;
    const origRO = (globalThis as any).ResizeObserver;
    const origIO = (globalThis as any).IntersectionObserver;
    (globalThis as any).ResizeObserver = class {
      constructor(cb: () => void) {
        roCallback = cb;
      }
      observe() {}
      disconnect() {}
    };
    (globalThis as any).IntersectionObserver = class {
      constructor(cb: () => void) {
        ioCallback = cb;
      }
      observe() {}
      disconnect() {}
    };

    const pendingResolvers: Array<() => void> = [];
    const mockFetch = vi.fn().mockImplementation(
      () =>
        new Promise(resolve => {
          pendingResolvers.push(() =>
            resolve({
              ok: true,
              json: async () => ({ok: true}),
            }),
          );
        }),
    );

    Object.defineProperty(window, 'innerWidth', {
      value: 0,
      configurable: true,
    });
    Object.defineProperty(window, 'innerHeight', {
      value: 0,
      configurable: true,
    });
    Object.defineProperty(document.documentElement, 'clientWidth', {
      value: 0,
      configurable: true,
    });
    Object.defineProperty(document.documentElement, 'clientHeight', {
      value: 0,
      configurable: true,
    });

    await initPaneApp({
      container,
      search: '?conversationId=conv_hoisted&token=tok_hoisted',
      fetchFn: mockFetch as any,
      eventSourceFactory: url => new FakeEventSource(url) as any,
    });

    // Mounted hidden: no stream until the pane is first shown.
    const streams = () => connectionsFor(FakeEventSource.instances, 'conv_hoisted');
    expect(streams()).toHaveLength(0);

    // Request #1: initial visible=false (still in flight)
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toEqual({
      conversationId: 'conv_hoisted',
      visible: false,
    });

    // Slot opens to 420x600 while Request #1 is still in flight
    Object.defineProperty(window, 'innerWidth', {
      value: 420,
      configurable: true,
    });
    Object.defineProperty(window, 'innerHeight', {
      value: 600,
      configurable: true,
    });
    Object.defineProperty(document.documentElement, 'clientWidth', {
      value: 420,
      configurable: true,
    });
    Object.defineProperty(document.documentElement, 'clientHeight', {
      value: 600,
      configurable: true,
    });
    roCallback?.();

    // Request #2: visible=true sent while Request #1 is still in flight
    expect(streams()).toHaveLength(1);
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(mockFetch.mock.calls[1][1].body)).toEqual({
      conversationId: 'conv_hoisted',
      visible: true,
    });

    // Simulate out-of-order network completion: Request #2 (true) finishes first, Request #1 (false) finishes last!
    pendingResolvers[1]();
    await new Promise(r => setTimeout(r, 0));
    pendingResolvers[0]();
    await new Promise(r => setTimeout(r, 0));

    // Corrective Request #3 (visible=true) automatically sent because Request #1 settled last with false
    expect(mockFetch).toHaveBeenCalledTimes(3);
    expect(JSON.parse(mockFetch.mock.calls[2][1].body)).toEqual({
      conversationId: 'conv_hoisted',
      visible: true,
    });
    pendingResolvers[2]();
    await new Promise(r => setTimeout(r, 0));

    // Now HoistedFrameHost hides the slot with display:none -> window.innerWidth stays 420, but documentElement.clientWidth collapses to 0
    Object.defineProperty(document.documentElement, 'clientWidth', {
      value: 0,
      configurable: true,
    });
    Object.defineProperty(document.documentElement, 'clientHeight', {
      value: 0,
      configurable: true,
    });
    ioCallback?.();
    expect(streams()[0].closed).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(4);
    expect(JSON.parse(mockFetch.mock.calls[3][1].body)).toEqual({
      conversationId: 'conv_hoisted',
      visible: false,
    });
    pendingResolvers[3]();
    await new Promise(r => setTimeout(r, 0));

    // HoistedFrameHost re-shows the slot with display:block and IframeActiveSync posts theme-change
    Object.defineProperty(document.documentElement, 'clientWidth', {
      value: 420,
      configurable: true,
    });
    Object.defineProperty(document.documentElement, 'clientHeight', {
      value: 600,
      configurable: true,
    });
    window.dispatchEvent(new MessageEvent('message', {data: {type: 'theme-change'}}));
    expect(streams()).toHaveLength(2);
    expect(streams()[1].closed).toBe(false);
    expect(mockFetch).toHaveBeenCalledTimes(5);
    expect(JSON.parse(mockFetch.mock.calls[4][1].body)).toEqual({
      conversationId: 'conv_hoisted',
      visible: true,
    });
    pendingResolvers[4]();
    await new Promise(r => setTimeout(r, 0));

    // Focus while visible re-announces visible:true
    window.dispatchEvent(new Event('focus'));
    expect(mockFetch).toHaveBeenCalledTimes(6);
    expect(JSON.parse(mockFetch.mock.calls[5][1].body)).toEqual({
      conversationId: 'conv_hoisted',
      visible: true,
    });
    pendingResolvers[5]();
    await new Promise(r => setTimeout(r, 0));

    (globalThis as any).ResizeObserver = origRO;
    (globalThis as any).IntersectionObserver = origIO;
    Object.defineProperty(document.documentElement, 'clientWidth', {
      value: 0,
      configurable: true,
    });
    Object.defineProperty(document.documentElement, 'clientHeight', {
      value: 0,
      configurable: true,
    });
  });

  describe('stream visibility lifecycle', () => {
    let mockFetch: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      setViewport(420, 600);
      mockFetch = vi.fn().mockResolvedValue({ok: true, json: async () => ({ok: true})});
    });

    afterEach(() => {
      vi.useRealTimers();
      setViewport(420, 600);
    });

    const badgeText = () => container.querySelector('#status-badge')?.textContent?.trim();

    async function initWith(conversationId: string, withWebSocket = false) {
      const instance = await initPaneApp({
        container,
        search: `?conversationId=${conversationId}`,
        fetchFn: mockFetch as any,
        eventSourceFactory: url => new FakeEventSource(url) as any,
        webSocketFactory: withWebSocket ? url => new FakeWebSocket(url) as any : undefined,
      });
      return {
        client: instance!.client!,
        streams: () => connectionsFor(FakeEventSource.instances, conversationId),
        sockets: () => connectionsFor(FakeWebSocket.instances, conversationId),
      };
    }

    function hide() {
      setViewport(0, 0);
      window.dispatchEvent(new Event('resize'));
    }

    function show() {
      setViewport(420, 600);
      window.dispatchEvent(new Event('resize'));
    }

    it('creates no stream for a pane mounted hidden', async () => {
      setViewport(0, 0);
      const {client, streams, sockets} = await initWith('conv_hidden_mount', true);
      expect(streams()).toHaveLength(0);
      expect(sockets()).toHaveLength(0);
      expect(client.getStatus()).toBe('disconnected');

      show();
      expect(sockets()).toHaveLength(1);
      client.disconnect();
    });

    it('closes SSE when the document is hidden and reconnects when it is visible', async () => {
      const {client, streams} = await initWith('conv_doc_hidden');
      streams()[0].triggerOpen();
      try {
        Object.defineProperty(document, 'visibilityState', {
          value: 'hidden',
          configurable: true,
        });
        document.dispatchEvent(new Event('visibilitychange'));
        expect(streams()[0].closed).toBe(true);
        expect(client.getStatus()).toBe('disconnected');
        expect(lastVisibilityBody(mockFetch)).toEqual({
          conversationId: 'conv_doc_hidden',
          visible: false,
        });
      } finally {
        // happy-dom defines visibilityState as a prototype getter.
        delete (document as any).visibilityState;
      }
      document.dispatchEvent(new Event('visibilitychange'));
      expect(streams()).toHaveLength(2);
      expect(client.getStatus()).toBe('connecting');
      expect(lastVisibilityBody(mockFetch)).toEqual({
        conversationId: 'conv_doc_hidden',
        visible: true,
      });
    });

    it('keeps a WebSocket open across hide and show while still reporting visibility', async () => {
      const {client, sockets, streams} = await initWith('conv_ws_hide', true);
      expect(streams()).toHaveLength(0);
      sockets()[0].triggerOpen();
      expect(client.getTransport()).toBe('websocket');
      expect(badgeText()).toBe('Live');

      hide();
      expect(sockets()[0].closed).toBe(false);
      expect(client.getStatus()).toBe('connected');
      expect(badgeText()).toBe('Live');
      expect(lastVisibilityBody(mockFetch)).toEqual({
        conversationId: 'conv_ws_hide',
        visible: false,
      });

      show();
      expect(sockets()).toHaveLength(1);
      expect(lastVisibilityBody(mockFetch)).toEqual({
        conversationId: 'conv_ws_hide',
        visible: true,
      });
    });

    it('disconnects on pagehide and reconnects on a persisted pageshow', async () => {
      const sse = await initWith('conv_page_sse');
      sse.streams()[0].triggerOpen();
      const ws = await initWith('conv_page_ws', true);
      ws.sockets()[0].triggerOpen();

      window.dispatchEvent(new Event('pagehide'));
      expect(sse.streams()[0].closed).toBe(true);
      expect(ws.sockets()[0].closed).toBe(true);
      expect(sse.client.getStatus()).toBe('disconnected');
      expect(ws.client.getStatus()).toBe('disconnected');

      window.dispatchEvent(new Event('pageshow'));
      expect(sse.streams()).toHaveLength(1);
      expect(ws.sockets()).toHaveLength(1);

      const restored = new Event('pageshow');
      Object.defineProperty(restored, 'persisted', {value: true});
      window.dispatchEvent(restored);
      expect(sse.streams()).toHaveLength(2);
      expect(ws.sockets()).toHaveLength(2);
      sse.client.disconnect();
      ws.client.disconnect();
    });

    it('disconnects at once when the stream falls back to SSE while hidden', async () => {
      const {client, sockets, streams} = await initWith('conv_fallback_hidden', true);

      // Pane becomes hidden before the initial WebSocket handshake rejects.
      Object.defineProperty(window, 'innerWidth', {
        value: 0,
        configurable: true,
      });
      Object.defineProperty(window, 'innerHeight', {
        value: 0,
        configurable: true,
      });

      // Pre-open WebSocket failure switches to SSE; onTransportChange sees hidden and disconnects.
      sockets()[0].triggerClose();

      expect(client.getTransport()).toBe('sse');
      expect(client.getStatus()).toBe('disconnected');
      expect(streams()).toHaveLength(0);

      // Pane becomes visible again without needing a prior resize/hide event to sync cached state.
      show();
      expect(streams()).toHaveLength(1);
      expect(sockets()).toHaveLength(1);
    });

    it('discovers wsBaseUrl from /api/config under plugin:// origins and falls back when absent', async () => {
      const originalLocation = window.location;
      Object.defineProperty(window, 'location', {
        value: {
          href: 'plugin://sideshow/?conversationId=conv_plugin_ws&token=tok_p',
          search: '?conversationId=conv_plugin_ws&token=tok_p',
        },
        configurable: true,
      });
      try {
        const configFetch = vi.fn().mockImplementation(async (url: string) => {
          if (url === './api/config') {
            return {
              ok: true,
              json: async () => ({wsBaseUrl: 'ws://localhost:54288/api/ws'}),
            };
          }
          return {ok: true, json: async () => ({ok: true})};
        });

        const withWs = await initPaneApp({
          container,
          search: '?conversationId=conv_plugin_ws&token=tok_p',
          fetchFn: configFetch as any,
          webSocketFactory: url => new FakeWebSocket(url) as any,
          eventSourceFactory: url => new FakeEventSource(url) as any,
        });
        expect(configFetch).toHaveBeenCalledWith(
          './api/config',
          expect.objectContaining({signal: expect.any(AbortSignal)}),
        );
        const wsList = connectionsFor(FakeWebSocket.instances, 'conv_plugin_ws');
        expect(wsList).toHaveLength(1);
        expect(wsList[0].url).toBe(
          'ws://localhost:54288/api/ws?conversationId=conv_plugin_ws&token=tok_p',
        );
        expect(connectionsFor(FakeEventSource.instances, 'conv_plugin_ws')).toHaveLength(0);
        withWs?.client?.disconnect();

        // When /api/config omits wsBaseUrl (or returns a non-ws scheme), skip port-80 WS and use SSE.
        const noWsFetch = vi.fn().mockImplementation(async (url: string) => {
          if (url === './api/config') {
            return {
              ok: true,
              json: async () => ({wsBaseUrl: 'javascript:alert(1)'}),
            };
          }
          return {ok: true, json: async () => ({ok: true})};
        });
        const sseFallback = await initPaneApp({
          container,
          search: '?conversationId=conv_plugin_sse&token=tok_p',
          fetchFn: noWsFetch as any,
          webSocketFactory: url => new FakeWebSocket(url) as any,
          eventSourceFactory: url => new FakeEventSource(url) as any,
        });
        expect(connectionsFor(FakeWebSocket.instances, 'conv_plugin_sse')).toHaveLength(0);
        expect(connectionsFor(FakeEventSource.instances, 'conv_plugin_sse')).toHaveLength(1);
        sseFallback?.client?.disconnect();
      } finally {
        Object.defineProperty(window, 'location', {
          value: originalLocation,
          configurable: true,
        });
      }
    });

    it('keeps same-origin relative WebSocket on https:// without conversationId even when /api/config returns wsBaseUrl', async () => {
      const originalLocation = window.location;
      Object.defineProperty(window, 'location', {
        value: {
          href: 'https://proxy.example.com/pane/?full=1',
          search: '?full=1',
        },
        configurable: true,
      });
      try {
        const configFetch = vi.fn().mockImplementation(async (url: string) => {
          if (url === './api/config') {
            return {
              ok: true,
              json: async () => ({
                conversationId: 'conv_cfg',
                wsBaseUrl: 'ws://127.0.0.1:54286/api/ws',
              }),
            };
          }
          return {ok: true, json: async () => ({ok: true})};
        });

        const instance = await initPaneApp({
          container,
          search: '?full=1',
          fetchFn: configFetch as any,
          webSocketFactory: url => new FakeWebSocket(url) as any,
          eventSourceFactory: url => new FakeEventSource(url) as any,
        });
        const wsList = connectionsFor(FakeWebSocket.instances, 'conv_cfg');
        expect(wsList).toHaveLength(1);
        expect(wsList[0].url).toBe('wss://proxy.example.com/pane/api/ws?conversationId=conv_cfg');
        instance?.client?.disconnect();
      } finally {
        Object.defineProperty(window, 'location', {
          value: originalLocation,
          configurable: true,
        });
      }
    });

    it('renders and falls back to SSE when ./api/config stalls under plugin://', async () => {
      vi.useFakeTimers();
      const originalLocation = window.location;
      Object.defineProperty(window, 'location', {
        value: {
          href: 'plugin://sideshow/?conversationId=conv_config_timeout&token=tok_t',
          search: '?conversationId=conv_config_timeout&token=tok_t',
        },
        configurable: true,
      });
      try {
        const hangingFetch = vi.fn((url: string) => {
          if (url === './api/config') {
            return new Promise(() => {});
          }
          return Promise.resolve({
            ok: true,
            json: async () => ({ok: true}),
          });
        });

        const initPromise = initPaneApp({
          container,
          search: '?conversationId=conv_config_timeout&token=tok_t',
          fetchFn: hangingFetch as any,
          configTimeoutMs: 100,
          webSocketFactory: url => new FakeWebSocket(url) as any,
          eventSourceFactory: url => new FakeEventSource(url) as any,
        });

        await vi.advanceTimersByTimeAsync(100);
        const instance = await initPromise;

        expect(container.querySelector('#sideshow-view')).not.toBeNull();
        expect(connectionsFor(FakeWebSocket.instances, 'conv_config_timeout')).toHaveLength(0);
        expect(connectionsFor(FakeEventSource.instances, 'conv_config_timeout')).toHaveLength(1);
        instance?.client?.disconnect();
      } finally {
        Object.defineProperty(window, 'location', {
          value: originalLocation,
          configurable: true,
        });
      }
    });

    it('treats a hidden-on-mount iframe with zero client rects as hidden even when innerWidth is positive', async () => {
      const origGetClientRects = document.documentElement.getClientRects;
      document.documentElement.getClientRects = (() => [] as unknown as DOMRectList) as any;
      try {
        setViewport(420, 600);
        const {client, streams} = await initWith('conv_zero_rects');
        expect(streams()).toHaveLength(0);
        expect(client.getStatus()).toBe('disconnected');
        expect(lastVisibilityBody(mockFetch)).toEqual({
          conversationId: 'conv_zero_rects',
          visible: false,
        });

        document.documentElement.getClientRects = origGetClientRects;
        window.dispatchEvent(new Event('resize'));
        expect(streams()).toHaveLength(1);
        expect(lastVisibilityBody(mockFetch)).toEqual({
          conversationId: 'conv_zero_rects',
          visible: true,
        });
        client.disconnect();
      } finally {
        document.documentElement.getClientRects = origGetClientRects;
      }
    });

    it('keeps the badge Live across a long hide when the stream resumes quickly', async () => {
      const {streams} = await initWith('conv_badge_fast');
      streams()[0].triggerOpen();
      expect(badgeText()).toBe('Live');
      vi.useFakeTimers();

      hide();
      expect(streams()[0].closed).toBe(true);
      vi.advanceTimersByTime(5_000);
      expect(badgeText()).toBe('Live');

      show();
      expect(streams()).toHaveLength(2);
      vi.advanceTimersByTime(200);
      expect(badgeText()).toBe('Live');
      streams()[1].triggerOpen();
      vi.advanceTimersByTime(500);
      expect(badgeText()).toBe('Live');
    });

    it('shows Connecting... when a resume takes longer than the grace period', async () => {
      const {streams} = await initWith('conv_badge_slow');
      streams()[0].triggerOpen();
      vi.useFakeTimers();

      hide();
      vi.advanceTimersByTime(5_000);
      show();
      vi.advanceTimersByTime(249);
      expect(badgeText()).toBe('Live');
      vi.advanceTimersByTime(1);
      expect(badgeText()).toBe('Connecting...');

      streams()[1].triggerOpen();
      expect(badgeText()).toBe('Live');
    });

    it('shows Reconnecting... at once when a resumed stream errors', async () => {
      const {streams} = await initWith('conv_badge_err');
      streams()[0].triggerOpen();
      hide();
      show();
      expect(badgeText()).toBe('Live');
      streams()[1].triggerError();
      expect(badgeText()).toBe('Reconnecting...');
    });
  });

  describe('surface removal on dismiss and submit', () => {
    interface Harness {
      instance: NonNullable<Awaited<ReturnType<typeof initPaneApp>>>;
      paneView: SideshowView;
      log: string[];
      deleteBodies: Array<Record<string, unknown>>;
      deleteHeaders: Array<Record<string, string>>;
    }

    const flush = () => new Promise(r => setTimeout(r, 20));

    function buttonSurfaceLines(surfaceId: string) {
      return [
        {
          seq: 1,
          ts: new Date().toISOString(),
          callId: 'c1',
          message: {
            version: 'v0.9',
            createSurface: {surfaceId, catalogId: 'basic'},
          },
        },
        {
          seq: 2,
          ts: new Date().toISOString(),
          callId: 'c1',
          message: {
            version: 'v0.9',
            updateComponents: {
              surfaceId,
              components: [
                {
                  id: 'root',
                  component: 'Row',
                  children: ['submit_btn', 'helper_btn'],
                },
                {id: 'submit_txt', component: 'Text', text: 'Submit'},
                {id: 'helper_txt', component: 'Text', text: 'Filter'},
                {
                  id: 'submit_btn',
                  component: 'Button',
                  variant: 'primary',
                  child: 'submit_txt',
                  action: {
                    event: {name: 'submit', context: {label: 'Submit'}},
                  },
                },
                {
                  id: 'helper_btn',
                  component: 'Button',
                  variant: 'borderless',
                  child: 'helper_txt',
                  action: {
                    event: {name: 'filter', context: {_oneShot: false}},
                  },
                },
              ],
            },
          },
        },
      ];
    }

    async function setup(
      opts: {
        sendFails?: boolean;
        deleteStatus?: number;
        surfaceId?: string;
      } = {},
    ): Promise<Harness> {
      const log: string[] = [];
      const deleteBodies: Array<Record<string, unknown>> = [];
      const deleteHeaders: Array<Record<string, string>> = [];
      const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
        if (url === './api/surfaces/delete') {
          log.push('delete');
          deleteBodies.push(JSON.parse(String(init?.body)));
          deleteHeaders.push(init?.headers as Record<string, string>);
          const status = opts.deleteStatus ?? 200;
          return {
            ok: status === 200,
            status,
            json: async () => ({deleted: true}),
          };
        }
        return {ok: true, status: 200, json: async () => ({})};
      });
      const instance = await initPaneApp({
        container,
        search: '?conversationId=conv_remove&token=tok_remove',
        fetchFn: fetchFn as any,
        sendMessageFn: async (text: string) => {
          log.push(text.includes('dismiss_surface') ? 'send:dismiss' : 'send');
          if (opts.sendFails) throw new Error('host offline');
          return {ok: true};
        },
        eventSourceFactory: url => new FakeEventSource(url) as any,
      });
      instance!.applier.apply(buttonSurfaceLines(opts.surfaceId ?? 'surf') as any);
      const paneView = container.querySelector('#sideshow-view') as SideshowView;
      await paneView.updateComplete;
      return {
        instance: instance!,
        paneView,
        log,
        deleteBodies,
        deleteHeaders,
      };
    }

    afterEach(() => {
      delete (window as any).sidecar;
    });

    it('posts the delete route quietly on dismiss without sending dismiss_surface', async () => {
      const {paneView, log, deleteBodies, deleteHeaders} = await setup();

      const closeBtn = paneView.shadowRoot!.querySelector(
        '.a2ui-surface-close-btn',
      ) as HTMLButtonElement;
      closeBtn.click();
      expect(paneView.isSurfaceDismissed('surf')).toBe(true);
      await flush();

      expect(log).toEqual(['delete']);
      expect(deleteBodies).toEqual([
        {
          conversationId: 'conv_remove',
          surfaceId: 'surf',
          reason: 'dismissed',
        },
      ]);
      expect(deleteHeaders[0]['X-Sidecar-Token']).toBe('tok_remove');
    });

    it('logs a warning on lock timeout without waking the agent on dismiss', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const {paneView, log} = await setup({deleteStatus: 423});

      (paneView.shadowRoot!.querySelector('.a2ui-surface-close-btn') as HTMLButtonElement).click();
      await flush();

      expect(log).toEqual(['delete']);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('HTTP 423'));
      warn.mockRestore();
    });

    it('deletes a surface after a one-shot action is sent', async () => {
      const toggleSpy = vi.fn();
      (window as any).sidecar = {ui: {toggleAuxPane: toggleSpy}};
      const {instance, paneView, log, deleteBodies} = await setup();
      const surface = instance.applier.getProcessor().getSurface('surf');

      surface?.dispatchAction({name: 'submit', context: {label: 'Submit'}}, 'submit_btn');
      await flush();

      expect(log).toEqual(['send', 'delete']);
      expect(deleteBodies).toEqual([
        {
          conversationId: 'conv_remove',
          surfaceId: 'surf',
          reason: 'submitted',
        },
      ]);
      expect(paneView.isSurfaceDismissed('surf')).toBe(true);
      expect(toggleSpy).toHaveBeenCalledWith({open: false});
    });

    it('keeps the surface, clears submitted button state, and skips the delete when the send fails', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      const {instance, paneView, log} = await setup({sendFails: true});
      const surface = instance.applier.getProcessor().getSurface('surf');

      surface?.dispatchAction({name: 'submit', context: {label: 'Submit'}}, 'submit_btn');
      await flush();

      expect(log).toEqual(['send']);
      expect(paneView.isSurfaceDismissed('surf')).toBe(false);
      expect(instance.applier.getProcessor().getSurface('surf')).toBeDefined();
      expect(surface?.dataModel.get('/_submitted/submit_btn')).toBeUndefined();
      error.mockRestore();
    });

    it('never deletes for a repeatable button', async () => {
      const toggleSpy = vi.fn();
      (window as any).sidecar = {ui: {toggleAuxPane: toggleSpy}};
      const {instance, paneView, log} = await setup();
      const surface = instance.applier.getProcessor().getSurface('surf');

      surface?.dispatchAction({name: 'filter', context: {_oneShot: false}}, 'helper_btn');
      await flush();

      expect(log).toEqual(['send']);
      expect(paneView.isSurfaceDismissed('surf')).toBe(false);
      expect(toggleSpy).not.toHaveBeenCalled();
    });

    it('drops actions from a surface the user already dismissed', async () => {
      const {instance, paneView, log} = await setup();
      const surface = instance.applier.getProcessor().getSurface('surf');
      paneView.dismissSurface('surf');

      surface?.dispatchAction({name: 'submit', context: {label: 'Submit'}}, 'submit_btn');
      await flush();

      expect(log).toEqual([]);
    });

    it('stores no surface outcome in sessionStorage', async () => {
      sessionStorage.clear();
      const {paneView} = await setup();
      (paneView.shadowRoot!.querySelector('.a2ui-surface-close-btn') as HTMLButtonElement).click();
      await flush();
      expect(sessionStorage.getItem('sideshow-state:conv_remove')).toBeNull();
    });

    it('shows a surface again when a re-created snapshot arrives after the tombstone', async () => {
      const {instance, paneView} = await setup();
      (paneView.shadowRoot!.querySelector('.a2ui-surface-close-btn') as HTMLButtonElement).click();
      await flush();

      // The sidecar streams the tombstone for the deleted file, then a re-render.
      instance.applier.apply([
        {
          seq: 3,
          ts: new Date().toISOString(),
          callId: 'store',
          message: {version: 'v0.9', deleteSurface: {surfaceId: 'surf'}},
        },
      ]);
      instance.applier.apply([
        {
          seq: 4,
          ts: new Date().toISOString(),
          callId: 'c2',
          message: {
            version: 'v0.9',
            createSurface: {surfaceId: 'surf', catalogId: 'basic'},
          },
        },
      ]);
      await paneView.updateComplete;

      expect(paneView.isSurfaceDismissed('surf')).toBe(false);
      expect(paneView.shadowRoot!.querySelector('[data-surface-id="surf"]')).not.toBeNull();
    });
  });

  describe('Adaptive Surface Deck wiring', () => {
    afterEach(() => {
      delete (window as any).sidecar;
    });

    it('shows header Stack/Tabs toggle at 2+ surfaces and serializes POST /api/layout single-flight', async () => {
      const layoutRequests: Array<{body: any; keepalive?: boolean}> = [];
      let resolveFirst!: (val: any) => void;
      let layoutCallCount = 0;
      const fetchFn = vi.fn((url: any, init?: any) => {
        if (String(url).includes('/api/layout')) {
          layoutCallCount += 1;
          layoutRequests.push({
            body: JSON.parse(init.body),
            keepalive: init.keepalive,
          });
          if (layoutCallCount === 1) {
            return new Promise(resolve => {
              resolveFirst = resolve;
            });
          }
          return Promise.resolve({ok: true, status: 200});
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({}),
        });
      });

      const es = new FakeEventSource('http://localhost/api/stream');
      const instance = await initPaneApp({
        container,
        search: '?conversationId=conv_deck&token=tok_deck',
        fetchFn: fetchFn as any,
        eventSourceFactory: () => es as any,
      });
      const paneView = container.querySelector('#sideshow-view') as SideshowView;
      const toggle = container.querySelector('#view-mode-toggle') as HTMLElement;
      expect(paneView.manageableSurfaces).toBe(true);
      expect(toggle.style.display).toBe('none');

      instance!.applier.apply([
        {
          seq: 1,
          ts: new Date().toISOString(),
          callId: 'c1',
          message: {
            version: 'v0.9',
            createSurface: {surfaceId: 's1', catalogId: 'basic'},
          },
        },
        {
          seq: 2,
          ts: new Date().toISOString(),
          callId: 'c2',
          message: {
            version: 'v0.9',
            createSurface: {surfaceId: 's2', catalogId: 'basic'},
          },
        },
      ]);
      await paneView.updateComplete;
      expect(toggle.style.display).toBe('inline-flex');

      // Rapid clicks coalesce into single-flight requests
      const tabsBtn = toggle.querySelector('button[data-view-mode="tabs"]') as HTMLButtonElement;
      const stackBtn = toggle.querySelector('button[data-view-mode="stack"]') as HTMLButtonElement;
      tabsBtn.click();
      stackBtn.click();
      tabsBtn.click();
      expect(layoutRequests).toHaveLength(1);
      expect(layoutRequests[0].body.layout.viewMode).toBe('tabs');

      // Reconnect snapshot while dirty must not clobber optimistic tabs mode
      es.emit('snapshot', {
        data: JSON.stringify({
          lines: [],
          layout: {
            version: 1,
            viewMode: 'stack',
            order: [],
            pinned: [],
            collapsed: [],
            updatedAt: '',
          },
        }),
      });
      expect(paneView.layout.viewMode).toBe('tabs');

      // Flush on pagehide sends keepalive: true
      window.dispatchEvent(new Event('pagehide'));
      expect(layoutRequests.some(r => r.keepalive === true)).toBe(true);

      resolveFirst({ok: true, status: 200});
      await new Promise(r => setTimeout(r, 0));
    });

    it('does not call closeAuxPane on one-shot submit when another surface remains visible', async () => {
      const toggleSpy = vi.fn();
      (window as any).sidecar = {ui: {toggleAuxPane: toggleSpy}};
      const fetchFn = vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({}),
      }));
      const instance = await initPaneApp({
        container,
        search: '?conversationId=conv_multi&token=tok',
        fetchFn: fetchFn as any,
        eventSourceFactory: url => new FakeEventSource(url) as any,
        sendMessageFn: async () => ({ok: true}),
      });
      const paneView = container.querySelector('#sideshow-view') as SideshowView;
      instance!.applier.apply([
        {
          seq: 1,
          ts: new Date().toISOString(),
          callId: 'c1',
          message: {
            version: 'v0.9',
            createSurface: {surfaceId: 'pinned_monitor', catalogId: 'basic'},
          },
        },
        {
          seq: 2,
          ts: new Date().toISOString(),
          callId: 'c2',
          message: {
            version: 'v0.9',
            createSurface: {surfaceId: 'decision', catalogId: 'basic'},
          },
        },
      ]);
      await paneView.updateComplete;

      const decisionSurface = instance!.applier.getProcessor().getSurface('decision');
      decisionSurface?.dispatchAction({name: 'submit', context: {label: 'Submit'}}, 'submit_btn');
      await new Promise(r => setTimeout(r, 0));

      expect(paneView.isSurfaceDismissed('decision')).toBe(true);
      expect(paneView.getVisibleSurfaceCount()).toBe(1);
      expect(toggleSpy).not.toHaveBeenCalled();
    });
  });
});
