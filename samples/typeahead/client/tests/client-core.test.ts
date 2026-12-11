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

import {basicCatalog, type A2uiSurface} from '@a2ui/lit/v0_9';
import * as v0_9 from '@a2ui/web_core/v0_9';
import {basicCatalog as v1BasicCatalog} from '@a2ui/web_core/v1_0';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

import {ApiError, TypeaheadApiClient} from '../src/api-client.js';
import {OutboundRpcController, typeaheadRpcCatalog, type RpcErrorInfo} from '../src/rpc-catalog.js';
import {typeaheadThemeCss, typeaheadThemeSheet} from '../src/theme.js';
import '../src/trace-panel.js';
import type {DecisionTracePanel} from '../src/trace-panel.js';
import {
  AGENDA_PREDICATE_NAME,
  RPC_CATALOG_ID,
  SURFACE_ID,
  type A2uiMessage,
  type DecisionRow,
  type FallbackRequest,
  type FallbackResponse,
  type HealthResponse,
  type RpcFunctionResponse,
  type TypeaheadRequest,
  type TypeaheadResponse,
  type ValidationTrace,
} from '../src/types.js';

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return {promise, resolve, reject};
}

/** Runs every pending microtask, and the timers that are due, under fake timers. */
async function flush(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {'Content-Type': 'application/json'},
  });
}

interface RecordedRequest {
  url: string;
  init: RequestInit;
  /** The parsed JSON request body, or `undefined` for a request without one. */
  body: unknown;
  respond: (body: unknown, status?: number) => void;
  fail: (reason: unknown) => void;
}

/**
 * A `fetch` stand-in whose responses are settled by the test.
 *
 * Like the real `fetch`, it rejects with an `AbortError` when the request's
 * signal aborts.
 */
function createFetchHarness() {
  const requests: RecordedRequest[] = [];
  const fetchImpl = vi.fn<typeof fetch>((input, init = {}) => {
    const pending = deferred<Response>();
    init.signal?.addEventListener('abort', () => {
      pending.reject(new DOMException('The operation was aborted.', 'AbortError'));
    });
    requests.push({
      url: String(input),
      init,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
      // A stub is used instead of a real Response so that the body is read in
      // microtasks, which fake timers can flush deterministically.
      respond: (body, status = 200) =>
        pending.resolve({
          ok: status >= 200 && status < 300,
          status,
          json: () => Promise.resolve(body),
        } as Response),
      fail: reason => pending.reject(reason),
    });
    return pending.promise;
  });
  return {fetchImpl, requests};
}

const MODEL = {backend: 'standin', modelId: 'rule-standin', isStandin: true};

function typeaheadResponse(who: string): TypeaheadResponse {
  return {
    messages: [
      {version: '1.0', updateDataModel: {surfaceId: SURFACE_ID, path: '/who', value: who}},
    ],
    trace: {
      rows: [],
      questionCount: 3,
      latencyMs: 12,
      routerSkipped: false,
      threshold: 0.7,
      keptComponents: [],
    },
    lock: {
      lockedTemplate: 'meeting',
      lockedPrefix: who,
      surfaceMounted: true,
      videoVisible: false,
      routerSkipped: false,
    },
    mode: 'card',
    model: MODEL,
  };
}

const JSON_POST = {
  method: 'POST',
  credentials: 'same-origin',
  headers: {'Accept': 'application/json', 'Content-Type': 'application/json'},
};

// ---------------------------------------------------------------------------
// TypeaheadApiClient
// ---------------------------------------------------------------------------

describe('TypeaheadApiClient endpoints', () => {
  it('fetches health with same-origin credentials under the base URL', async () => {
    const health: HealthResponse = {
      status: 'ok',
      model: MODEL,
      threshold: 0.7,
      geminiLiveAvailable: false,
      fallbackAvailable: true,
    };
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(health));
    const client = new TypeaheadApiClient({baseUrl: 'http://127.0.0.1:8010', fetchImpl});

    await expect(client.fetchHealth()).resolves.toEqual(health);

    expect(fetchImpl.mock.calls).toEqual([
      [
        'http://127.0.0.1:8010/api/health',
        {method: 'GET', credentials: 'same-origin', headers: {Accept: 'application/json'}},
      ],
    ]);
  });

  it('posts a typeahead turn as JSON with same-origin credentials', async () => {
    const response = typeaheadResponse('Priya');
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(response));
    const client = new TypeaheadApiClient({fetchImpl});
    const request: TypeaheadRequest = {
      text: 'Meet Priya',
      lockedTemplate: 'meeting',
      lockedPrefix: 'Meet',
      surfaceMounted: true,
    };

    await expect(client.postTypeahead(request)).resolves.toEqual(response);

    expect(fetchImpl.mock.calls).toEqual([
      ['/api/typeahead', {...JSON_POST, body: JSON.stringify(request)}],
    ]);
  });

  it('posts a function envelope to the validation endpoint', async () => {
    const response: RpcFunctionResponse = {
      messages: [{version: '1.0', agentFunctionResponse: {functionCallId: 'call-1', value: true}}],
      trace: validationTrace(true),
    };
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(response));
    const client = new TypeaheadApiClient({fetchImpl});
    const envelope = callEnvelope('call-1', 'Launch plan');

    await expect(client.postFunction(envelope)).resolves.toEqual(response);

    expect(fetchImpl.mock.calls).toEqual([
      ['/api/a2ui/function', {...JSON_POST, body: JSON.stringify(envelope)}],
    ]);
  });

  it('uses the global fetch that is current when a request is made', async () => {
    const client = new TypeaheadApiClient();
    const globalFetch = vi.fn<typeof fetch>(async () => jsonResponse(typeaheadResponse('Ana')));
    vi.stubGlobal('fetch', globalFetch);
    try {
      await expect(client.postTypeahead({text: 'Meet Ana'})).resolves.toEqual(
        typeaheadResponse('Ana'),
      );
      expect(globalFetch).toHaveBeenCalledTimes(1);
      expect(globalFetch.mock.calls[0][0]).toBe('/api/typeahead');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('throws ApiError with the status, code, and message of an error body', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse({code: 'DECISION_MODEL_ERROR', error: 'Decision backend unavailable.'}, 502),
    );
    const client = new TypeaheadApiClient({fetchImpl});

    const error = await client.postTypeahead({text: 'Meet'}).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      name: 'ApiError',
      status: 502,
      code: 'DECISION_MODEL_ERROR',
      message: 'Decision backend unavailable.',
    });
  });

  it('reads the message from a detail field and derives the code from the status', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse({detail: 'Origin not allowed.'}, 403),
    );
    const client = new TypeaheadApiClient({fetchImpl});

    const error = await client.postFunction({}).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({status: 403, code: 'HTTP_403', message: 'Origin not allowed.'});
  });

  it('throws ApiError for an error response whose body is not JSON', async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () => new Response('<html>Bad Gateway</html>', {status: 502}),
    );
    const client = new TypeaheadApiClient({fetchImpl});

    const error = await client.fetchHealth().catch((err: unknown) => err);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 502,
      code: 'HTTP_502',
      message: 'Request failed with HTTP 502.',
    });
  });
});

