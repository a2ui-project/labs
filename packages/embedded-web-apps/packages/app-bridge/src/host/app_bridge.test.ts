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

import {FakeFrameHost} from '@a2ui/sandbox/testing';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

import {BridgeClient} from '../client/bridge_client.js';
import {DataStore} from '../client/data_store.js';
import {
  APP_INITIALIZE_METHOD,
  AppBridge,
  AppBridgeErrorCode,
  BRIDGE_PROTOCOL_VERSION,
  createFrameTransport,
  MAX_ACTIONS_PER_SECOND,
  MAX_DIAGNOSTICS_PER_SECOND,
  MAX_IN_FLIGHT_FUNCTION_CALLS,
  MAX_SUBSCRIPTIONS,
  type AppBridgeEvent,
  type AppBridgeProps,
  type AppBridgeTransport,
} from './app_bridge.js';

/** A transport the test drives: `fromApp` delivers a message, `sent` records the replies. */
class MemoryTransport implements AppBridgeTransport {
  readonly sent: Array<Record<string, unknown>> = [];
  private handler: ((message: unknown) => void) | null = null;

  send(message: Readonly<Record<string, unknown>>): void {
    this.sent.push(structuredClone(message) as Record<string, unknown>);
  }

  listen(handler: (message: unknown) => void): () => void {
    this.handler = handler;
    return () => {
      this.handler = null;
    };
  }

  fromApp(message: unknown): void {
    this.handler?.(message);
  }

