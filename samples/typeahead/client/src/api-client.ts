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

import type {
  FallbackRequest,
  FallbackResponse,
  HealthResponse,
  RpcFunctionResponse,
  TypeaheadRequest,
  TypeaheadResponse,
} from './types.js';

/** Delay before the Express fallback request is sent, in milliseconds. */
export const DEFAULT_FALLBACK_DELAY_MS = 600;

const JSON_HEADERS: Readonly<Record<string, string>> = {
  'Accept': 'application/json',
  'Content-Type': 'application/json',
};

/** Error thrown when the typeahead server answers with a non-2xx status. */
export class ApiError extends Error {
  /** The HTTP status code of the response. */
  readonly status: number;

  /**
   * The machine-readable error code from the response body.
   *
   * Falls back to `HTTP_<status>` when the body carries no `code`.
   */
  readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

/** Construction options for {@link TypeaheadApiClient}. */
export interface TypeaheadApiClientOptions {
  /** The URL prefix placed before every `/api/...` path. Defaults to `''`. */
  baseUrl?: string;
  /** The `fetch` implementation to use. Defaults to the global `fetch`. */
  fetchImpl?: typeof fetch;
  /** The default fallback debounce, in milliseconds. Defaults to 600. */
  fallbackDelayMs?: number;
}

/** Callbacks for one {@link TypeaheadApiClient.enqueueTypeahead} request. */
export interface TypeaheadCallbacks {
  /**
   * Receives a response that is still current.
   *
   * `seq` is the sequence number of the request, and grows with every request
   * the client sends.
   */
  onResult: (res: TypeaheadResponse, seq: number) => void;
  /** Receives the failure of a request that is still current. */
  onError: (err: unknown) => void;
}

/** Callbacks for one {@link TypeaheadApiClient.scheduleFallback} request. */
export interface FallbackCallbacks {
  /** Runs when the debounce ends, just before the request is sent. */
  onStart?: () => void;
  /** Receives the fallback response, unless the request was cancelled. */
  onResult: (res: FallbackResponse) => void;
  /** Receives a failure other than a cancellation. */
  onError: (err: unknown) => void;
}

interface TypeaheadJob {
  getLatestRequest: () => TypeaheadRequest;
  callbacks: TypeaheadCallbacks;
}

function stringField(body: unknown, key: string): string | null {
  if (typeof body !== 'object' || body === null) return null;
  const value = (body as Record<string, unknown>)[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

async function readJsonBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function toApiError(response: Response): Promise<ApiError> {
  const body = await readJsonBody(response);
  const message =
    stringField(body, 'error') ??
    stringField(body, 'detail') ??
    `Request failed with HTTP ${response.status}.`;
  const code = stringField(body, 'code') ?? `HTTP_${response.status}`;
  return new ApiError(message, response.status, code);
}

function isAbortError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as {name?: unknown}).name === 'AbortError';
}

/**
 * HTTP client for the typeahead demo server.
 *
 * Besides one method per endpoint, the client owns the two request policies
 * that keep the card stable while the user types:
 *
 * - {@link enqueueTypeahead} keeps at most one `/api/typeahead` request in
 *   flight and drops responses that are no longer current.
 * - {@link scheduleFallback} debounces the slower `/api/fallback` request and
 *   aborts it when {@link cancelFallback} runs.
 *
 * Every request is sent with `credentials: 'same-origin'`, because the server
 * identifies the session with a cookie.
 */
export class TypeaheadApiClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly fallbackDelayMs: number;

  private typeaheadInFlight = false;
  private queuedTypeahead: TypeaheadJob | null = null;
  private nextSeq = 0;
  private renderedSeq = 0;

  private fallbackTimer: ReturnType<typeof setTimeout> | null = null;
  private fallbackAbort: AbortController | null = null;

  constructor(options: TypeaheadApiClientOptions = {}) {
    this.baseUrl = options.baseUrl ?? '';
    // The global is looked up on each call, so that the client can be built
    // before `fetch` is replaced (for example by a test or a polyfill).
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    this.fallbackDelayMs = options.fallbackDelayMs ?? DEFAULT_FALLBACK_DELAY_MS;
  }

  /**
   * The sequence number at or below which typeahead responses are dropped.
   *
   * This is the sequence number of the last response passed to `onResult`, or
   * of the last request sent before {@link resetSequence} ran.
   */
  get lastRenderedSeq(): number {
    return this.renderedSeq;
  }

  /** Fetches the server status and the active decision backend. */
  async fetchHealth(): Promise<HealthResponse> {
    return this.requestJson<HealthResponse>('/api/health', {
      method: 'GET',
      credentials: 'same-origin',
      headers: {Accept: 'application/json'},
    });
  }

  /**
   * Runs one typeahead turn.
   *
   * Throws an {@link ApiError} when the server answers with a non-2xx status.
   * Prefer {@link enqueueTypeahead} for keystrokes: this method applies no
   * queueing and no ordering.
   */
  async postTypeahead(req: TypeaheadRequest): Promise<TypeaheadResponse> {
    return this.postJson<TypeaheadResponse>('/api/typeahead', req);
  }