describe('TypeaheadApiClient.enqueueTypeahead', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function callbacks() {
    return {
      onResult: vi.fn<(res: TypeaheadResponse, seq: number) => void>(),
      onError: vi.fn<(err: unknown) => void>(),
    };
  }

  it('coalesces calls made during a request into one follow-up with the latest text', async () => {
    const {fetchImpl, requests} = createFetchHarness();
    const client = new TypeaheadApiClient({fetchImpl});
    const first = callbacks();
    const second = callbacks();
    const third = callbacks();
    const fourth = callbacks();

    client.enqueueTypeahead(() => ({text: 'M'}), first);
    await flush();
    expect(requests.map(r => r.body)).toEqual([{text: 'M'}]);

    // Three keystrokes arrive while request 1 is pending.
    client.enqueueTypeahead(() => ({text: 'Me'}), second);
    client.enqueueTypeahead(() => ({text: 'Mee'}), third);
    client.enqueueTypeahead(() => ({text: 'Meet'}), fourth);
    await flush();
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    requests[0].respond(typeaheadResponse('M'));
    await flush();

    expect(requests.map(r => r.url)).toEqual(['/api/typeahead', '/api/typeahead']);
    expect(requests.map(r => r.body)).toEqual([{text: 'M'}, {text: 'Meet'}]);
    expect(requests[1].init).toEqual({...JSON_POST, body: JSON.stringify({text: 'Meet'})});
    expect(first.onResult.mock.calls).toEqual([[typeaheadResponse('M'), 1]]);

    requests[1].respond(typeaheadResponse('Meet'));
    await flush();

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fourth.onResult.mock.calls).toEqual([[typeaheadResponse('Meet'), 2]]);
    expect(second.onResult).not.toHaveBeenCalled();
    expect(third.onResult).not.toHaveBeenCalled();
    for (const cb of [first, second, third, fourth]) {
      expect(cb.onError).not.toHaveBeenCalled();
    }
    expect(client.lastRenderedSeq).toBe(2);
  });

  it('reads the request when the follow-up starts, not when it is enqueued', async () => {
    const {fetchImpl, requests} = createFetchHarness();
    const client = new TypeaheadApiClient({fetchImpl});
    let composerText = 'Meet';
    const getLatestRequest = (): TypeaheadRequest => ({text: composerText});
    const cb = callbacks();

    client.enqueueTypeahead(getLatestRequest, cb);
    client.enqueueTypeahead(getLatestRequest, cb);
    composerText = 'Meet Priya at 3pm';
    requests[0].respond(typeaheadResponse('none'));
    await flush();

    expect(requests.map(r => r.body)).toEqual([{text: 'Meet'}, {text: 'Meet Priya at 3pm'}]);
  });

  it('starts a new request at once when the queue is idle again', async () => {
    const {fetchImpl, requests} = createFetchHarness();
    const client = new TypeaheadApiClient({fetchImpl});
    const cb = callbacks();

    client.enqueueTypeahead(() => ({text: 'a'}), cb);
    requests[0].respond(typeaheadResponse('a'));
    await flush();
    client.enqueueTypeahead(() => ({text: 'ab'}), cb);

    expect(requests.map(r => r.body)).toEqual([{text: 'a'}, {text: 'ab'}]);
    requests[1].respond(typeaheadResponse('ab'));
    await flush();
    expect(cb.onResult.mock.calls).toEqual([
      [typeaheadResponse('a'), 1],
      [typeaheadResponse('ab'), 2],
    ]);
  });

  it('drops a response that arrives after resetSequence', async () => {
    const {fetchImpl, requests} = createFetchHarness();
    const client = new TypeaheadApiClient({fetchImpl});
    const stale = callbacks();
    const fresh = callbacks();

    client.enqueueTypeahead(() => ({text: 'Meet Priya'}), stale);
    client.resetSequence();
    expect(client.lastRenderedSeq).toBe(1);
    client.enqueueTypeahead(() => ({text: 'Lunch'}), fresh);

    // The stale request still occupies the single slot until it settles.
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    requests[0].respond(typeaheadResponse('Priya'));
    await flush();

    expect(stale.onResult).not.toHaveBeenCalled();
    expect(stale.onError).not.toHaveBeenCalled();
    expect(requests.map(r => r.body)).toEqual([{text: 'Meet Priya'}, {text: 'Lunch'}]);

    requests[1].respond(typeaheadResponse('nobody'));
    await flush();

    expect(fresh.onResult.mock.calls).toEqual([[typeaheadResponse('nobody'), 2]]);
    expect(client.lastRenderedSeq).toBe(2);
  });

  it('drops a failure that arrives after resetSequence', async () => {
    const {fetchImpl, requests} = createFetchHarness();
    const client = new TypeaheadApiClient({fetchImpl});
    const stale = callbacks();

    client.enqueueTypeahead(() => ({text: 'Meet'}), stale);
    client.resetSequence();
    requests[0].fail(new TypeError('Failed to fetch'));
    await flush();

    expect(stale.onResult).not.toHaveBeenCalled();
    expect(stale.onError).not.toHaveBeenCalled();
  });

  it('never sends a follow-up that was queued before resetSequence', async () => {
    const {fetchImpl, requests} = createFetchHarness();
    const client = new TypeaheadApiClient({fetchImpl});
    const inFlight = callbacks();
    const queued = callbacks();

    client.enqueueTypeahead(() => ({text: 'Meet'}), inFlight);
    client.enqueueTypeahead(() => ({text: 'Meet Priya'}), queued);
    client.resetSequence();
    requests[0].respond(typeaheadResponse('Priya'));
    await flush();

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(inFlight.onResult).not.toHaveBeenCalled();
    expect(queued.onResult).not.toHaveBeenCalled();
    expect(queued.onError).not.toHaveBeenCalled();
  });

  it('reports a failed request and keeps serving the queue', async () => {
    const {fetchImpl, requests} = createFetchHarness();
    const client = new TypeaheadApiClient({fetchImpl});
    const failing = callbacks();
    const next = callbacks();

    client.enqueueTypeahead(() => ({text: 'Meet'}), failing);
    client.enqueueTypeahead(() => ({text: 'Meet Priya'}), next);
    requests[0].respond({code: 'DECISION_MODEL_ERROR', error: 'Backend down.'}, 502);
    await flush();

    expect(failing.onResult).not.toHaveBeenCalled();
    expect(failing.onError).toHaveBeenCalledTimes(1);
    const error = failing.onError.mock.calls[0][0];
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 502,
      code: 'DECISION_MODEL_ERROR',
      message: 'Backend down.',
    });

    expect(requests.map(r => r.body)).toEqual([{text: 'Meet'}, {text: 'Meet Priya'}]);
    requests[1].respond(typeaheadResponse('Priya'));
    await flush();
    expect(next.onResult.mock.calls).toEqual([[typeaheadResponse('Priya'), 2]]);
  });

  it('passes an exception thrown by onResult to onError', async () => {
    const {fetchImpl, requests} = createFetchHarness();
    const client = new TypeaheadApiClient({fetchImpl});
    const renderError = new Error('Invalid A2UI message.');
    const cb = callbacks();
    cb.onResult.mockImplementation(() => {
      throw renderError;
    });

    client.enqueueTypeahead(() => ({text: 'Meet'}), cb);
    requests[0].respond(typeaheadResponse('Priya'));
    await flush();

    expect(cb.onError.mock.calls).toEqual([[renderError]]);
  });
});