  /** Sends a request and waits for its response. */
  async request(id: number, method: string, params: Record<string, unknown> = {}) {
    this.fromApp({jsonrpc: '2.0', id, method, params});
    for (let attempt = 0; attempt < 20; attempt++) {
      const response = this.sent.find(message => message['id'] === id);
      if (response) {
        return response;
      }
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    throw new Error(`No response to ${method}`);
  }

  notifications(method: string) {
    return this.sent.filter(message => message['method'] === method && message['id'] === undefined);
  }
}

const THEME = {colorScheme: 'light' as const, cssVars: {'--a2ui-color-primary': '#c8553d'}};

describe('AppBridge', () => {
  let transport: MemoryTransport;
  let host: FakeFrameHost;
  let props: AppBridgeProps;
  let events: AppBridgeEvent[];
  let bridge: AppBridge;
  let clock: number;
  let userActive: boolean;
  let cleanups: Array<() => void>;

  function createBridge(onResize?: (height: number, width?: number) => void): AppBridge {
    return new AppBridge({
      transport,
      frameId: 'plan/app',
      host,
      getProps: () => props,
      getTheme: () => THEME,
      getContainerSize: () => ({width: 640, height: 360}),
      ...(onResize ? {onResize} : {}),
      onEvent: event => events.push(event),
      now: () => clock,
      hasUserActivation: () => userActive,
    });
  }

  function denials() {
    return events.filter(event => event.type === 'denied');
  }

  beforeEach(() => {
    transport = new MemoryTransport();
    host = new FakeFrameHost({loan: {rate: 5, principal: 250000}, other: {secret: 1}});
    props = {dataPaths: ['/loan', '/nothing']};
    events = [];
    clock = 100;
    userActive = true;
    cleanups = [];
    bridge = createBridge();
    bridge.start();
  });

  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) {
      cleanup();
    }
    bridge.dispose();
    vi.restoreAllMocks();
  });

  async function initialize(paths: string[] = []) {
    return transport.request(1, APP_INITIALIZE_METHOD, {
      protocolVersion: BRIDGE_PROTOCOL_VERSION,
      runtimeVersion: '0.1.0',
      paths,
    });
  }

  it('answers app/initialize with the theme, size and a snapshot of the allowed requested paths', async () => {
    props = {dataPaths: ['/loan']};

    const response = await initialize(['/loan/rate', '/loan/missing', '/other/secret']);

    expect(response['result']).toEqual({
      protocolVersion: '1',
      theme: THEME,
      containerSize: {width: 640, height: 360},
      dataSnapshot: {'/loan/rate': 5},
      deniedPaths: ['/other/secret'],
    });
    expect(host.subscriberCount).toBe(2);
  });

  it('rejects requests before app/initialize, and a protocol version it does not speak', async () => {
    const early = await transport.request(1, 'data/get', {path: '/loan/rate'});
    const wrongVersion = await transport.request(2, APP_INITIALIZE_METHOD, {protocolVersion: '2'});

    expect((early['error'] as {code: number}).code).toBe(AppBridgeErrorCode.NotInitialized);
    expect((wrongVersion['error'] as {code: number}).code).toBe(AppBridgeErrorCode.InvalidParams);
  });

  it('pushes data/changed for subscribed paths when the data model changes', async () => {
    await initialize(['/loan/rate']);

    host.setData('/loan/rate', 7);
    host.setData('/loan/rate', 7);
    host.setData('/loan', {rate: 8, principal: 1});

    expect(transport.notifications('data/changed').map(m => m['params'])).toEqual([
      {path: '/loan/rate', value: 7},
      {path: '/loan/rate', value: 8},
    ]);
  });

  it('writes data/set to the host, acks with the new value and suppresses the echo', async () => {
    await initialize(['/loan/rate']);
    await transport.request(2, 'data/subscribe', {path: '/loan'});

    const response = await transport.request(3, 'data/set', {path: '/loan/rate', value: 6, seq: 1});

    expect(response['result']).toEqual({seq: 1, value: 6});
    expect(host.getData('/loan/rate')).toBe(6);
    // The written path gets no echo; the subscribed parent changed for another reason and does.
    expect(transport.notifications('data/changed').map(m => m['params'])).toEqual([
      {path: '/loan', value: {rate: 6, principal: 250000}},
    ]);
  });

  it('enforces dataPaths on every data method and rejects forbidden segments', async () => {
    props = {dataPaths: ['/loan']};
    await initialize();

    const get = await transport.request(2, 'data/get', {path: '/other/secret'});
    const set = await transport.request(3, 'data/set', {path: '/loans', value: 1, seq: 1});
    const polluted = await transport.request(4, 'data/set', {
      path: '/loan/__proto__/x',
      value: 1,
      seq: 2,
    });
    const allowed = await transport.request(5, 'data/get', {path: '/loan/principal'});

    expect((get['error'] as {code: number}).code).toBe(AppBridgeErrorCode.PathNotAllowed);
    expect((set['error'] as {code: number}).code).toBe(AppBridgeErrorCode.PathNotAllowed);
    expect((polluted['error'] as {code: number}).code).toBe(AppBridgeErrorCode.InvalidParams);
    expect(allowed['result']).toEqual({value: 250000});
  });

  it('answers data/get without a value for an empty path, and unsubscribes', async () => {
    await initialize();
    const empty = await transport.request(2, 'data/get', {path: '/nothing'});
    await transport.request(3, 'data/subscribe', {path: '/loan/rate'});
    await transport.request(4, 'data/unsubscribe', {path: '/loan/rate'});

    host.setData('/loan/rate', 9);

    expect(empty['result']).toEqual({});
    expect(transport.notifications('data/changed')).toEqual([]);
  });

  it('stops pushing data/changed when dataPaths narrows, and preserves last sent value if re-allowed', async () => {
    props = {dataPaths: ['/loan']};
    await initialize(['/loan/rate']);

    props = {dataPaths: []};
    host.setData('/loan/rate', 7);
    expect(transport.notifications('data/changed')).toEqual([]);

    props = {dataPaths: ['/loan']};
    // The app still holds 5, so returning to 5 does not push while changing to 8 does.
    host.setData('/loan/rate', 5);
    host.setData('/loan/rate', 8);
    expect(transport.notifications('data/changed').map(m => m['params'])).toEqual([
      {path: '/loan/rate', value: 8},
    ]);
  });

  it('allows data/unsubscribe on a revoked path while rejecting invalid or forbidden paths', async () => {
    props = {dataPaths: ['/loan']};
    await initialize(['/loan/rate']);
    expect(host.subscriberCount).toBe(1);

    props = {dataPaths: []};
    const unsub = await transport.request(2, 'data/unsubscribe', {path: '/loan/rate'});
    const badType = await transport.request(3, 'data/unsubscribe', {path: 42});
    const polluted = await transport.request(4, 'data/unsubscribe', {path: '/loan/__proto__/x'});

    expect(unsub['result']).toEqual({});
    expect(host.subscriberCount).toBe(0);
    expect((badType['error'] as {code: number}).code).toBe(AppBridgeErrorCode.InvalidParams);
    expect((polluted['error'] as {code: number}).code).toBe(AppBridgeErrorCode.InvalidParams);
  });

  it('calls functions, awaiting promises, and enforces the functions allowlist', async () => {
    host.functions.set('formatCurrency', args => `$${args['value'] as number}`);
    host.functions.set('estimateTravelTime', () => Promise.resolve(74));
    host.functions.set('explode', () => {
      throw new Error('boom');
    });
    props = {functions: ['formatCurrency', 'estimateTravelTime', 'explode']};
    await initialize();

    const local = await transport.request(2, 'function/call', {
      name: 'formatCurrency',
      args: {value: 5},
    });
    const remote = await transport.request(3, 'function/call', {
      name: 'estimateTravelTime',
      args: {},
    });
    const failed = await transport.request(4, 'function/call', {name: 'explode', args: {}});
    const refused = await transport.request(5, 'function/call', {
      name: 'deleteEverything',
      args: {},
    });

    expect(local['result']).toEqual({value: '$5'});
    expect(remote['result']).toEqual({value: 74});
    expect(failed['error']).toEqual({
      code: AppBridgeErrorCode.FunctionFailed,
      message: 'boom',
      data: {name: 'explode'},
    });
    expect((refused['error'] as {code: number}).code).toBe(AppBridgeErrorCode.FunctionNotAllowed);
    expect(host.functionCalls.map(call => call.name)).toEqual([
      'formatCurrency',
      'estimateTravelTime',
      'explode',
    ]);
  });

  it('dispatches listed actions during a user gesture', async () => {
    props = {actions: ['confirmItinerary']};
    await initialize();

    const response = await transport.request(2, 'action/dispatch', {
      name: 'confirmItinerary',
      context: {stops: ['a']},
    });

    expect(response['result']).toEqual({});
    expect(host.actions).toEqual([{name: 'confirmItinerary', context: {stops: ['a']}}]);
    expect(denials()).toEqual([]);
  });

  it('refuses an action without a user gesture, and reports it as denied', async () => {
    props = {actions: ['confirmItinerary']};
    userActive = false;
    await initialize();

    const response = await transport.request(2, 'action/dispatch', {
      name: 'confirmItinerary',
      context: {},
    });

    expect(response['error']).toEqual({
      code: AppBridgeErrorCode.ActionNeedsUserGesture,
      message: expect.stringContaining('needs a user gesture'),
      data: {name: 'confirmItinerary'},
    });
    expect(host.actions).toEqual([]);
    expect(denials()).toEqual([
      expect.objectContaining({
        type: 'denied',
        frameId: 'plan/app',
        reason: 'userGesture',
        method: 'action/dispatch',
        target: 'confirmItinerary',
        code: AppBridgeErrorCode.ActionNeedsUserGesture,
      }),
    ]);
  });

  it('refuses an action outside actions before it checks the gesture', async () => {
    props = {actions: ['confirmItinerary']};
    userActive = false;
    await initialize();

    const response = await transport.request(2, 'action/dispatch', {name: 'bookFlight'});

    expect((response['error'] as {code: number}).code).toBe(AppBridgeErrorCode.ActionNotAllowed);
    expect(denials().map(event => event.type === 'denied' && event.reason)).toEqual(['action']);
  });

  it('accepts at most MAX_ACTIONS_PER_SECOND actions per second', async () => {
    props = {actions: ['tick']};
    await initialize();

    const codes: Array<number | undefined> = [];
    for (let id = 2; id < 2 + MAX_ACTIONS_PER_SECOND + 1; id++) {
      const response = await transport.request(id, 'action/dispatch', {name: 'tick'});
      codes.push((response['error'] as {code: number} | undefined)?.code);
    }
    clock += 1000;
    const later = await transport.request(20, 'action/dispatch', {name: 'tick'});

    expect(codes).toEqual([
      ...Array<undefined>(MAX_ACTIONS_PER_SECOND).fill(undefined),
      AppBridgeErrorCode.TooManyRequests,
    ]);
    expect(later['result']).toEqual({});
    expect(host.actions.length).toBe(MAX_ACTIONS_PER_SECOND + 1);
    expect(denials().map(event => event.type === 'denied' && event.reason)).toEqual(['rateLimit']);
  });

  it('denies every path, function and action when the allowlists are absent', async () => {
    props = {};
    host.functions.set('formatCurrency', () => '$1');

    const init = await initialize(['/loan/rate']);
    const get = await transport.request(2, 'data/get', {path: '/loan/rate'});
    const call = await transport.request(3, 'function/call', {name: 'formatCurrency', args: {}});
    const action = await transport.request(4, 'action/dispatch', {name: 'confirmItinerary'});

    expect((init['result'] as {deniedPaths: string[]}).deniedPaths).toEqual(['/loan/rate']);
    expect((get['error'] as {code: number}).code).toBe(AppBridgeErrorCode.PathNotAllowed);
    expect((call['error'] as {code: number}).code).toBe(AppBridgeErrorCode.FunctionNotAllowed);
    expect((action['error'] as {code: number}).code).toBe(AppBridgeErrorCode.ActionNotAllowed);
    expect(host.functionCalls).toEqual([]);
    expect(host.actions).toEqual([]);
    expect(
      denials().map(event => event.type === 'denied' && [event.reason, event.method, event.target]),
    ).toEqual([
      ['path', APP_INITIALIZE_METHOD, '/loan/rate'],
      ['path', 'data/get', '/loan/rate'],
      ['function', 'function/call', 'formatCurrency'],
      ['action', 'action/dispatch', 'confirmItinerary'],
    ]);
  });

  it('rejects oversized or polluted messages with payload rejected', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await initialize();

    const big = await transport.request(2, 'data/set', {
      path: '/loan/rate',
      value: 'x'.repeat(70 * 1024),
      seq: 1,
    });
    const polluted = JSON.parse(
      '{"jsonrpc":"2.0","id":3,"method":"action/dispatch","params":{"name":"a","context":{"__proto__":{"x":1}}}}',
    );
    transport.fromApp(polluted);
    await new Promise(resolve => setTimeout(resolve, 0));

    expect((big['error'] as {code: number}).code).toBe(AppBridgeErrorCode.PayloadRejected);
    expect((transport.sent.find(m => m['id'] === 3)?.['error'] as {code: number}).code).toBe(
      AppBridgeErrorCode.PayloadRejected,
    );
    expect(host.actions).toEqual([]);
    expect(denials().map(event => event.type === 'denied' && [event.reason, event.code])).toEqual([
      ['payload', AppBridgeErrorCode.PayloadRejected],
      ['payload', AppBridgeErrorCode.PayloadRejected],
    ]);
  });

  it('measures proxy ready to ui/rendered, and reports errors, logs and resizes', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const resizes: number[] = [];
    bridge.dispose();
    bridge = createBridge(height => resizes.push(height));
    bridge.start();

    clock = 1000;
    transport.fromApp({type: 'a2ui_sandbox_proxy_ready'});
    clock = 1180;
    transport.fromApp({
      jsonrpc: '2.0',
      method: 'ui/rendered',
      params: {timings: {rendered: 83, transpileMs: 4}},
    });
    transport.fromApp({
      jsonrpc: '2.0',
      method: 'ui/error',
      params: {phase: 'compile', message: 'Unexpected token', line: 3},
    });
    transport.fromApp({
      jsonrpc: '2.0',
      method: 'ui/error',
      params: {
        phase: 'csp',
        message: 'blocked',
        blockedUri: 'https://api.example/',
        directive: 'connect-src',
      },
    });
    transport.fromApp({jsonrpc: '2.0', method: 'ui/log', params: {level: 'info', args: ['hi']}});
    transport.fromApp({jsonrpc: '2.0', method: 'ui/resize', params: {height: 512}});

    expect(events.filter(e => e.type !== 'message')).toEqual([
      {type: 'ready', time: 1000, frameId: 'plan/app'},
      {
        type: 'rendered',
        timings: {rendered: 83, transpileMs: 4},
        frameReadyToRenderedMs: 180,
        frameId: 'plan/app',
      },
      {
        type: 'error',
        error: {phase: 'compile', message: 'Unexpected token', line: 3},
        frameId: 'plan/app',
      },
      {
        type: 'error',
        error: {
          phase: 'csp',
          message: 'blocked',
          blockedUri: 'https://api.example/',
          directive: 'connect-src',
        },
        frameId: 'plan/app',
      },
      {type: 'log', level: 'info', args: ['hi'], frameId: 'plan/app'},
    ]);
    expect(events.every(event => event.frameId === 'plan/app')).toBe(true);
    expect(resizes).toEqual([512]);
  });

  it('sends theme/changed once initialized, and stops answering after dispose', async () => {
    bridge.sendTheme(THEME);
    await initialize();
    bridge.sendTheme({colorScheme: 'dark', cssVars: {}});
    bridge.dispose();
    transport.fromApp({jsonrpc: '2.0', id: 9, method: 'data/get', params: {path: '/loan/rate'}});
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(transport.notifications('theme/changed').map(m => m['params'])).toEqual([
      {colorScheme: 'dark', cssVars: {}},
    ]);
    expect(transport.sent.some(m => m['id'] === 9)).toBe(false);
    expect(host.subscriberCount).toBe(0);
  });

  it('answers unknown methods with method not found and ignores non JSON-RPC messages', async () => {
    await initialize();
    transport.fromApp({type: 'sandbox-init'});
    transport.fromApp({jsonrpc: '2.0', method: 'ui/notifications/sandbox-proxy-ready', params: {}});
    transport.fromApp('hello');

    const unknown = await transport.request(2, 'app/eval', {});
    transport.fromApp({jsonrpc: '2.0', id: 3, method: 42});
    await new Promise(resolve => setTimeout(resolve, 0));

    expect((unknown['error'] as {code: number}).code).toBe(AppBridgeErrorCode.MethodNotFound);
    expect((transport.sent.find(m => m['id'] === 3)?.['error'] as {code: number}).code).toBe(
      AppBridgeErrorCode.InvalidRequest,
    );
  });

  it('rejects data/set without a value, rejects negative seq, and skips unchanged writes', async () => {
    await initialize(['/loan/rate']);
    const setDataSpy = vi.spyOn(host, 'setData');

    const missingVal = await transport.request(2, 'data/set', {path: '/loan/rate', seq: 1});
    const badSeq = await transport.request(3, 'data/set', {
      path: '/loan/rate',
      value: 5,
      seq: -1,
    });
    const unchanged = await transport.request(4, 'data/set', {
      path: '/loan/rate',
      value: 5,
      seq: 2,
    });

    expect((missingVal['error'] as {code: number}).code).toBe(AppBridgeErrorCode.InvalidParams);
    expect((badSeq['error'] as {code: number}).code).toBe(AppBridgeErrorCode.InvalidParams);
    expect(unchanged['result']).toEqual({seq: 2, value: 5});
    expect(setDataSpy).not.toHaveBeenCalled();
  });

  it('returns ActionFailed when host.dispatchAction rejects', async () => {
    props = {actions: ['failMe']};
    vi.spyOn(host, 'dispatchAction').mockImplementation(() => {
      throw new Error('upstream down');
    });
    await initialize();

    const response = await transport.request(2, 'action/dispatch', {name: 'failMe', context: {}});

    expect(response['error']).toEqual({
      code: AppBridgeErrorCode.ActionFailed,
      message: 'upstream down',
      data: {name: 'failMe'},
    });
  });

  it('rate-limits ui/log and ui/error notifications independently to MAX_DIAGNOSTICS_PER_SECOND', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (let i = 0; i < MAX_DIAGNOSTICS_PER_SECOND + 10; i++) {
      transport.fromApp({jsonrpc: '2.0', method: 'ui/log', params: {level: 'info', args: [i]}});
    }
    expect(events.filter(e => e.type === 'log')).toHaveLength(MAX_DIAGNOSTICS_PER_SECOND);

    // Exhausting ui/log in the same second must not suppress ui/error notifications.
    for (let i = 0; i < MAX_DIAGNOSTICS_PER_SECOND + 5; i++) {
      transport.fromApp({
        jsonrpc: '2.0',
        method: 'ui/error',
        params: {phase: 'runtime', message: `e${i}`},
      });
    }
    expect(events.filter(e => e.type === 'error')).toHaveLength(MAX_DIAGNOSTICS_PER_SECOND);

    clock += 1000;
    transport.fromApp({jsonrpc: '2.0', method: 'ui/log', params: {level: 'info', args: ['next']}});
    transport.fromApp({
      jsonrpc: '2.0',
      method: 'ui/error',
      params: {phase: 'runtime', message: 'next'},
    });
    expect(events.filter(e => e.type === 'log')).toHaveLength(MAX_DIAGNOSTICS_PER_SECOND + 1);
    expect(events.filter(e => e.type === 'error')).toHaveLength(MAX_DIAGNOSTICS_PER_SECOND + 1);
  });

  it('suppresses replies for in-flight async requests settling after dispose', async () => {
    props = {functions: ['slowOk', 'slowFail']};
    let resolveOk!: (value: unknown) => void;
    let rejectFail!: (error: Error) => void;
    host.functions.set(
      'slowOk',
      () =>
        new Promise(resolve => {
          resolveOk = resolve;
        }),
    );
    host.functions.set(
      'slowFail',
      () =>
        new Promise((_resolve, reject) => {
          rejectFail = reject;
        }),
    );
    await initialize();

    transport.fromApp({jsonrpc: '2.0', id: 2, method: 'function/call', params: {name: 'slowOk'}});
    transport.fromApp({jsonrpc: '2.0', id: 3, method: 'function/call', params: {name: 'slowFail'}});
    await new Promise(resolve => setTimeout(resolve, 0));

    const sentBeforeDispose = transport.sent.length;
    bridge.dispose();
    resolveOk('late result');
    rejectFail(new Error('late error'));
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(transport.sent).toHaveLength(sentBeforeDispose);
  });

  it('resets subscriptions and in-flight requests on proxy ready or valid re-initialize', async () => {
    props = {dataPaths: ['/loan'], functions: ['slow']};
    let resolveSlow!: (value: unknown) => void;
    host.functions.set(
      'slow',
      () =>
        new Promise(resolve => {
          resolveSlow = resolve;
        }),
    );
    await initialize(['/loan/rate']);
    expect(host.subscriberCount).toBe(1);

    // Start an in-flight request with id 2, then reload via a new app/initialize.
    transport.fromApp({jsonrpc: '2.0', id: 2, method: 'function/call', params: {name: 'slow'}});
    await new Promise(resolve => setTimeout(resolve, 0));

    const reinit = await transport.request(10, APP_INITIALIZE_METHOD, {
      protocolVersion: BRIDGE_PROTOCOL_VERSION,
      paths: ['/loan/principal'],
    });
    expect(reinit['result']).toMatchObject({dataSnapshot: {'/loan/principal': 250000}});
    expect(host.subscriberCount).toBe(1);

    // Resolving the pre-reload request must not emit a reply for id 2.
    resolveSlow('stale');
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(transport.sent.some(m => m['id'] === 2)).toBe(false);

    // A malformed re-initialize must not tear down the active session.
    const badReinit = await transport.request(11, APP_INITIALIZE_METHOD, {protocolVersion: '99'});
    expect((badReinit['error'] as {code: number}).code).toBe(AppBridgeErrorCode.InvalidParams);
    expect(host.subscriberCount).toBe(1);

    // Proxy ready resets the session and drops subscriptions.
    transport.fromApp({type: 'a2ui_sandbox_proxy_ready'});
    expect(host.subscriberCount).toBe(0);
    const afterProxyReady = await transport.request(12, 'data/get', {path: '/loan/principal'});
    expect((afterProxyReady['error'] as {code: number}).code).toBe(
      AppBridgeErrorCode.NotInitialized,
    );
  });

  it('refreshes entry.last on data/get and data/subscribe after temporary dataPaths revocation', async () => {
    props = {dataPaths: ['/loan']};
    await initialize(['/loan/rate', '/loan/principal']);

    props = {dataPaths: []};
    host.setData('/loan/rate', 7);
    host.setData('/loan/principal', 300000);
    expect(transport.notifications('data/changed')).toEqual([]);

    props = {dataPaths: ['/loan']};
    const got = await transport.request(2, 'data/get', {path: '/loan/rate'});
    const sub = await transport.request(3, 'data/subscribe', {path: '/loan/principal'});
    expect(got['result']).toEqual({value: 7});
    expect(sub['result']).toEqual({value: 300000});

    // Returning to the original values must now be pushed because entry.last was refreshed.
    host.setData('/loan/rate', 5);
    host.setData('/loan/principal', 250000);
    expect(transport.notifications('data/changed').map(m => m['params'])).toEqual([
      {path: '/loan/rate', value: 5},
      {path: '/loan/principal', value: 250000},
    ]);
  });

  it('caps active subscriptions per session at MAX_SUBSCRIPTIONS and cleans up on initialize failure', async () => {
    props = {dataPaths: ['/items']};
    const tooMany = Array.from({length: MAX_SUBSCRIPTIONS + 1}, (_, i) => `/items/p${i}`);
    const failedInit = await initialize(tooMany);
    expect((failedInit['error'] as {code: number}).code).toBe(AppBridgeErrorCode.PayloadRejected);
    expect(host.subscriberCount).toBe(0);

    await initialize();
    for (let i = 0; i < MAX_SUBSCRIPTIONS; i++) {
      const res = await transport.request(100 + i, 'data/subscribe', {path: `/items/p${i}`});
      expect(res['error']).toBeUndefined();
    }
    expect(host.subscriberCount).toBe(MAX_SUBSCRIPTIONS);

    // Re-subscribing an existing path still succeeds at the cap.
    const dup = await transport.request(1000, 'data/subscribe', {path: '/items/p0'});
    expect(dup['error']).toBeUndefined();
    expect(host.subscriberCount).toBe(MAX_SUBSCRIPTIONS);

    // Adding one more distinct path fails with PayloadRejected.
    const overflow = await transport.request(1001, 'data/subscribe', {path: '/items/overflow'});
    expect((overflow['error'] as {code: number}).code).toBe(AppBridgeErrorCode.PayloadRejected);

    // Unsubscribing frees a slot for a new subscription.
    await transport.request(1002, 'data/unsubscribe', {path: '/items/p0'});
    const replacement = await transport.request(1003, 'data/subscribe', {path: '/items/overflow'});
    expect(replacement['error']).toBeUndefined();
  });

  it('rejects non-JSON structured-clone values in requests and notifications', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await initialize();

    const nonJsonPayloads = [
      new ArrayBuffer(16),
      new Blob(['hello']),
      new Map([['a', 1]]),
      new Set([1]),
      new Date(0),
      Number.NaN,
      [undefined],
      new Array(2),
    ];
    for (let i = 0; i < nonJsonPayloads.length; i++) {
      const res = await transport.request(20 + i, 'data/set', {
        path: '/loan/rate',
        value: nonJsonPayloads[i],
        seq: i + 1,
      });
      expect((res['error'] as {code: number}).code).toBe(AppBridgeErrorCode.PayloadRejected);
    }

    transport.fromApp({
      jsonrpc: '2.0',
      method: 'ui/log',
      params: {level: 'info', args: [new Map([['k', 'v']])]},
    });
    expect(events.filter(e => e.type === 'log')).toEqual([]);
    expect(denials()).toHaveLength(nonJsonPayloads.length + 1);
  });

  it('supports duplicate data/subscribe, omitted or zero seq, value: null, and forbidden paths in initialize', async () => {
    props = {dataPaths: ['/loan']};
    const init = await initialize(['/loan/rate', '/loan/__proto__/x']);
    expect(init['result']).toMatchObject({
      dataSnapshot: {'/loan/rate': 5},
      deniedPaths: ['/loan/__proto__/x'],
    });
    expect(denials()).toEqual([
      expect.objectContaining({
        reason: 'payload',
        method: APP_INITIALIZE_METHOD,
        target: '/loan/__proto__/x',
        code: AppBridgeErrorCode.InvalidParams,
      }),
    ]);

    await transport.request(2, 'data/subscribe', {path: '/loan/rate'});
    await transport.request(3, 'data/subscribe', {path: '/loan/rate'});
    expect(host.subscriberCount).toBe(1);

    const omittedSeq = await transport.request(4, 'data/set', {path: '/loan/rate', value: 6});
    const zeroSeq = await transport.request(5, 'data/set', {path: '/loan/rate', value: 7, seq: 0});
    const nullWrite = await transport.request(6, 'data/set', {
      path: '/loan/rate',
      value: null,
      seq: 1,
    });
    expect(omittedSeq['result']).toEqual({seq: 0, value: 6});
    expect(zeroSeq['result']).toEqual({seq: 0, value: 7});
    expect(nullWrite['result']).toEqual({seq: 1, value: null});
    expect(host.getData('/loan/rate')).toBeNull();
  });

  it('drops oversized notifications silently after reporting a payload denial', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    transport.fromApp({
      jsonrpc: '2.0',
      method: 'ui/log',
      params: {level: 'info', args: ['x'.repeat(70 * 1024)]},
    });

    expect(transport.sent).toEqual([]);
    expect(denials()).toEqual([
      expect.objectContaining({
        reason: 'payload',
        method: 'ui/log',
        code: AppBridgeErrorCode.PayloadRejected,
      }),
    ]);
  });

  it('completes a full handshake and two-way data sync with BridgeClient and DataStore', async () => {
    const clientEvents = new EventTarget();
    let deliverToHost: ((message: unknown) => void) | null = null;
    const peer = {
      postMessage: (message: unknown) => {
        setTimeout(() => deliverToHost?.(structuredClone(message)), 0);
      },
    };
    const hostTransport: AppBridgeTransport = {
      send: message => {
        setTimeout(() => {
          const event = new Event('message');
          Object.defineProperty(event, 'data', {value: structuredClone(message)});
          Object.defineProperty(event, 'source', {value: peer});
          clientEvents.dispatchEvent(event);
        }, 0);
      },
      listen: handler => {
        deliverToHost = handler;
        return () => {
          deliverToHost = null;
        };
      },
    };

    const e2eHost = new FakeFrameHost({loan: {rate: 5}});
    const e2eBridge = new AppBridge({
      transport: hostTransport,
      host: e2eHost,
      getProps: () => ({dataPaths: ['/loan']}),
      getTheme: () => THEME,
      getContainerSize: () => ({width: 500, height: 300}),
    });
    e2eBridge.start();

    const client = new BridgeClient(
      peer,
      clientEvents as unknown as {
        addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
        removeEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
      },
    );
    cleanups.push(() => {
      client.dispose();
      e2eBridge.dispose();
    });

    const store = new DataStore({
      get: path => client.request('data/get', {path}),
      set: (path, value, seq) =>
        client.request<{seq: number; value?: unknown}>('data/set', {path, value, seq}),
      subscribe: path => client.request('data/subscribe', {path}),
    });
    client.onNotification('data/changed', params => {
      const path = params['path'];
      if (typeof path === 'string') {
        store.applyRemote(path, Object.hasOwn(params, 'value'), params['value']);
      }
    });

    const init = await client.request<{dataSnapshot: Record<string, unknown>}>(
      APP_INITIALIZE_METHOD,
      {protocolVersion: BRIDGE_PROTOCOL_VERSION, runtimeVersion: '0.1.0', paths: ['/loan/rate']},
    );
    store.seed(init.dataSnapshot, ['/loan/rate']);
    expect(store.get('/loan/rate')).toBe(5);

    await store.write('/loan/rate', 6.25);
    expect(e2eHost.getData('/loan/rate')).toBe(6.25);

    const remoteUpdated = new Promise<void>(resolve => {
      const unwatch = store.watch('/loan/rate', () => {
        unwatch();
        resolve();
      });
    });
    e2eHost.setData('/loan/rate', 7.5);
    await remoteUpdated;
    expect(store.get('/loan/rate')).toBe(7.5);
  });

  it('does not echo non-finite request ids in payload rejection errors', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    transport.fromApp({jsonrpc: '2.0', id: Number.NaN, method: 'data/get', params: {}});
    transport.fromApp({
      jsonrpc: '2.0',
      id: Number.POSITIVE_INFINITY,
      method: 'data/get',
      params: {},
    });

    expect(transport.sent).toEqual([]);
    expect(denials()).toHaveLength(2);
  });

  it('rejects non-object params on requests and drops them on notifications', async () => {
    await initialize();
    transport.sent.length = 0;

    transport.fromApp({jsonrpc: '2.0', id: 50, method: 'data/get', params: ['/loan/rate']});
    transport.fromApp({jsonrpc: '2.0', id: 51, method: 'data/get', params: 'bad'});
    transport.fromApp({jsonrpc: '2.0', method: 'ui/error', params: 'bad'});
    transport.fromApp({jsonrpc: '2.0', method: 'ui/log', params: [1, 2]});

    expect(transport.sent).toEqual([
      {
        jsonrpc: '2.0',
        id: 50,
        error: {
          code: AppBridgeErrorCode.InvalidParams,
          message: 'JSON-RPC params must be an object.',
        },
      },
      {
        jsonrpc: '2.0',
        id: 51,
        error: {
          code: AppBridgeErrorCode.InvalidParams,
          message: 'JSON-RPC params must be an object.',
        },
      },
    ]);
    expect(events.filter(e => e.type === 'error' || e.type === 'log')).toEqual([]);
  });

  it('supersedes back-to-back synchronous app/initialize requests', async () => {
    props = {dataPaths: ['/loan']};
    transport.fromApp({
      jsonrpc: '2.0',
      id: 1,
      method: APP_INITIALIZE_METHOD,
      params: {protocolVersion: BRIDGE_PROTOCOL_VERSION, paths: ['/loan/rate']},
    });
    transport.fromApp({
      jsonrpc: '2.0',
      id: 2,
      method: APP_INITIALIZE_METHOD,
      params: {protocolVersion: BRIDGE_PROTOCOL_VERSION, paths: ['/loan/term']},
    });
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(transport.sent.map(message => message['id'])).toEqual([2]);
    expect(host.subscriberCount).toBe(1);
  });

  it('deduplicates initialize paths and keeps an active session intact on over-limit re-initialize', async () => {
    props = {dataPaths: ['/loan', '/items']};
    const init = await initialize(['/loan/rate', '/loan/rate', '/secret', '/secret']);
    expect(init['result']).toMatchObject({
      dataSnapshot: {'/loan/rate': 5},
      deniedPaths: ['/secret'],
    });
    expect(denials()).toHaveLength(1);
    expect(host.subscriberCount).toBe(1);

    const tooMany = Array.from({length: MAX_SUBSCRIPTIONS + 1}, (_, i) => `/items/p${i}`);
    const rejected = await transport.request(2, APP_INITIALIZE_METHOD, {
      protocolVersion: BRIDGE_PROTOCOL_VERSION,
      paths: tooMany,
    });
    expect((rejected['error'] as {code: number}).code).toBe(AppBridgeErrorCode.PayloadRejected);
    expect(host.subscriberCount).toBe(1);

    const stillAlive = await transport.request(3, 'data/get', {path: '/loan/rate'});
    expect(stillAlive['result']).toEqual({value: 5});
  });

  it('sanitizes unexpected internal error messages and rolls back initialize if getTheme throws', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const localHost = new FakeFrameHost({loan: {rate: 5}});
    const localTransport = new MemoryTransport();
    const failingBridge = new AppBridge({
      transport: localTransport,
      host: localHost,
      getProps: () => ({dataPaths: ['/loan']}),
      getTheme: () => {
        throw new Error('secret-internal-url://db');
      },
      getContainerSize: () => ({width: 400, height: 200}),
    });
    failingBridge.start();
    cleanups.push(() => failingBridge.dispose());

    const initReply = await localTransport.request(1, APP_INITIALIZE_METHOD, {
      protocolVersion: BRIDGE_PROTOCOL_VERSION,
      paths: ['/loan/rate'],
    });
    expect(initReply['error']).toEqual({
      code: AppBridgeErrorCode.InternalError,
      message: 'Internal host error.',
    });
    expect(localHost.subscriberCount).toBe(0);

    const followUp = await localTransport.request(2, 'data/get', {path: '/loan/rate'});
    expect((followUp['error'] as {code: number}).code).toBe(AppBridgeErrorCode.NotInitialized);
  });

  it('caps concurrent in-flight function/call requests per session', async () => {
    props = {functions: ['slow']};
    const resolvers: Array<(value: unknown) => void> = [];
    vi.spyOn(host, 'invokeFunction').mockImplementation(
      () =>
        new Promise(resolve => {
          resolvers.push(resolve);
        }),
    );
    await initialize();

    const pending: Array<Promise<Record<string, unknown>>> = [];
    for (let i = 0; i < MAX_IN_FLIGHT_FUNCTION_CALLS; i++) {
      pending.push(transport.request(100 + i, 'function/call', {name: 'slow', args: {}}));
    }
    const overflow = await transport.request(999, 'function/call', {name: 'slow', args: {}});
    expect((overflow['error'] as {code: number}).code).toBe(AppBridgeErrorCode.TooManyRequests);
    expect(denials()).toContainEqual(
      expect.objectContaining({
        reason: 'rateLimit',
        method: 'function/call',
        target: 'slow',
        code: AppBridgeErrorCode.TooManyRequests,
      }),
    );

    resolvers.shift()?.('done');
    await pending.shift();
    const afterSlotFreed = transport.request(1000, 'function/call', {name: 'slow', args: {}});
    await Promise.resolve();
    while (resolvers.length > 0) {
      resolvers.shift()?.('ok');
    }
    await Promise.all([...pending, afterSlotFreed]);
    expect((await afterSlotFreed)['result']).toEqual({value: 'ok'});
  });
});