  /**
   * Sends a `callAgentFunction` envelope to the validation endpoint.
   *
   * Throws an {@link ApiError} when the server answers with a non-2xx status.
   */
  async postFunction(envelope: unknown): Promise<RpcFunctionResponse> {
    return this.postJson<RpcFunctionResponse>('/api/a2ui/function', envelope);
  }

  /**
   * Requests a typeahead turn for the latest text, one request at a time.
   *
   * When no request is in flight, one starts at once. Otherwise the call
   * replaces any queued follow-up, and a single follow-up starts when the
   * request in flight settles. `getLatestRequest` is read when a request
   * starts, so the follow-up always carries the newest text.
   *
   * A response or failure is dropped, with no callback, when its sequence
   * number is not above {@link lastRenderedSeq}. An exception thrown by
   * `getLatestRequest` or `onResult` is passed to `onError`.
   */
  enqueueTypeahead(getLatestRequest: () => TypeaheadRequest, callbacks: TypeaheadCallbacks): void {
    this.queuedTypeahead = {getLatestRequest, callbacks};
    if (!this.typeaheadInFlight) {
      void this.drainTypeaheadQueue();
    }
  }

  /**
   * Drops every typeahead request made so far.
   *
   * The response of the request in flight is discarded, and a queued
   * follow-up is never sent. Call this when the composer is cleared or the
   * surface is reset. Requests enqueued afterwards are delivered as usual.
   */
  resetSequence(): void {
    this.renderedSeq = this.nextSeq;
    this.queuedTypeahead = null;
  }

  /**
   * Sends an Express fallback request after a quiet period.
   *
   * Replaces any fallback that is waiting or in flight. After `delayMs`
   * (600 ms unless the constructor set another default), `onStart` runs and
   * `/api/fallback` is requested. An exception thrown by `onStart` or
   * `onResult` is passed to `onError`.
   */
  scheduleFallback(
    req: FallbackRequest,
    callbacks: FallbackCallbacks,
    delayMs: number = this.fallbackDelayMs,
  ): void {
    this.cancelFallback();
    this.fallbackTimer = setTimeout(() => {
      this.fallbackTimer = null;
      void this.runFallback(req, callbacks);
    }, delayMs);
  }

  /**
   * Cancels the fallback that is waiting or in flight, if any.
   *
   * A request in flight is aborted. Neither `onResult` nor `onError` runs for
   * a cancelled fallback.
   */
  cancelFallback(): void {
    if (this.fallbackTimer !== null) {
      clearTimeout(this.fallbackTimer);
      this.fallbackTimer = null;
    }
    this.fallbackAbort?.abort();
    this.fallbackAbort = null;
  }

  private async drainTypeaheadQueue(): Promise<void> {
    this.typeaheadInFlight = true;
    try {
      while (this.queuedTypeahead !== null) {
        const job = this.queuedTypeahead;
        this.queuedTypeahead = null;
        await this.runTypeaheadJob(job);
      }
    } finally {
      this.typeaheadInFlight = false;
    }
  }

  private async runTypeaheadJob(job: TypeaheadJob): Promise<void> {
    this.nextSeq += 1;
    const seq = this.nextSeq;
    let res: TypeaheadResponse;
    try {
      res = await this.postTypeahead(job.getLatestRequest());
    } catch (err) {
      if (seq > this.renderedSeq) {
        job.callbacks.onError(err);
      }
      return;
    }
    if (seq <= this.renderedSeq) return;
    this.renderedSeq = seq;
    try {
      job.callbacks.onResult(res, seq);
    } catch (err) {
      job.callbacks.onError(err);
    }
  }

  private async runFallback(req: FallbackRequest, callbacks: FallbackCallbacks): Promise<void> {
    const controller = new AbortController();
    this.fallbackAbort = controller;
    try {
      callbacks.onStart?.();
      const res = await this.postJson<FallbackResponse>('/api/fallback', req, controller.signal);
      if (controller.signal.aborted) return;
      callbacks.onResult(res);
    } catch (err) {
      if (controller.signal.aborted || isAbortError(err)) return;
      callbacks.onError(err);
    } finally {
      if (this.fallbackAbort === controller) {
        this.fallbackAbort = null;
      }
    }
  }

  private postJson<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
    const init: RequestInit = {
      method: 'POST',
      credentials: 'same-origin',
      headers: JSON_HEADERS,
      body: JSON.stringify(body),
    };
    if (signal !== undefined) {
      init.signal = signal;
    }
    return this.requestJson<T>(path, init);
  }

  private async requestJson<T>(path: string, init: RequestInit): Promise<T> {
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, init);
    if (!response.ok) {
      throw await toApiError(response);
    }
    return (await response.json()) as T;
  }
}