describe('TypeaheadApiClient fallback', () => {
  const REQUEST: FallbackRequest = {
    text: 'Split the dinner bill four ways',
    keptComponents: ['Card', 'Text', 'Button'],
    surfaceId: SURFACE_ID,
  };
  const RESPONSE: FallbackResponse = {
    messages: [{version: '1.0', deleteSurface: {surfaceId: SURFACE_ID}}],
    llmMs: 812,
    model: 'express-model',
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function callbacks() {
    return {
      onStart: vi.fn<() => void>(),
      onResult: vi.fn<(res: FallbackResponse) => void>(),
      onError: vi.fn<(err: unknown) => void>(),
    };
  }

  it('posts the fallback after 600 ms with an abort signal', async () => {
    const {fetchImpl, requests} = createFetchHarness();
    const client = new TypeaheadApiClient({fetchImpl});
    const cb = callbacks();

    client.scheduleFallback(REQUEST, cb);
    await vi.advanceTimersByTimeAsync(599);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(cb.onStart).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(cb.onStart).toHaveBeenCalledTimes(1);
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe('/api/fallback');
    expect(requests[0].body).toEqual(REQUEST);
    const {signal, ...init} = requests[0].init;
    expect(init).toEqual({...JSON_POST, body: JSON.stringify(REQUEST)});
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal?.aborted).toBe(false);

    requests[0].respond(RESPONSE);
    await flush();
    expect(cb.onResult.mock.calls).toEqual([[RESPONSE]]);
    expect(cb.onError).not.toHaveBeenCalled();
  });

  it('honors the delay given to the constructor and to the call', async () => {
    const {fetchImpl} = createFetchHarness();
    const client = new TypeaheadApiClient({fetchImpl, fallbackDelayMs: 200});

    client.scheduleFallback(REQUEST, callbacks());
    await vi.advanceTimersByTimeAsync(199);
    expect(fetchImpl).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    client.scheduleFallback(REQUEST, callbacks(), 50);
    await vi.advanceTimersByTimeAsync(49);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('sends nothing when cancelled before the delay ends', async () => {
    const {fetchImpl} = createFetchHarness();
    const client = new TypeaheadApiClient({fetchImpl});
    const cb = callbacks();

    client.scheduleFallback(REQUEST, cb);
    await vi.advanceTimersByTimeAsync(599);
    client.cancelFallback();
    await vi.advanceTimersByTimeAsync(5000);

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(cb.onStart).not.toHaveBeenCalled();
    expect(cb.onResult).not.toHaveBeenCalled();
    expect(cb.onError).not.toHaveBeenCalled();
  });

  it('aborts a request in flight when cancelled, without reporting an error', async () => {
    const {fetchImpl, requests} = createFetchHarness();
    const client = new TypeaheadApiClient({fetchImpl});
    const cb = callbacks();

    client.scheduleFallback(REQUEST, cb);
    await vi.advanceTimersByTimeAsync(600);
    const signal = requests[0].init.signal;
    expect(signal?.aborted).toBe(false);

    client.cancelFallback();
    expect(signal?.aborted).toBe(true);
    await flush();

    expect(cb.onStart).toHaveBeenCalledTimes(1);
    expect(cb.onResult).not.toHaveBeenCalled();
    expect(cb.onError).not.toHaveBeenCalled();
  });

  it('ignores a response that resolves after the request was cancelled', async () => {
    const requests: Array<Deferred<Response>> = [];
    // This fetch ignores the abort signal, as a response already in transit would.
    const fetchImpl = vi.fn<typeof fetch>(() => {
      const pending = deferred<Response>();
      requests.push(pending);
      return pending.promise;
    });
    const client = new TypeaheadApiClient({fetchImpl});
    const cb = callbacks();

    client.scheduleFallback(REQUEST, cb);
    await vi.advanceTimersByTimeAsync(600);
    client.cancelFallback();
    requests[0].resolve({ok: true, status: 200, json: async () => RESPONSE} as Response);
    await flush();

    expect(cb.onResult).not.toHaveBeenCalled();
    expect(cb.onError).not.toHaveBeenCalled();
  });

  it('replaces a fallback in flight when another is scheduled', async () => {
    const {fetchImpl, requests} = createFetchHarness();
    const client = new TypeaheadApiClient({fetchImpl});
    const first = callbacks();
    const second = callbacks();
    const newer: FallbackRequest = {...REQUEST, text: 'Split the bill five ways'};

    client.scheduleFallback(REQUEST, first);
    await vi.advanceTimersByTimeAsync(600);
    client.scheduleFallback(newer, second);
    expect(requests[0].init.signal?.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(600);

    expect(requests.map(r => r.body)).toEqual([REQUEST, newer]);
    requests[1].respond(RESPONSE);
    await flush();

    expect(first.onResult).not.toHaveBeenCalled();
    expect(first.onError).not.toHaveBeenCalled();
    expect(second.onResult.mock.calls).toEqual([[RESPONSE]]);
  });

  it('reports a failure that is not a cancellation', async () => {
    const {fetchImpl, requests} = createFetchHarness();
    const client = new TypeaheadApiClient({fetchImpl});
    const cb = callbacks();

    client.scheduleFallback(REQUEST, cb);
    await vi.advanceTimersByTimeAsync(600);
    requests[0].respond({code: 'FALLBACK_UNAVAILABLE', error: 'No API key configured.'}, 503);
    await flush();

    expect(cb.onResult).not.toHaveBeenCalled();
    expect(cb.onError).toHaveBeenCalledTimes(1);
    expect(cb.onError.mock.calls[0][0]).toBeInstanceOf(ApiError);
    expect(cb.onError.mock.calls[0][0]).toMatchObject({
      status: 503,
      code: 'FALLBACK_UNAVAILABLE',
      message: 'No API key configured.',
    });
  });
});

// ---------------------------------------------------------------------------
// OutboundRpcController
// ---------------------------------------------------------------------------

function callEnvelope(
  callId: string,
  value: string,
  surfaceId: string = SURFACE_ID,
  name: string = AGENDA_PREDICATE_NAME,
): A2uiMessage {
  return {
    version: '1.0',
    callAgentFunction: {
      surfaceId,
      functionCallId: callId,
      callFunction: {'@call': name, catalogId: RPC_CATALOG_ID, args: {value}},
    },
  };
}

function settledWithError(callId: string, code: string, message: string): A2uiMessage[] {
  return [
    {version: '1.0', agentFunctionResponse: {functionCallId: callId, error: {code, message}}},
  ];
}

function validityUpdate(value: boolean, surfaceId: string = SURFACE_ID): A2uiMessage[] {
  return [{version: '1.0', updateDataModel: {surfaceId, path: '/agendaValid', value}}];
}

function validationTrace(ok: boolean | null, errorCode: string | null = null): ValidationTrace {
  return {
    row: {
      technique: 'Validation',
      questionId: 'predicate:agenda_on_topic',
      label: 'Is the agenda on topic?',
      answer: ok ? 'yes' : 'no',
      prob: ok ? 0.91 : 0.08,
      confident: true,
      ok,
    },
    latencyMs: 41,
    ok,
    errorCode,
    message: '',
  };
}

function answer(callId: string, value: boolean): RpcFunctionResponse {
  return {
    messages: [{version: '1.0', agentFunctionResponse: {functionCallId: callId, value}}],
    trace: validationTrace(value),
  };
}

function errorAnswer(callId: string, code: string, message: string): RpcFunctionResponse {
  return {messages: settledWithError(callId, code, message), trace: validationTrace(null, code)};
}

/** A transport whose answers are settled by the test, one per posted envelope. */
function createTransport() {
  const posts: Array<{envelope: unknown} & Deferred<RpcFunctionResponse>> = [];
  const postFunction = vi.fn((envelope: unknown) => {
    const pending = deferred<RpcFunctionResponse>();
    posts.push({envelope, ...pending});
    return pending.promise;
  });
  return {postFunction, posts};
}

describe('OutboundRpcController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function setup(debounceMs?: number) {
    const processor = {processMessages: vi.fn<(messages: unknown) => void>()};
    const transport = createTransport();
    const onValidationTrace = vi.fn<(trace: ValidationTrace) => void>();
    const onError = vi.fn<(error: RpcErrorInfo) => void>();
    const controller = new OutboundRpcController({
      processor,
      apiClient: transport,
      debounceMs,
      onValidationTrace,
      onError,
    });
    /** The message lists passed to the processor, in call order. */
    const delivered = () => processor.processMessages.mock.calls.map(call => call[0]);
    return {controller, processor, transport, onValidationTrace, onError, delivered};
  }

  it('posts a call only after 350 ms without a newer one', async () => {
    const {controller, transport, delivered} = setup();
    const envelope = callEnvelope('call-1', 'Launch plan');

    controller.handleOutbound(envelope);
    await vi.advanceTimersByTimeAsync(349);
    expect(transport.postFunction).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(transport.postFunction.mock.calls).toEqual([[envelope]]);
    expect(delivered()).toEqual([]);
  });

  it('honors a custom debounce', async () => {
    const {controller, transport} = setup(100);

    controller.handleOutbound(callEnvelope('call-1', 'Launch plan'));
    await vi.advanceTimersByTimeAsync(99);
    expect(transport.postFunction).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(transport.postFunction).toHaveBeenCalledTimes(1);
  });

  it('cancels a debounced call when a newer one supersedes it', async () => {
    const {controller, transport, delivered, onError} = setup();
    const newer = callEnvelope('call-2', 'Launch pl');

    controller.handleOutbound(callEnvelope('call-1', 'Launch p'));
    await vi.advanceTimersByTimeAsync(200);
    controller.handleOutbound(newer);

    // The superseded call is settled at once, before any timer fires.
    expect(delivered()).toEqual([
      settledWithError('call-1', 'CANCELLED', 'Superseded by newer RPC call.'),
    ]);

    // The debounce restarts with the newer call.
    await vi.advanceTimersByTimeAsync(349);
    expect(transport.postFunction).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(transport.postFunction.mock.calls).toEqual([[newer]]);
    expect(onError).not.toHaveBeenCalled();
  });

  it('cancels a call in flight when a newer one supersedes it, and ignores its answer', async () => {
    const {controller, transport, delivered, onValidationTrace, onError} = setup();

    controller.handleOutbound(callEnvelope('call-1', 'Lunch'));
    await vi.advanceTimersByTimeAsync(350);
    expect(transport.posts).toHaveLength(1);

    controller.handleOutbound(callEnvelope('call-2', 'Launch plan'));
    expect(delivered()).toEqual([
      settledWithError('call-1', 'CANCELLED', 'Superseded by newer RPC call.'),
    ]);

    transport.posts[0].resolve(answer('call-1', false));
    await flush();

    expect(delivered()).toHaveLength(1);
    expect(onValidationTrace).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(350);
    transport.posts[1].resolve(answer('call-2', true));
    await flush();

    expect(delivered().slice(1)).toEqual([answer('call-2', true).messages, validityUpdate(true)]);
    expect(onValidationTrace.mock.calls).toEqual([[validationTrace(true)]]);
  });

  it('debounces each surface and function separately', async () => {
    const {controller, transport, delivered} = setup();
    const card = callEnvelope('call-1', 'Launch plan');
    const other = callEnvelope('call-2', 'Launch plan', 'other_surface');
    const otherFunction = callEnvelope('call-3', 'Launch plan', SURFACE_ID, 'other_predicate');

    controller.handleOutbound(card);
    controller.handleOutbound(other);
    controller.handleOutbound(otherFunction);
    await vi.advanceTimersByTimeAsync(350);

    expect(delivered()).toEqual([]);
    expect(transport.postFunction.mock.calls).toEqual([[card], [other], [otherFunction]]);
  });

  it('ignores outbound messages that are not agent function calls', async () => {
    const {controller, transport, delivered} = setup();

    controller.handleOutbound({
      version: '1.0',
      action: {name: 'send_invite', surfaceId: SURFACE_ID, sourceComponentId: 'send_invite_btn'},
    });
    controller.handleOutbound({
      version: '1.0',
      rendererFunctionResponse: {functionCallId: 'call-9', value: null},
    });
    controller.handleOutbound(null);
    controller.handleOutbound('callAgentFunction');
    await vi.advanceTimersByTimeAsync(1000);

    expect(vi.getTimerCount()).toBe(0);
    expect(transport.postFunction).not.toHaveBeenCalled();
    expect(delivered()).toEqual([]);
  });

  it('clearPending(surfaceId) cancels the calls of that surface only', async () => {
    const {controller, transport, delivered, onValidationTrace, onError} = setup();
    const other = callEnvelope('call-3', 'Launch plan', 'other_surface');

    // One call of the card is in flight, another is still debouncing.
    controller.handleOutbound(callEnvelope('call-1', 'Launch plan'));
    await vi.advanceTimersByTimeAsync(350);
    controller.handleOutbound(callEnvelope('call-2', 'x', SURFACE_ID, 'other_predicate'));
    controller.handleOutbound(other);

    controller.clearPending(SURFACE_ID);

    expect(delivered()).toEqual([
      settledWithError('call-1', 'CANCELLED', 'Cancelled pending RPC call.'),
      settledWithError('call-2', 'CANCELLED', 'Cancelled pending RPC call.'),
    ]);

    // The answer of the cleared call is ignored, and its sibling is never sent.
    transport.posts[0].resolve(answer('call-1', true));
    await vi.advanceTimersByTimeAsync(350);

    expect(transport.postFunction.mock.calls).toEqual([
      [callEnvelope('call-1', 'Launch plan')],
      [other],
    ]);
    expect(delivered()).toHaveLength(2);
    expect(onValidationTrace).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it('clearPending() cancels the calls of every surface', async () => {
    const {controller, transport, delivered} = setup();

    controller.handleOutbound(callEnvelope('call-1', 'Launch plan'));
    controller.handleOutbound(callEnvelope('call-2', 'Launch plan', 'other_surface'));
    controller.clearPending();
    await vi.advanceTimersByTimeAsync(1000);

    expect(delivered()).toEqual([
      settledWithError('call-1', 'CANCELLED', 'Cancelled pending RPC call.'),
      settledWithError('call-2', 'CANCELLED', 'Cancelled pending RPC call.'),
    ]);
    expect(transport.postFunction).not.toHaveBeenCalled();

    // Nothing is left to cancel.
    controller.clearPending();
    expect(delivered()).toHaveLength(2);
  });

  it('settles with EXECUTION_ERROR and marks the agenda invalid on transport failure', async () => {
    const {controller, transport, delivered, onValidationTrace, onError} = setup();
    const cause = new TypeError('Failed to fetch');

    controller.handleOutbound(callEnvelope('call-1', 'Launch plan'));
    await vi.advanceTimersByTimeAsync(350);
    transport.posts[0].reject(cause);
    await flush();

    expect(delivered()).toEqual([
      settledWithError('call-1', 'EXECUTION_ERROR', 'RPC transport failed.'),
      validityUpdate(false),
    ]);
    expect(onError.mock.calls).toEqual([
      [
        {
          code: 'EXECUTION_ERROR',
          message: 'RPC transport failed.',
          surfaceId: SURFACE_ID,
          cause,
        },
      ],
    ]);
    expect(onValidationTrace).not.toHaveBeenCalled();
  });

  it('settles with EXECUTION_ERROR when the agent returns no answer for the call', async () => {
    const {controller, transport, delivered, onError} = setup();

    controller.handleOutbound(callEnvelope('call-1', 'Launch plan'));
    await vi.advanceTimersByTimeAsync(350);
    transport.posts[0].resolve({messages: [], trace: validationTrace(null)});
    await flush();

    expect(delivered()).toEqual([
      settledWithError('call-1', 'EXECUTION_ERROR', 'Agent returned no RPC response.'),
      validityUpdate(false),
    ]);
    expect(onError.mock.calls).toEqual([
      [
        {
          code: 'EXECUTION_ERROR',
          message: 'Agent returned no RPC response.',
          surfaceId: SURFACE_ID,
        },
      ],
    ]);
  });

  it('treats an answer for another call as no answer', async () => {
    const {controller, transport, delivered} = setup();

    controller.handleOutbound(callEnvelope('call-1', 'Launch plan'));
    await vi.advanceTimersByTimeAsync(350);
    transport.posts[0].resolve(answer('call-other', true));
    await flush();

    expect(delivered()).toEqual([
      settledWithError('call-1', 'EXECUTION_ERROR', 'Agent returned no RPC response.'),
      validityUpdate(false),
    ]);
  });

  it('forwards a true answer, sets /agendaValid to true, and reports the trace', async () => {
    const {controller, transport, delivered, onValidationTrace, onError} = setup();
    const response = answer('call-1', true);

    controller.handleOutbound(callEnvelope('call-1', 'Launch plan'));
    await vi.advanceTimersByTimeAsync(350);
    transport.posts[0].resolve(response);
    await flush();

    expect(delivered()).toEqual([response.messages, validityUpdate(true)]);
    expect(onValidationTrace.mock.calls).toEqual([[validationTrace(true)]]);
    expect(onError).not.toHaveBeenCalled();
  });

  it('forwards a false answer and sets /agendaValid to false', async () => {
    const {controller, transport, delivered, onValidationTrace, onError} = setup();
    const response = answer('call-1', false);

    controller.handleOutbound(callEnvelope('call-1', 'Lunch order'));
    await vi.advanceTimersByTimeAsync(350);
    transport.posts[0].resolve(response);
    await flush();

    expect(delivered()).toEqual([response.messages, validityUpdate(false)]);
    expect(onValidationTrace.mock.calls).toEqual([[validationTrace(false)]]);
    expect(onError).not.toHaveBeenCalled();
  });

  it.each([
    ['RATE_LIMITED', 'Too many validation calls. Try again in a few seconds.'],
    ['EXECUTION_ERROR', 'Predicate evaluation failed.'],
  ])('forwards a %s answer, sets /agendaValid to false, and reports it', async (code, message) => {
    const {controller, transport, delivered, onValidationTrace, onError} = setup();
    const response = errorAnswer('call-1', code, message);

    controller.handleOutbound(callEnvelope('call-1', 'Launch plan'));
    await vi.advanceTimersByTimeAsync(350);
    transport.posts[0].resolve(response);
    await flush();

    expect(delivered()).toEqual([response.messages, validityUpdate(false)]);
    expect(onValidationTrace.mock.calls).toEqual([[validationTrace(null, code)]]);
    expect(onError.mock.calls).toEqual([[{code, message, surfaceId: SURFACE_ID}]]);
  });

  it('does not write /agendaValid for other functions', async () => {
    const {controller, transport, delivered} = setup();
    const response = answer('call-1', true);

    controller.handleOutbound(callEnvelope('call-1', 'x', SURFACE_ID, 'other_predicate'));
    await vi.advanceTimersByTimeAsync(350);
    transport.posts[0].resolve(response);
    await flush();

    expect(delivered()).toEqual([response.messages]);
  });
});

// ---------------------------------------------------------------------------
// Real MessageProcessor and rendered card
// ---------------------------------------------------------------------------

const AGENDA_REJECT = 'Priya is only taking launch topics this week.';

/** A reduced meeting card with the same bindings and checks as the server's. */
function cardMessages(): A2uiMessage[] {
  return [
    {version: '1.0', createSurface: {surfaceId: SURFACE_ID, catalogId: v1BasicCatalog.id}},
    {
      version: '1.0',
      updateComponents: {
        surfaceId: SURFACE_ID,
        components: [
          {id: 'root', component: 'Card', child: 'card_col'},
          {
            id: 'card_col',
            component: 'Column',
            children: ['who_text', 'agenda_input', 'send_invite_btn'],
          },
          {id: 'who_text', component: 'Text', variant: 'caption', text: {'@path': '/who'}},
          {
            id: 'agenda_input',
            component: 'TextField',
            label: 'Agenda',
            value: {'@path': '/agenda'},
            '@checks': [
              {
                condition: {
                  '@call': AGENDA_PREDICATE_NAME,
                  catalogId: RPC_CATALOG_ID,
                  args: {value: {'@path': '/agenda'}},
                },
                message: AGENDA_REJECT,
              },
            ],
          },
          {
            id: 'send_invite_btn',
            component: 'Button',
            child: 'send_invite_label',
            variant: 'primary',
            action: {event: {name: 'send_invite'}},
            '@checks': [{condition: {'@path': '/agendaValid'}, message: 'Agenda not validated.'}],
          },
          {id: 'send_invite_label', component: 'Text', variant: 'caption', text: 'Send invite'},
        ],
      },
    },
    {
      version: '1.0',
      updateDataModel: {
        surfaceId: SURFACE_ID,
        path: '/',
        value: {who: '', agenda: '', agendaValid: false},
      },
    },
  ];
}

describe('typeahead card on a real MessageProcessor', () => {
  let host: HTMLElement;

  beforeEach(() => {
    vi.useFakeTimers();
    host = document.createElement('div');
    document.body.append(host);
  });

  afterEach(() => {
    host.remove();
    vi.useRealTimers();
  });

  async function mountCard() {
    const transport = createTransport();
    const onValidationTrace = vi.fn<(trace: ValidationTrace) => void>();
    const onError = vi.fn<(error: RpcErrorInfo) => void>();
    // eslint-disable-next-line prefer-const
    let controller: OutboundRpcController;
    const processor = new v0_9.MessageProcessor<v0_9.ComponentApi>(
      [basicCatalog, v1BasicCatalog, typeaheadRpcCatalog],
      undefined,
      {outboundListener: (message: unknown) => controller.handleOutbound(message)},
    );
    controller = new OutboundRpcController({
      processor,
      apiClient: transport,
      onValidationTrace,
      onError,
    });
    const process = (messages: A2uiMessage[]) =>
      processor.processMessages(messages as Parameters<typeof processor.processMessages>[0]);

    process(cardMessages());
    const surface = processor.getSurface(SURFACE_ID)!;
    const surfaceElement = document.createElement('a2ui-surface') as A2uiSurface;
    // The element is typed for Lit component implementations, while the
    // processor holds the mixed catalogs that the app registers.
    surfaceElement.surface = surface as unknown as A2uiSurface['surface'];
    host.append(surfaceElement);
    await flush();

    return {
      processor,
      controller,
      transport,
      onValidationTrace,
      onError,
      process,
      surface,
      surfaceElement,
      input: () => surfaceElement.querySelector<HTMLInputElement>('a2ui-basic-textfield input')!,
      button: () => surfaceElement.querySelector<HTMLButtonElement>('a2ui-basic-button button')!,
      whoText: () => surfaceElement.querySelector('a2ui-basic-text')!.textContent!.trim(),
      errorText: () =>
        Array.from(surfaceElement.querySelectorAll('.a2ui-error-message'), el =>
          el.textContent!.trim(),
        ),
    };
  }

  async function type(input: HTMLInputElement, text: string): Promise<void> {
    input.value = text;
    input.dispatchEvent(new Event('input', {bubbles: true}));
    await flush();
  }

  /** The envelope of the newest posted call, with its generated call ID. */
  function lastPost(transport: ReturnType<typeof createTransport>) {
    const post = transport.posts[transport.posts.length - 1];
    const envelope = post.envelope as {
      callAgentFunction: {functionCallId: string; surfaceId: string; callFunction: unknown};
    };
    return {post, call: envelope.callAgentFunction};
  }

  it('renders the card with the Send invite button disabled', async () => {
    const card = await mountCard();

    expect(card.surfaceElement.querySelector('a2ui-card')).not.toBeNull();
    expect(card.input().value).toBe('');
    expect(card.button().textContent!.trim()).toBe('Send invite');
    expect(card.button().disabled).toBe(true);
  });

  it('keeps the Agenda input, its focus, and its text across updateDataModel messages', async () => {
    const card = await mountCard();
    const input = card.input();
    input.focus();
    await type(input, 'Launch checklist review');
    expect(card.surface.dataModel.get('/agenda')).toBe('Launch checklist review');

    // Later turns send only data, never createSurface or updateComponents.
    card.process([
      {version: '1.0', updateDataModel: {surfaceId: SURFACE_ID, path: '/who', value: 'Priya'}},
    ]);
    await flush();
    card.process([
      {version: '1.0', updateDataModel: {surfaceId: SURFACE_ID, path: '/time', value: '3pm'}},
      {version: '1.0', updateDataModel: {surfaceId: SURFACE_ID, path: '/agendaValid', value: true}},
    ]);
    await flush();

    // The updates reached the DOM.
    expect(card.whoText()).toBe('Priya');
    expect(card.button().disabled).toBe(false);
    expect(card.surface.dataModel.get('/time')).toBe('3pm');
    // The input is the same element, still focused, with the typed text.
    expect(card.input()).toBe(input);
    expect(input.isConnected).toBe(true);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('Launch checklist review');
    expect(card.surface.dataModel.get('/agenda')).toBe('Launch checklist review');
  });

  it('validates the agenda through the controller and enables Send invite', async () => {
    const card = await mountCard();
    const input = card.input();
    input.focus();

    // Each keystroke re-runs the check. Only the last call is posted.
    await type(input, 'Launch');
    await type(input, 'Launch readiness');
    await type(input, 'Launch readiness review');
    await vi.advanceTimersByTimeAsync(349);
    expect(card.transport.postFunction).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(card.transport.postFunction).toHaveBeenCalledTimes(1);
    const {post, call} = lastPost(card.transport);
    expect(post.envelope).toEqual({
      version: '1.0',
      callAgentFunction: {
        surfaceId: SURFACE_ID,
        functionCallId: call.functionCallId,
        callFunction: {
          '@call': AGENDA_PREDICATE_NAME,
          catalogId: RPC_CATALOG_ID,
          args: {value: 'Launch readiness review'},
        },
      },
    });
    expect(call.functionCallId).not.toBe('');
    expect(card.button().disabled).toBe(true);

    post.resolve(answer(call.functionCallId, true));
    await flush();

    expect(card.surface.dataModel.get('/agendaValid')).toBe(true);
    expect(card.button().disabled).toBe(false);
    expect(input.classList.contains('a2ui-invalid')).toBe(false);
    expect(card.errorText()).toEqual([]);
    expect(card.onValidationTrace.mock.calls).toEqual([[validationTrace(true)]]);
    expect(card.onError).not.toHaveBeenCalled();
    expect(card.input()).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('Launch readiness review');
  });

  it('shows the rejection and disables Send invite when the agenda is off topic', async () => {
    const card = await mountCard();
    const input = card.input();
    input.focus();
    await type(input, 'Launch plan');
    await vi.advanceTimersByTimeAsync(350);
    let {post, call} = lastPost(card.transport);
    post.resolve(answer(call.functionCallId, true));
    await flush();
    expect(card.button().disabled).toBe(false);

    await type(input, 'Lunch order');
    await vi.advanceTimersByTimeAsync(350);
    ({post, call} = lastPost(card.transport));
    expect(call.callFunction).toEqual({
      '@call': AGENDA_PREDICATE_NAME,
      catalogId: RPC_CATALOG_ID,
      args: {value: 'Lunch order'},
    });
    post.resolve(answer(call.functionCallId, false));
    await flush();

    expect(card.surface.dataModel.get('/agendaValid')).toBe(false);
    expect(card.button().disabled).toBe(true);
    expect(input.classList.contains('a2ui-invalid')).toBe(true);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(card.errorText()).toEqual([AGENDA_REJECT]);
    expect(card.input()).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('Lunch order');
  });

  it('disables Send invite when the validation request fails', async () => {
    const card = await mountCard();
    const input = card.input();
    await type(input, 'Launch plan');
    await vi.advanceTimersByTimeAsync(350);
    let {post, call} = lastPost(card.transport);
    post.resolve(answer(call.functionCallId, true));
    await flush();
    expect(card.button().disabled).toBe(false);

    await type(input, 'Launch plan v2');
    await vi.advanceTimersByTimeAsync(350);
    ({post, call} = lastPost(card.transport));
    const cause = new TypeError('Failed to fetch');
    post.reject(cause);
    await flush();

    expect(card.surface.dataModel.get('/agendaValid')).toBe(false);
    expect(card.button().disabled).toBe(true);
    expect(card.onError.mock.calls).toEqual([
      [
        {
          code: 'EXECUTION_ERROR',
          message: 'RPC transport failed.',
          surfaceId: SURFACE_ID,
          cause,
        },
      ],
    ]);
  });

  it('rejects an answer that uses a field other than value', async () => {
    const card = await mountCard();
    await type(card.input(), 'Launch plan');
    await vi.advanceTimersByTimeAsync(350);
    const {post, call} = lastPost(card.transport);

    // The v1.0 wire field is `value`. The processor refuses any other key.
    post.resolve({
      messages: [
        {
          version: '1.0',
          agentFunctionResponse: {functionCallId: call.functionCallId, result: true},
        },
      ],
      trace: validationTrace(true),
    });
    await flush();

    expect(card.surface.dataModel.get('/agendaValid')).toBe(false);
    expect(card.button().disabled).toBe(true);
    expect(card.onValidationTrace).not.toHaveBeenCalled();
    expect(card.onError).toHaveBeenCalledTimes(1);
    expect(card.onError.mock.calls[0][0]).toMatchObject({
      code: 'EXECUTION_ERROR',
      message: 'Agent returned an invalid RPC response.',
      surfaceId: SURFACE_ID,
    });
  });

  it('ignores a late answer for a surface that was deleted', async () => {
    const card = await mountCard();
    await type(card.input(), 'Launch plan');
    await vi.advanceTimersByTimeAsync(350);
    const {post, call} = lastPost(card.transport);

    card.controller.clearPending(SURFACE_ID);
    card.process([{version: '1.0', deleteSurface: {surfaceId: SURFACE_ID}}]);
    post.resolve(answer(call.functionCallId, true));
    await flush();

    expect(card.processor.getSurface(SURFACE_ID)).toBeUndefined();
    expect(card.onValidationTrace).not.toHaveBeenCalled();
    expect(card.onError).not.toHaveBeenCalled();
  });

  it('does not throw when the surface is deleted without clearing its calls', async () => {
    const card = await mountCard();
    await type(card.input(), 'Launch plan');
    await vi.advanceTimersByTimeAsync(350);
    const {post, call} = lastPost(card.transport);

    card.process([{version: '1.0', deleteSurface: {surfaceId: SURFACE_ID}}]);
    post.resolve(answer(call.functionCallId, true));
    // An exception here would surface as an unhandled rejection and fail the run.
    await flush();

    expect(card.processor.getSurface(SURFACE_ID)).toBeUndefined();
    expect(card.onValidationTrace.mock.calls).toEqual([[validationTrace(true)]]);
    expect(card.onError).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Theme
// ---------------------------------------------------------------------------

function styleRules(sheet: CSSStyleSheet): CSSStyleRule[] {
  const collect = (rules: CSSRuleList): CSSStyleRule[] =>
    Array.from(rules).flatMap(rule => {
      if (rule instanceof CSSStyleRule) return [rule];
      if (rule instanceof CSSMediaRule) return collect(rule.cssRules);
      return [];
    });
  return collect(sheet.cssRules);
}

/** The selector of a rule on one line, however the parser kept its whitespace. */
function selectorOf(rule: CSSStyleRule): string {
  return rule.selectorText.replace(/\s+/g, ' ');
}

describe('typeaheadThemeSheet', () => {
  it('is a constructed style sheet with parsed rules', () => {
    expect(typeaheadThemeSheet).toBeInstanceOf(CSSStyleSheet);
    expect(typeaheadThemeSheet.cssRules.length).toBeGreaterThan(0);
    expect(selectorOf(styleRules(typeaheadThemeSheet)[0])).toBe(':root, :host');
  });

  it.each([
    'a2ui-surface',
    'a2ui-card',
    'a2ui-basic-textfield',
    'a2ui-choicepicker',
    'a2ui-basic-button',
    'a2ui-basic-text',
  ])('has parsed rules for <%s>', tag => {
    const selectors = styleRules(typeaheadThemeSheet).map(selectorOf);
    const tagPattern = new RegExp(`(^|[\\s,>(])${tag}(?![\\w-])`);

    expect(selectors.filter(selector => tagPattern.test(selector)).length).toBeGreaterThan(0);
  });

  it.each([
    ['--a2ui-font-family-title', 'var(--display)'],
    ['--a2ui-font-family-monospace', 'var(--mono)'],
    ['--a2ui-color-surface', 'var(--panel)'],
    ['--a2ui-color-on-surface', 'var(--ink)'],
    ['--a2ui-color-border', 'var(--line)'],
    ['--a2ui-color-primary', 'var(--accent)'],
    ['--a2ui-color-secondary-hover', 'var(--accent-soft)'],
    ['--a2ui-text-caption-color', 'var(--mute)'],
    ['--a2ui-card-background', 'var(--bg)'],
    ['--a2ui-card-border', '1px solid var(--line)'],
    ['--a2ui-button-background', 'var(--panel)'],
    ['--a2ui-button-border', '1px solid var(--line)'],
    ['--a2ui-textfield-color-error', 'var(--bad)'],
  ])('maps %s to %s', (property, value) => {
    expect(typeaheadThemeCss).toContain(`${property}: ${value};`);
  });

  it('uses tokens for every color so that the dark theme needs no extra rules', () => {
    expect(typeaheadThemeCss).not.toMatch(/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i);
    expect(typeaheadThemeCss).not.toContain('prefers-color-scheme');
  });

  it('lays the day chips out in five columns', () => {
    const rule = styleRules(typeaheadThemeSheet).find(
      r => selectorOf(r) === 'a2ui-surface a2ui-choicepicker .a2ui-chips-group',
    );

    expect(rule?.style.getPropertyValue('display')).toBe('grid');
    expect(rule?.style.getPropertyValue('grid-template-columns')).toBe('repeat(5, minmax(0, 1fr))');
  });

  it('colors invalid fields with --bad and accepted fields with --ok', () => {
    const rules = styleRules(typeaheadThemeSheet);
    const invalid = rules.find(r => selectorOf(r).endsWith('.a2ui-textfield.a2ui-invalid'));
    const valid = rules.find(r => selectorOf(r).endsWith('.a2ui-textfield:not(.a2ui-invalid)'));

    expect(invalid?.style.getPropertyValue('border-color')).toBe('var(--bad)');
    expect(valid?.style.getPropertyValue('border-color')).toBe('var(--ok)');
    expect(valid && selectorOf(valid)).toContain(':has(a2ui-basic-button');
  });

  it('highlights filled fields and selected chips with the accent', () => {
    const rules = styleRules(typeaheadThemeSheet);
    const filled = rules.find(r => selectorOf(r).includes(':not(:placeholder-shown)'));
    const selected = rules.find(r => selectorOf(r).endsWith('.a2ui-chip.a2ui-chip-selected'));

    expect(filled?.style.getPropertyValue('border-color')).toBe('var(--accent)');
    expect(filled?.style.getPropertyValue('background-color')).toBe('var(--accent-soft)');
    expect(selected?.style.getPropertyValue('background-color')).toBe('var(--accent)');
    expect(selected?.style.getPropertyValue('color')).toBe('var(--accent-ink)');
  });

  it('outlines text slots and fills them with the accent once they hold text', () => {
    const slots = styleRules(typeaheadThemeSheet).filter(r =>
      selectorOf(r).includes('+ a2ui-basic-text > .a2ui-text-body'),
    );

    expect(slots.map(selectorOf)).toEqual([
      'a2ui-surface a2ui-basic-row > a2ui-basic-text:has(> .a2ui-text-caption) + a2ui-basic-text > .a2ui-text-body',
      'a2ui-surface a2ui-basic-row > a2ui-basic-text:has(> .a2ui-text-caption) + a2ui-basic-text > .a2ui-text-body:has(> p, > .no-markdown-renderer:not(:empty))',
    ]);
    expect(slots[0].style.getPropertyValue('border')).toBe('1px dashed var(--line)');
    expect(slots[1].style.getPropertyValue('border')).toBe('1px solid var(--accent)');
    expect(slots[1].style.getPropertyValue('background-color')).toBe('var(--accent-soft)');
  });

  it('uses tabular numerals on the surface', () => {
    const surface = styleRules(typeaheadThemeSheet).find(r => selectorOf(r) === 'a2ui-surface');

    expect(surface?.style.getPropertyValue('font-variant-numeric')).toBe('tabular-nums');
  });

  it('removes motion for users who prefer reduced motion', () => {
    const media = Array.from(typeaheadThemeSheet.cssRules).find(
      (rule): rule is CSSMediaRule =>
        rule instanceof CSSMediaRule && rule.conditionText.includes('prefers-reduced-motion'),
    );

    expect(media?.conditionText).toBe('(prefers-reduced-motion: reduce)');
    const rule = media?.cssRules[0] as CSSStyleRule;
    expect(selectorOf(rule)).toContain('a2ui-surface *');
    expect(rule.style.getPropertyValue('animation')).toBe('none');
    expect(rule.style.getPropertyPriority('animation')).toBe('important');
    expect(rule.style.getPropertyValue('transition')).toBe('none');
    expect(rule.style.getPropertyPriority('transition')).toBe('important');
  });

  it('still exports an adoptable sheet when replaceSync is unavailable', async () => {
    const original = Object.getOwnPropertyDescriptor(CSSStyleSheet.prototype, 'replaceSync')!;
    Object.defineProperty(CSSStyleSheet.prototype, 'replaceSync', {
      value: undefined,
      configurable: true,
    });
    vi.resetModules();
    try {
      const theme = await import('../src/theme.js');

      expect(theme.typeaheadThemeSheet).toBeInstanceOf(CSSStyleSheet);
      expect(theme.typeaheadThemeSheet).not.toBe(typeaheadThemeSheet);
      expect(theme.typeaheadThemeSheet.cssRules).toHaveLength(0);
      expect(theme.typeaheadThemeCss).toBe(typeaheadThemeCss);
    } finally {
      Object.defineProperty(CSSStyleSheet.prototype, 'replaceSync', original);
      vi.resetModules();
    }
  });
});

// ---------------------------------------------------------------------------
// <decision-trace-panel>
// ---------------------------------------------------------------------------

const TRACE_ROWS: DecisionRow[] = [
  {
    technique: 'Gate',
    questionId: 'cascade:needs_ui',
    label: 'Does this need a UI?',
    answer: 'yes',
    prob: 0.97,
    confident: true,
    ok: null,
  },
  {
    technique: 'Template',
    questionId: 'cascade:template',
    label: 'Which template fits?',
    answer: 'meeting',
    prob: 0.884,
    confident: true,
    ok: null,
  },
  {
    technique: 'Pruning',
    questionId: 'cascade:prune',
    label: 'Which components are needed?',
    answer: '4 kept',
    prob: null,
    confident: true,
    ok: null,
    kept: ['Card', 'Text', 'TextField', 'Button'],
  },
  {
    technique: 'Binding',
    questionId: 'slot:who',
    label: 'Who is the meeting with?',
    answer: 'Priya',
    prob: 0.93,
    confident: true,
    ok: null,
  },
  {
    technique: 'Binding',
    questionId: 'slot:time',
    label: 'What time is the meeting?',
    answer: '3pm',
    prob: 0.52,
    confident: false,
    ok: null,
  },
  {
    technique: 'Gated part',
    questionId: 'gate:video_row',
    label: 'Include a video link?',
    answer: 'yes',
    prob: 0.81,
    confident: true,
    ok: null,
  },
];

const VALIDATION_ROW: DecisionRow = {
  technique: 'Validation',
  questionId: 'predicate:agenda_on_topic',
  label: 'Is the agenda on topic?',
  answer: 'yes',
  prob: 0.91,
  confident: true,
  ok: true,
};

describe('<decision-trace-panel>', () => {
  let panel: DecisionTracePanel;

  beforeEach(() => {
    panel = document.createElement('decision-trace-panel');
    document.body.append(panel);
  });

  afterEach(() => {
    panel.remove();
  });

  async function render(props: Partial<DecisionTracePanel> = {}): Promise<ShadowRoot> {
    Object.assign(panel, props);
    await panel.updateComplete;
    return panel.shadowRoot!;
  }

  const texts = (root: ParentNode, selector: string): string[] =>
    Array.from(root.querySelectorAll(selector), el => el.textContent!.replace(/\s+/g, ' ').trim());

  const rowElements = (root: ParentNode): Element[] => Array.from(root.querySelectorAll('.row'));

  it('renders the heading, the default footer, and no list when there are no rows', async () => {
    const root = await render();

    expect(texts(root, 'h2')).toEqual(['Decision calls']);
    expect(texts(root, '.count')).toEqual(['0 questions · 0 ms']);
    expect(texts(root, '.badge')).toEqual(['threshold 0.70']);
    expect(texts(root, '.footer')).toEqual(['Every step is a decision call. No LLM in the loop.']);
    expect(root.querySelector('.rows')).toBeNull();
  });

  it('summarizes the question count, latency, and threshold in the header', async () => {
    const root = await render({
      rows: TRACE_ROWS,
      questionCount: 6,
      latencyMs: 41.6,
      threshold: 0.65,
    });

    expect(texts(root, '.count')).toEqual(['6 questions · 42 ms']);
    expect(texts(root, '.badge.threshold')).toEqual(['threshold 0.65']);
    expect(root.querySelector('.badge.skipped')).toBeNull();
  });

  it('uses the singular for one question', async () => {
    const root = await render({questionCount: 1, latencyMs: 9});

    expect(texts(root, '.count')).toEqual(['1 question · 9 ms']);
  });

  it('shows the router skipped badge only when the router was skipped', async () => {
    let root = await render({routerSkipped: true});
    expect(texts(root, '.badge')).toEqual(['router skipped', 'threshold 0.70']);

    root = await render({routerSkipped: false});
    expect(texts(root, '.badge')).toEqual(['threshold 0.70']);
  });

  it('omits the extraction badge when no extractor label is set', async () => {
    const root = await render({extractorMs: 120, extractorCached: true});

    expect(root.querySelector('.badge.extractor')).toBeNull();
    expect(texts(root, '.badge')).toEqual(['threshold 0.70']);
  });

  it('shows rounded extraction time beside the count without changing it', async () => {
    const root = await render({
      questionCount: 6,
      latencyMs: 41.6,
      extractorLabel: 'gliner2',
      extractorMs: 87.4,
    });

    expect(texts(root, '.count')).toEqual(['6 questions · 42 ms']);
    expect(texts(root, '.badge.extractor')).toEqual(['gliner2: 87 ms']);
    expect(texts(root, '.badge')).toEqual(['gliner2: 87 ms', 'threshold 0.70']);
  });

  it('shows cached instead of a time when extraction reused cached candidates', async () => {
    const root = await render({
      extractorLabel: 'flash-lite',
      extractorMs: 240,
      extractorCached: true,
    });

    expect(texts(root, '.badge.extractor')).toEqual(['flash-lite: cached']);
  });

  it('clamps a negative or non-finite extraction time to zero', async () => {
    let root = await render({extractorLabel: 'regex', extractorMs: -5});
    expect(texts(root, '.badge.extractor')).toEqual(['regex: 0 ms']);

    root = await render({extractorMs: Number.NaN});
    expect(texts(root, '.badge.extractor')).toEqual(['regex: 0 ms']);
  });

  it('removes the extraction badge when the label is cleared', async () => {
    let root = await render({extractorLabel: 'gliner2', extractorMs: 30});
    expect(root.querySelector('.badge.extractor')).not.toBeNull();

    root = await render({extractorLabel: ''});
    expect(root.querySelector('.badge.extractor')).toBeNull();
  });

  it('renders an HTML-like extractor label as text', async () => {
    const label = '<img src=x onerror="alert(1)">';
    const root = await render({extractorLabel: label, extractorMs: 4});

    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('.badge.extractor')!.textContent).toBe(`${label}: 4 ms`);
  });

  it('renders one row per decision with its technique pill, label, and question ID', async () => {
    const root = await render({rows: TRACE_ROWS, validationRow: VALIDATION_ROW});

    expect(texts(root, '.row .technique')).toEqual([
      'Gate',
      'Template',
      'Pruning',
      'Binding',
      'Binding',
      'Gated part',
      'Validation',
    ]);
    expect(texts(root, '.row .label')).toEqual([
      'Does this need a UI?',
      'Which template fits?',
      'Which components are needed?',
      'Who is the meeting with?',
      'What time is the meeting?',
      'Include a video link?',
      'Is the agenda on topic?',
    ]);
    expect(texts(root, '.row .question-id')).toEqual([
      'cascade:needs_ui',
      'cascade:template',
      'cascade:prune',
      'slot:who',
      'slot:time',
      'gate:video_row',
      'predicate:agenda_on_topic',
    ]);
  });

  it('shows each answer with a two-decimal probability, and omits a null probability', async () => {
    const root = await render({rows: TRACE_ROWS});
    const rows = rowElements(root);

    expect(texts(root, '.row .value')).toEqual(['yes', 'meeting', '4 kept', 'Priya', '3pm', 'yes']);
    expect(rows.map(row => texts(row, '.prob'))).toEqual([
      ['0.97'],
      ['0.88'],
      [],
      ['0.93'],
      ['0.52'],
      ['0.81'],
    ]);
  });

  it('marks only low-confidence answers as unsure', async () => {
    const root = await render({rows: TRACE_ROWS});

    expect(rowElements(root).map(row => row.classList.contains('unsure'))).toEqual([
      false,
      false,
      false,
      false,
      true,
      false,
    ]);
    expect(root.querySelectorAll('.row.good, .row.bad')).toHaveLength(0);
    expect(texts(root, '.row.unsure .visually-hidden')).toEqual([
      '(below the confidence threshold)',
    ]);
  });

  it('does not mark a row without a probability as unsure', async () => {
    const root = await render({
      rows: [{...TRACE_ROWS[2], confident: false}],
    });

    expect(rowElements(root)[0].classList.contains('unsure')).toBe(false);
  });

  it('marks a passed validation as good and a failed one as bad', async () => {
    let root = await render({rows: TRACE_ROWS, validationRow: VALIDATION_ROW});
    let validation = rowElements(root)[6];
    expect(validation.classList.contains('good')).toBe(true);
    expect(validation.classList.contains('bad')).toBe(false);
    expect(texts(validation, '.visually-hidden')).toEqual(['(passed)']);

    root = await render({
      validationRow: {...VALIDATION_ROW, answer: 'no', prob: 0.08, confident: false, ok: false},
    });
    validation = rowElements(root)[6];
    expect(validation.classList.contains('bad')).toBe(true);
    expect(validation.classList.contains('good')).toBe(false);
    // The verdict wins over low confidence.
    expect(validation.classList.contains('unsure')).toBe(false);
    expect(texts(validation, '.value')).toEqual(['no']);
    expect(texts(validation, '.prob')).toEqual(['0.08']);
    expect(texts(validation, '.visually-hidden')).toEqual(['(failed)']);
  });

  it('removes the validation row when it is cleared', async () => {
    let root = await render({rows: TRACE_ROWS, validationRow: VALIDATION_ROW});
    expect(rowElements(root)).toHaveLength(7);

    root = await render({validationRow: null});
    expect(texts(root, '.row .technique')).not.toContain('Validation');
    expect(rowElements(root)).toHaveLength(6);
  });

  it('lists the kept components of the Pruning row in a collapsed disclosure', async () => {
    const root = await render({rows: TRACE_ROWS});
    const disclosures = root.querySelectorAll('details');

    expect(disclosures).toHaveLength(1);
    const details = disclosures[0];
    expect(details.closest('.row')).toBe(rowElements(root)[2]);
    expect(details.open).toBe(false);
    expect(texts(details, 'summary')).toEqual(['4 kept components']);
    expect(texts(details, 'li')).toEqual(['Card', 'Text', 'TextField', 'Button']);

    details.open = true;
    expect(details.open).toBe(true);
  });

  it('renders no disclosure without kept components or outside Pruning rows', async () => {
    const root = await render({
      rows: [
        {...TRACE_ROWS[2], kept: []},
        {...TRACE_ROWS[2], kept: null},
        {...TRACE_ROWS[2], kept: undefined},
        {...TRACE_ROWS[3], kept: ['Card']},
      ],
    });

    expect(rowElements(root)).toHaveLength(4);
    expect(root.querySelector('details')).toBeNull();
  });

  it('renders HTML-like text as text, not as markup', async () => {
    const label = '<img src=x onerror="alert(1)">';
    const questionId = '<script>alert(1)</script>';
    const answerText = '<b>bold</b>';
    const kept = '<svg onload="alert(1)"></svg>';
    const footer = '<a href="javascript:alert(1)">click</a>';
    const root = await render({
      rows: [
        {
          technique: 'Pruning',
          questionId,
          label,
          answer: answerText,
          prob: null,
          confident: true,
          ok: null,
          kept: [kept],
        },
      ],
      footerText: footer,
    });

    expect(root.querySelectorAll('img, script, b, svg, a')).toHaveLength(0);
    expect(root.querySelector('.label')!.textContent).toBe(label);
    expect(root.querySelector('.question-id')!.textContent).toBe(questionId);
    expect(root.querySelector('.value')!.textContent).toBe(answerText);
    expect(root.querySelector('details li')!.textContent).toBe(kept);
    expect(root.querySelector('.footer')!.textContent).toBe(footer);
  });

  it('re-renders when the rows change', async () => {
    let root = await render({rows: TRACE_ROWS.slice(0, 1)});
    expect(texts(root, '.row .technique')).toEqual(['Gate']);

    root = await render({rows: TRACE_ROWS.slice(0, 3), footerText: 'Built entirely by decisions.'});
    expect(texts(root, '.row .technique')).toEqual(['Gate', 'Template', 'Pruning']);
    expect(texts(root, '.footer')).toEqual(['Built entirely by decisions.']);
  });
});
