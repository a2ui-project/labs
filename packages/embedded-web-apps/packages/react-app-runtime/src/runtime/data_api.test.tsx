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

import {act, cleanup, render, screen} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';

import {BridgeError, BridgeErrorCode, applyTheme, type Theme} from '@a2ui-labs/app-bridge/client';

import {
  callFunction,
  dispatchAction,
  getData,
  setData,
  subscribe,
  useData,
  useFunction,
  useTheme,
} from './data_api.js';
import {RuntimeSession, getSession, setSession} from './session.js';
import {FakeHost, flush} from './testing/fake_host.js';

function connect(host: FakeHost, snapshot: Record<string, unknown> = {}): RuntimeSession {
  const session = new RuntimeSession(host.createClient());
  session.store.seed(snapshot, Object.keys(snapshot));
  setSession(session);
  return session;
}

describe('a2ui data API', () => {
  let host: FakeHost;

  beforeEach(() => {
    host = new FakeHost();
    host.handlers.set('data/set', params => ({
      result: {seq: params['seq'] as number, value: params['value'] as never},
    }));
    host.handlers.set('data/subscribe', () => ({result: {}}));
    applyTheme({});
  });

  afterEach(() => {
    cleanup();
    setSession(null);
    applyTheme({});
  });

  it('getSession throws NotInitialized BridgeError before the runtime starts', () => {
    expect(() => getSession()).toThrow(BridgeError);
    try {
      getSession();
    } catch (error) {
      expect((error as BridgeError).code).toBe(BridgeErrorCode.NotInitialized);
    }
  });

  it('useData renders the snapshot on the first render and follows host changes including deletion', async () => {
    connect(host, {'/loan/rate': 5});
    function App() {
      const [rate] = useData<number>('/loan/rate', 1);
      return <p>rate {rate}</p>;
    }

    render(<App />);
    expect(screen.getByText('rate 5')).toBeTruthy();

    act(() => host.notify('data/changed', {path: '/loan/rate', value: 7}));
    expect(screen.getByText('rate 7')).toBeTruthy();

    // Omitting `value` clears the path, falling back to the fallback.
    act(() => host.notify('data/changed', {path: '/loan/rate'}));
    expect(screen.getByText('rate 1')).toBeTruthy();
    expect(host.requests('data/subscribe')).toEqual([]);
  });

  it('useData returns the fallback while the path is empty, and subscribes to unknown paths', async () => {
    connect(host);
    host.handlers.set('data/subscribe', () => ({result: {value: 'Ada'}}));
    function App() {
      const [name] = useData<string>('/user/name', 'nobody');
      return <p>hello {name}</p>;
    }

    render(<App />);
    expect(screen.getByText('hello nobody')).toBeTruthy();
    await act(flush);

    expect(screen.getByText('hello Ada')).toBeTruthy();
    expect(host.requests('data/subscribe').map(r => r.params)).toEqual([{path: '/user/name'}]);
  });

  it('reports ui/error when a data/subscribe request is refused', async () => {
    connect(host);
    host.handlers.set('data/subscribe', () => ({
      error: {code: -32011, message: 'Path /secret is not allowed'},
    }));
    const stop = subscribe('/secret', () => {});
    await flush();
    stop();

    expect(host.received.filter(m => m.method === 'ui/error').map(m => m.params)).toEqual([
      {
        phase: 'bridge',
        message: 'Subscribing to /secret failed: Path /secret is not allowed',
        stack: expect.any(String),
      },
    ]);
  });

  it('the useData setter updates at once and writes to the host, with updater functions', async () => {
    connect(host, {'/count': 1});
    let increment: () => void = () => {};
    function App() {
      const [count, setCount] = useData<number>('/count', 0);
      increment = () => setCount(previous => previous + 1);
      return <p>count {count}</p>;
    }

    render(<App />);
    act(() => increment());
    act(() => increment());

    expect(screen.getByText('count 3')).toBeTruthy();
    expect(host.requests('data/set').map(r => r.params)).toEqual([
      {path: '/count', value: 2, seq: 1},
      {path: '/count', value: 3, seq: 2},
    ]);
    await act(flush);
    expect(screen.getByText('count 3')).toBeTruthy();
  });

  it('rolls back optimistic useData write and reports ui/error when data/set fails', async () => {
    connect(host, {'/count': 1});
    host.handlers.set('data/set', () => ({
      error: {code: -32011, message: 'Path /count is not allowed'},
    }));
    host.handlers.set('data/get', () => ({result: {value: 1}}));

    let write: (next: number) => void = () => {};
    function App() {
      const [count, setCount] = useData<number>('/count', 0);
      write = setCount;
      return <p>count {count}</p>;
    }

    render(<App />);
    act(() => write(99));
    expect(screen.getByText('count 99')).toBeTruthy();

    await act(flush);
    await act(flush);

    expect(screen.getByText('count 1')).toBeTruthy();
    expect(host.received.filter(m => m.method === 'ui/error').map(m => m.params)).toEqual([
      {
        phase: 'bridge',
        message: 'Writing /count failed: Path /count is not allowed',
        stack: expect.any(String),
      },
    ]);
  });

  it('getData reads a path from the host and reports ui/error on failure', async () => {
    connect(host);
    host.handlers.set('data/get', params => {
      if (params['path'] === '/loan/rate') {
        return {result: {value: 6.5}};
      }
      if (params['path'] === '/secret') {
        return {error: {code: -32011, message: 'Path /secret is not allowed'}};
      }
      return {result: {}};
    });

    await expect(getData<number>('/loan/rate')).resolves.toBe(6.5);
    await expect(getData<number>('/missing')).resolves.toBeUndefined();
    await expect(getData<number>('/secret')).rejects.toThrow('Path /secret is not allowed');

    expect(host.received.filter(m => m.method === 'ui/error').map(m => m.params)).toEqual([
      {
        phase: 'bridge',
        message: 'Reading /secret failed: Path /secret is not allowed',
        stack: expect.any(String),
      },
    ]);
  });

  it('setData resolves after the ack; subscribe reports the current value and changes and cleans up on throw', async () => {
    connect(host, {'/a': 1});
    const seen: unknown[] = [];
    const stop = subscribe<number>('/a', value => seen.push(value));

    await setData('/a', 2);
    host.notify('data/changed', {path: '/a', value: 3});
    stop();
    host.notify('data/changed', {path: '/a', value: 4});

    expect(seen).toEqual([1, 2, 3]);

    // If initial synchronous onChange throws, the subscription is cleaned up automatically.
    let calls = 0;
    expect(() =>
      subscribe<number>('/a', () => {
        calls++;
        throw new Error('boom');
      }),
    ).toThrow('boom');
    host.notify('data/changed', {path: '/a', value: 5});
    expect(calls).toBe(1);
  });

  it('callFunction resolves with the value, rejects non-JSON args, supports timeoutMs, and reports ui/error', async () => {
    connect(host);
    host.handlers.set('function/call', params => {
      if (params['name'] === 'formatCurrency') {
        return {result: {value: `$${(params['args'] as {value: number}).value}`}};
      }
      if (params['name'] === 'slow') {
        return null;
      }
      return {error: {code: -32012, message: 'Function nope is not allowed'}};
    });

    await expect(callFunction('formatCurrency', {value: 12})).resolves.toBe('$12');
    await expect(callFunction('nope')).rejects.toThrow('Function nope is not allowed');
    await expect(
      callFunction('formatCurrency', {when: new Date() as unknown as string}),
    ).rejects.toThrow(TypeError);
    await expect(callFunction('slow', {}, {timeoutMs: 25})).rejects.toThrow(
      /did not answer function\/call within 25 ms/,
    );

    const errors = host.received.filter(m => m.method === 'ui/error').map(m => m.params);
    expect(errors).toHaveLength(3);
    expect(errors[0]).toEqual({
      phase: 'bridge',
      message: 'Function nope failed: Function nope is not allowed',
      stack: expect.any(String),
    });
    expect(errors[1]?.['message']).toContain('Arguments of formatCurrency must be JSON');
    expect(errors[2]?.['message']).toContain('Function slow failed:');
  });

  it('useFunction keeps only the latest answer when an older one arrives late', async () => {
    connect(host);
    host.holdReplies = true;
    host.handlers.set('function/call', params => ({
      result: {value: `minutes for ${JSON.stringify(params['args'])}`},
    }));
    let setStops: (stops: string[]) => void = () => {};
    function Planner() {
      const [stops, set] = useData<string[]>('/trip/stops', ['a', 'b']);
      setStops = set;
      const {data, loading} = useFunction<string>('estimateTravelTime', {stops});
      return <p>{loading ? 'loading' : data}</p>;
    }
    host.handlers.set('data/set', params => ({
      result: {seq: params['seq'] as number, value: params['value'] as never},
    }));

    render(<Planner />);
    act(() => setStops(['b', 'a']));
    expect(screen.getByText('loading')).toBeTruthy();
    // Replies in arrival order: the subscribe, the first estimate, the write, the second estimate.
    const calls = host.requests('function/call');
    expect(calls.map(c => c.params?.['args'])).toEqual([{stops: ['a', 'b']}, {stops: ['b', 'a']}]);

    // Answer the newest estimate first, then the stale one.
    await act(async () => {
      host.releaseReplies([3, 2, 1, 0]);
      await flush();
    });

    expect(screen.getByText('minutes for {"stops":["b","a"]}')).toBeTruthy();
  });

  it('useFunction surfaces errors, supports refresh(), and cancels when args become null', async () => {
    connect(host);
    let attempt = 0;
    host.handlers.set('function/call', () => {
      attempt++;
      if (attempt === 1) {
        return {error: {code: -32010, message: 'Temporary failure'}};
      }
      return {result: {value: `ok-${attempt}`}};
    });

    let triggerRefresh: () => void = () => {};
    function App({enabled}: {enabled: boolean}) {
      const {data, loading, error, refresh} = useFunction<string>(
        'querySales',
        enabled ? {q: 'all'} : null,
      );
      triggerRefresh = refresh;
      if (loading) {
        return <p>loading</p>;
      }
      if (error) {
        return <p>err:{error.message}</p>;
      }
      return <p>data:{String(data)}</p>;
    }

    const {rerender} = render(<App enabled={true} />);
    await act(flush);
    expect(screen.getByText('err:Temporary failure')).toBeTruthy();

    act(() => triggerRefresh());
    expect(screen.getByText('loading')).toBeTruthy();
    await act(flush);
    expect(screen.getByText('data:ok-2')).toBeTruthy();

    // Switching args to null while a call is in flight ignores the stale response.
    host.holdReplies = true;
    act(() => triggerRefresh());
    rerender(<App enabled={false} />);
    await act(async () => {
      host.releaseReplies();
      await flush();
    });
    expect(screen.getByText('data:ok-2')).toBeTruthy();
  });

  it('useFunction skips the call when args are null', async () => {
    connect(host);
    function App() {
      const {loading, data} = useFunction('querySales', null);
      return <p>{loading ? 'loading' : `idle ${String(data)}`}</p>;
    }

    render(<App />);
    await act(flush);

    expect(screen.getByText('idle undefined')).toBeTruthy();
    expect(host.requests('function/call')).toEqual([]);
  });

  it('useFunction rejects non-finite numbers and non-JSON args and recovers on valid args', async () => {
    connect(host);
    host.handlers.set('function/call', params => ({
      result: {value: `ok:${JSON.stringify(params['args'])}`},
    }));

    function App({args}: {args: {[key: string]: unknown}}) {
      const {data, loading, error} = useFunction<string>('compute', args as {[key: string]: never});
      if (loading) {
        return <p>loading</p>;
      }
      if (error) {
        return <p>err:{error.message}</p>;
      }
      return <p>data:{String(data)}</p>;
    }

    const {rerender} = render(<App args={{value: Number.NaN}} />);
    await act(flush);
    expect(screen.getByText(/err:Arguments of compute must be JSON.*\/value is NaN/)).toBeTruthy();
    expect(host.requests('function/call')).toEqual([]);

    // Switching from NaN to null has the same JSON.stringify output, yet must re-run and succeed.
    rerender(<App args={{value: null}} />);
    await act(flush);
    expect(screen.getByText('data:ok:{"value":null}')).toBeTruthy();
    expect(host.requests('function/call').map(r => r.params?.['args'])).toEqual([{value: null}]);

    // Switching back from null to Infinity must reject instead of keeping the prior result.
    rerender(<App args={{value: Number.POSITIVE_INFINITY}} />);
    await act(flush);
    expect(
      screen.getByText(/err:Arguments of compute must be JSON.*\/value is Infinity/),
    ).toBeTruthy();

    // Non-JSON objects (like Date) and circular references reject cleanly without crashing render.
    rerender(<App args={{when: new Date('2026-01-01T00:00:00Z')}} />);
    await act(flush);
    expect(
      screen.getByText(/err:Arguments of compute must be JSON.*\/when is a Date/),
    ).toBeTruthy();

    const circular: Record<string, unknown> = {};
    circular['self'] = circular;
    rerender(<App args={circular} />);
    await act(flush);
    expect(
      screen.getByText(/err:Arguments of compute must be JSON.*\/self is a circular reference/),
    ).toBeTruthy();
    expect(host.requests('function/call')).toHaveLength(1);
    expect(host.received.filter(m => m.method === 'ui/error')).toHaveLength(4);
  });

  it('dispatchAction sends action/dispatch, validates JSON context, and reports ui/error on failure', async () => {
    connect(host);
    host.handlers.set('action/dispatch', params =>
      params['name'] === 'confirmItinerary'
        ? {result: {}}
        : {error: {code: -32015, message: 'Action needs a user gesture'}},
    );

    await dispatchAction('confirmItinerary', {stops: ['a']});
    expect(host.requests('action/dispatch').map(r => r.params)).toEqual([
      {name: 'confirmItinerary', context: {stops: ['a']}},
    ]);

    await expect(dispatchAction('blocked')).rejects.toThrow('Action needs a user gesture');
    await expect(
      dispatchAction('confirmItinerary', {when: new Date() as unknown as string}),
    ).rejects.toThrow(TypeError);

    const errors = host.received.filter(m => m.method === 'ui/error').map(m => m.params);
    expect(errors).toHaveLength(2);
    expect(errors[0]?.['message']).toBe('Action blocked failed: Action needs a user gesture');
    expect(errors[1]?.['message']).toContain('Context of confirmItinerary must be JSON');
  });

  it('useTheme returns a stable snapshot per version and a fresh object when applyTheme runs', () => {
    const seen: Theme[] = [];
    function App({tick}: {tick: number}) {
      const current = useTheme();
      seen.push(current);
      return (
        <p>
          {tick} {current.colorScheme} {current.colors.primary}
        </p>
      );
    }

    const {rerender} = render(<App tick={1} />);
    expect(screen.getByText('1 light #1a73e8')).toBeTruthy();

    rerender(<App tick={2} />);
    expect(seen[0]).toBe(seen[1]);

    act(() => {
      applyTheme({colorScheme: 'dark', cssVars: {'--a2ui-color-primary': '#0f9d58'}});
    });
    expect(screen.getByText('2 dark #0f9d58')).toBeTruthy();
    expect(seen[seen.length - 1]).not.toBe(seen[1]);
    expect(seen[1].colorScheme).toBe('light');
    expect(seen[seen.length - 1].colorScheme).toBe('dark');
  });
});