describe('createFrameTransport', () => {
  const SANDBOX_ORIGIN = 'https://sandbox.example';
  let frame: HTMLIFrameElement;

  beforeEach(() => {
    frame = document.createElement('iframe');
    document.body.appendChild(frame);
  });

  afterEach(() => {
    frame.remove();
    vi.restoreAllMocks();
  });

  it('posts only to sandboxOrigin and accepts messages only from that frame and origin', () => {
    const postMessage = vi.spyOn(frame.contentWindow!, 'postMessage').mockImplementation(() => {});
    const target = new EventTarget();
    const frameTransport = createFrameTransport(frame, SANDBOX_ORIGIN, target);
    const seen: unknown[] = [];
    const stop = frameTransport.listen(message => seen.push(message));

    frameTransport.send({jsonrpc: '2.0', id: 1, result: {}});
    expect(postMessage).toHaveBeenCalledWith({jsonrpc: '2.0', id: 1, result: {}}, SANDBOX_ORIGIN);

    target.dispatchEvent(
      new MessageEvent('message', {
        data: {ok: false},
        origin: 'https://evil.example',
        source: frame.contentWindow,
      }),
    );
    target.dispatchEvent(
      new MessageEvent('message', {data: {ok: false}, origin: SANDBOX_ORIGIN, source: window}),
    );
    target.dispatchEvent(
      new MessageEvent('message', {
        data: {ok: true},
        origin: SANDBOX_ORIGIN,
        source: frame.contentWindow,
      }),
    );
    stop();
    target.dispatchEvent(
      new MessageEvent('message', {
        data: {afterStop: true},
        origin: SANDBOX_ORIGIN,
        source: frame.contentWindow,
      }),
    );

    expect(seen).toEqual([{ok: true}]);
  });
});
