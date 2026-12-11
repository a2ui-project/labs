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

/**
 * Host side of the embedded web app bridge for one frame: answers the app's JSON-RPC requests on
 * top of a {@link FrameHost} and pushes data model and theme changes, as `docs/bridge_protocol.md`
 * specifies.
 */

import {
  deepEqual,
  isMessageFromFrame,
  isSandboxProxyReadyMessage,
  validateMessagePayload,
  type FrameHost,
  type FrameHostSubscription,
  type MessageListenerTarget,
} from '@a2ui/sandbox';

import {
  APP_INITIALIZE_METHOD,
  AppBridgeErrorCode,
  BRIDGE_PROTOCOL_VERSION,
  MAX_DIAGNOSTICS_PER_SECOND,
  type ThemeTokens,
} from '../shared/protocol.js';
import {hasForbiddenSegment, isNameAllowed, isPathAllowed} from './allowlist.js';

export {
  APP_INITIALIZE_METHOD,
  AppBridgeErrorCode,
  BRIDGE_PROTOCOL_VERSION,
  MAX_DIAGNOSTICS_PER_SECOND,
};

const LOG_PREFIX = '[AppBridge]';

/** Most `action/dispatch` requests accepted per second (section 3.7). */
export const MAX_ACTIONS_PER_SECOND = 5;

/** Most active data subscriptions allowed per session (section 8). */
export const MAX_SUBSCRIPTIONS = 256;

/** Most concurrent in-flight `function/call` requests allowed per session (section 8). */
export const MAX_IN_FLIGHT_FUNCTION_CALLS = 32;

/** Timings of `ui/rendered`, in milliseconds since the app document's time origin. */
export interface AppTimings {
  readonly runtimeReady?: number;
  readonly initialized?: number;
  readonly compiled?: number;
  readonly rendered?: number;
  readonly transpileMs?: number;
}

/** A `ui/error` from the app. */
export interface AppError {
  readonly phase: string;
  readonly message: string;
  readonly stack?: string;
  readonly line?: number;
  readonly column?: number;
  readonly blockedUri?: string;
  readonly directive?: string;
}

/**
 * Why the bridge refused a message: a path, function or action outside its allowlist, a
 * payload over the limits of section 8, an action without a user gesture, or an action over the
 * rate limit.
 */
export type AppDenialReason =
  | 'path'
  | 'function'
  | 'action'
  | 'payload'
  | 'userGesture'
  | 'rateLimit';

/** An {@link AppBridgeEvent} without the `frameId` the bridge adds. */
type AppBridgeEventBody =
  | {
      readonly type: 'message';
      readonly direction: 'in' | 'out';
      readonly message: Readonly<Record<string, unknown>>;
      readonly time: number;
    }
  | {readonly type: 'ready'; readonly time: number}
  | {
      readonly type: 'rendered';
      readonly timings: AppTimings;
      /** Host time from the proxy's ready message (or the bridge start) to `ui/rendered`. */
      readonly frameReadyToRenderedMs: number;
    }
  | {readonly type: 'error'; readonly error: AppError}
  | {readonly type: 'log'; readonly level: string; readonly args: readonly unknown[]}
  | {
      readonly type: 'denied';
      readonly reason: AppDenialReason;
      /** The refused method; absent for a message too malformed to have one. */
      readonly method?: string;
      /** The refused path or function or action name, when there is one. */
      readonly target?: string;
      /** The error code the app got, or would get for a refused notification. */
      readonly code: number;
      readonly message: string;
      readonly time: number;
    };

/**
 * What the bridge reports to the page, for logs, panels and tests. `frameId` tells the frames of
 * a page apart: the host element typically sets it to the surface id and the component id.
 */
export type AppBridgeEvent = AppBridgeEventBody & {readonly frameId?: string};

/** How the bridge reaches the frame. */
export interface AppBridgeTransport {
  send(message: Readonly<Record<string, unknown>>): void;
  /** Calls `handler` with every message from the frame; returns a function that stops. */
  listen(handler: (message: unknown) => void): () => void;
}

/**
 * The transport to the sandbox proxy in `frame`: posts to the proxy window with its origin as
 * the target, and accepts only messages from that window and origin.
 */
export function createFrameTransport(
  frame: HTMLIFrameElement,
  sandboxOrigin: string,
  target: MessageListenerTarget = window,
): AppBridgeTransport {
  return {
    send: message => frame.contentWindow?.postMessage(message, sandboxOrigin),
    listen: handler => {
      const listener = (event: Event) => {
        if (event instanceof MessageEvent && isMessageFromFrame(event, frame, sandboxOrigin)) {
          handler(event.data);
        }
      };
      target.addEventListener('message', listener);
      return () => target.removeEventListener('message', listener);
    },
  };
}

/**
 * The component properties the bridge reads on every request. An absent list allows nothing
 * (section 4).
 */
export interface AppBridgeProps {
  readonly dataPaths?: readonly string[];
  readonly functions?: readonly string[];
  readonly actions?: readonly string[];
}

/** Whether the host page has transient user activation, which a click in the frame gives it. */
function hasTransientUserActivation(): boolean {
  return navigator.userActivation?.isActive ?? false;
}

/** Inputs of {@link AppBridge}. */
export interface AppBridgeOptions {
  readonly transport: AppBridgeTransport;
  /** Identifies the frame in every {@link AppBridgeEvent}; defaults to `''`. */
  readonly frameId?: string;
  /** The surface side: data model, functions and actions. */
  readonly host: FrameHost;
  /** The component's current allowlists. */
  readonly getProps: () => AppBridgeProps;
  /** The theme tokens to send in `app/initialize`. */
  readonly getTheme: () => ThemeTokens;
  /** The frame's size, sent in `app/initialize`. */
  readonly getContainerSize: () => {width: number; height: number};
  /** Applies a `ui/resize` request. */
  readonly onResize?: (height: number, width?: number) => void;
  /** Receives every {@link AppBridgeEvent}. */
  readonly onEvent?: (event: AppBridgeEvent) => void;
  /** Clock for latency measurements and rate limits; defaults to `performance.now`. */
  readonly now?: () => number;
  /**
   * Whether the user is interacting with the page right now, checked for every
   * `action/dispatch`. Defaults to `navigator.userActivation.isActive`, which is false in
   * browsers without the User Activation API.
   */
  readonly hasUserActivation?: () => boolean;
}

interface JsonRpcRequest {
  readonly id: string | number;
  readonly method: string;
  readonly params: Record<string, unknown>;
}

/** An error the request handlers throw to answer with a JSON-RPC error. */
class RequestError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: Record<string, unknown>,
  ) {
    super(message);
  }
}

/** A {@link RequestError} for a refusal, which the bridge also reports as a `denied` event. */
class RequestDenied extends RequestError {
  constructor(
    readonly reason: AppDenialReason,
    code: number,
    message: string,
    readonly target?: string,
  ) {
    super(code, message, target === undefined ? undefined : {[targetKey(reason)]: target});
  }
}

/** The `data` key of a refused target: `path` for paths, `name` for functions and actions. */
function targetKey(reason: AppDenialReason): string {
  return reason === 'path' || reason === 'payload' ? 'path' : 'name';
}

/** Counts events in a sliding one-second window. */
class RateLimiter {
  private readonly timestamps: number[] = [];

  constructor(
    private readonly limitPerSecond: number,
    private readonly now: () => number,
  ) {}

  /** Counts one event; returns whether it is within the limit. */
  allow(): boolean {
    const time = this.now();
    while (this.timestamps.length > 0 && time - this.timestamps[0] >= 1000) {
      this.timestamps.shift();
    }
    if (this.timestamps.length >= this.limitPerSecond) {
      return false;
    }
    this.timestamps.push(time);
    return true;
  }
}

interface PathSubscription {
  readonly subscription: FrameHostSubscription;
  /** The value the app last received for the path; `undefined` when it holds nothing. */
  last: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPlainObject(value: object): boolean {
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto === null || proto === Object.prototype) {
    return true;
  }
  return (
    Object.getPrototypeOf(proto) === null &&
    Object.prototype.toString.call(value) === '[object Object]'
  );
}

function findNonJsonArray(items: readonly unknown[]): string | undefined {
  for (let index = 0; index < items.length; index++) {
    if (!Object.hasOwn(items, index) || items[index] === undefined) {
      return 'Non-JSON array element (undefined)';
    }
    const bad = findNonJsonPayload(items[index]);
    if (bad) {
      return bad;
    }
  }
  return undefined;
}

function requestedPaths(params: Record<string, unknown>): Set<string> {
  if (!Array.isArray(params['paths'])) {
    return new Set();
  }
  return new Set(params['paths'].filter((path): path is string => typeof path === 'string'));
}

/** Rejects non-JSON structured-clone values (for example `ArrayBuffer`, `Blob`, `Map`, `Set`, `NaN`). */
function findNonJsonPayload(value: unknown): string | undefined {
  if (
    value === undefined ||
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean'
  ) {
    return undefined;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? undefined : `Non-JSON number (${String(value)})`;
  }
  if (typeof value !== 'object') {
    return `Non-JSON value of type ${typeof value}`;
  }
  if (Array.isArray(value)) {
    return findNonJsonArray(value);
  }
  if (!isPlainObject(value)) {
    return `Non-JSON object (${Object.prototype.toString.call(value)})`;
  }
  for (const child of Object.values(value as Record<string, unknown>)) {
    const bad = findNonJsonPayload(child);
    if (bad) {
      return bad;
    }
  }
  return undefined;
}

function validateIncomingPayload(message: Record<string, unknown>): string | undefined {
  const security = validateMessagePayload(message);
  if (!security.valid) {
    return security.reason;
  }
  return findNonJsonPayload(message);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function snapshot(value: unknown): unknown {
  return value === undefined ? undefined : structuredClone(value);
}

/** Returns `{value}` for a present value and `{}` for `undefined`, as the protocol encodes it. */
function valueField(value: unknown): {value?: unknown} {
  return value === undefined ? {} : {value};
}

function optionalFiniteNumber(raw: Record<string, unknown>, key: string): number | undefined {
  const value = raw[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function optionalString(raw: Record<string, unknown>, key: string): string | undefined {
  const value = raw[key];
  return typeof value === 'string' ? value : undefined;
}

function readTimings(raw: unknown): AppTimings {
  if (!isRecord(raw)) {
    return {};
  }
  const runtimeReady = optionalFiniteNumber(raw, 'runtimeReady');
  const initialized = optionalFiniteNumber(raw, 'initialized');
  const compiled = optionalFiniteNumber(raw, 'compiled');
  const rendered = optionalFiniteNumber(raw, 'rendered');
  const transpileMs = optionalFiniteNumber(raw, 'transpileMs');
  return {
    ...(runtimeReady !== undefined ? {runtimeReady} : {}),
    ...(initialized !== undefined ? {initialized} : {}),
    ...(compiled !== undefined ? {compiled} : {}),
    ...(rendered !== undefined ? {rendered} : {}),
    ...(transpileMs !== undefined ? {transpileMs} : {}),
  };
}

function readAppError(params: Record<string, unknown>): AppError {
  const stack = optionalString(params, 'stack');
  const line = optionalFiniteNumber(params, 'line');
  const column = optionalFiniteNumber(params, 'column');
  const blockedUri = optionalString(params, 'blockedUri');
  const directive = optionalString(params, 'directive');
  return {
    phase: optionalString(params, 'phase') ?? 'runtime',
    message: optionalString(params, 'message') ?? 'Unknown error',
    ...(stack !== undefined ? {stack} : {}),
    ...(line !== undefined ? {line} : {}),
    ...(column !== undefined ? {column} : {}),
    ...(blockedUri !== undefined ? {blockedUri} : {}),
    ...(directive !== undefined ? {directive} : {}),
  };
}

/**
 * Connects one embedded web app frame to its surface. {@link start} listens to the frame;
 * {@link dispose} drops the subscriptions and stops listening. An instance serves one app
 * document: the host creates a new bridge whenever the frame content or context changes.
 */
export class AppBridge {
  private stopListening: (() => void) | null = null;
  private sessionId = 0;
  private initialized = false;
  private initializePending = false;
  private inFlightFunctionCalls = 0;
  private readonly subscriptions = new Map<string, PathSubscription>();
  /** The path the app is writing right now; changes to it are the app's own (echo). */
  private writingPath: string | null = null;
  private readyAt: number;
  private readonly now: () => number;
  private readonly errorLimiter: RateLimiter;
  private readonly logLimiter: RateLimiter;
  private readonly actionsLimiter: RateLimiter;

  constructor(private readonly options: AppBridgeOptions) {
    this.now = options.now ?? (() => performance.now());
    this.readyAt = this.now();
    this.errorLimiter = new RateLimiter(MAX_DIAGNOSTICS_PER_SECOND, this.now);
    this.logLimiter = new RateLimiter(MAX_DIAGNOSTICS_PER_SECOND, this.now);
    this.actionsLimiter = new RateLimiter(MAX_ACTIONS_PER_SECOND, this.now);
  }

  /** Starts listening to the frame. */
  start(): void {
    if (this.stopListening) {
      return;
    }
    this.sessionId++;
    this.readyAt = this.now();
    this.stopListening = this.options.transport.listen(message => this.handleMessage(message));
  }

  /** Stops listening and unsubscribes from every path. */
  dispose(): void {
    this.stopListening?.();
    this.stopListening = null;
    this.resetSession();
  }

  private clearSubscriptions(): void {
    for (const {subscription} of this.subscriptions.values()) {
      subscription.unsubscribe();
    }
    this.subscriptions.clear();
  }

  private resetSession(): void {
    this.sessionId++;
    this.initialized = false;
    this.initializePending = false;
    this.inFlightFunctionCalls = 0;
    this.clearSubscriptions();
  }

  private isActiveSession(activeSession: number): boolean {
    return this.stopListening !== null && this.sessionId === activeSession;
  }

  /** Sends `theme/changed`, once the app is initialized. */
  sendTheme(theme: ThemeTokens): void {
    if (this.initialized) {
      this.send({jsonrpc: '2.0', method: 'theme/changed', params: {...theme}});
    }
  }

  private handleMessage(message: unknown): void {
    if (isSandboxProxyReadyMessage(message, 'a2ui')) {
      this.resetSession();
      this.readyAt = this.now();
      this.emit({type: 'ready', time: this.readyAt});
      return;
    }
    if (isSandboxProxyReadyMessage(message, 'mcp')) {
      return;
    }
    if (!isRecord(message) || message['jsonrpc'] !== '2.0') {
      return;
    }
    const {id, method} = message;
    const hasRequestId = typeof id === 'string' || (typeof id === 'number' && Number.isFinite(id));
    const isRequest = typeof method === 'string' && hasRequestId;
    const payloadError = validateIncomingPayload(message);
    if (payloadError !== undefined) {
      this.rejectPayload(payloadError, method, isRequest ? (id as string | number) : undefined);
      return;
    }
    this.emit({type: 'message', direction: 'in', message, time: this.now()});
    this.routeJsonRpcMessage(message, id, method, hasRequestId, isRequest);
  }

  private rejectPayload(
    failureReason: string,
    method: unknown,
    requestId: string | number | undefined,
  ): void {
    console.warn(`${LOG_PREFIX} Message rejected:`, failureReason);
    const reason = `Message rejected: ${failureReason}`;
    this.emitDenied({
      reason: 'payload',
      ...(typeof method === 'string' ? {method} : {}),
      code: AppBridgeErrorCode.PayloadRejected,
      message: reason,
    });
    if (requestId !== undefined) {
      this.sendError(requestId, AppBridgeErrorCode.PayloadRejected, reason);
    }
  }

  private routeJsonRpcMessage(
    message: Record<string, unknown>,
    id: unknown,
    method: unknown,
    hasRequestId: boolean,
    isRequest: boolean,
  ): void {
    if ('method' in message && typeof method !== 'string') {
      if (hasRequestId) {
        this.sendError(
          id as string | number,
          AppBridgeErrorCode.InvalidRequest,
          'JSON-RPC method must be a string.',
        );
      }
      return;
    }
    if (typeof method !== 'string') {
      return;
    }
    const rawParams = message['params'];
    if (rawParams !== undefined && !isRecord(rawParams)) {
      if (isRequest) {
        this.sendError(
          id as string | number,
          AppBridgeErrorCode.InvalidParams,
          'JSON-RPC params must be an object.',
        );
      }
      return;
    }
    const params = rawParams ?? {};
    if (isRequest) {
      this.handleRequest({id: id as string | number, method, params});
    } else if (id === undefined) {
      this.handleNotification(method, params);
    }
  }

  private countAllowedPaths(
    paths: ReadonlySet<string>,
    dataPaths: readonly string[] | undefined,
  ): number {
    let count = 0;
    for (const path of paths) {
      if (!hasForbiddenSegment(path) && isPathAllowed(path, dataPaths)) {
        count++;
      }
    }
    return count;
  }

  private canInitialize(params: Record<string, unknown>): boolean {
    if (params['protocolVersion'] !== BRIDGE_PROTOCOL_VERSION) {
      return false;
    }
    const {dataPaths} = this.options.getProps();
    return this.countAllowedPaths(requestedPaths(params), dataPaths) <= MAX_SUBSCRIPTIONS;
  }

  private handleRequest(request: JsonRpcRequest): void {
    const isValidInit =
      request.method === APP_INITIALIZE_METHOD && this.canInitialize(request.params);
    if (isValidInit) {
      if (this.initialized || this.initializePending) {
        this.resetSession();
      }
      this.initializePending = true;
    }
    const activeSession = this.sessionId;
    Promise.resolve()
      .then(() => {
        if (!this.isActiveSession(activeSession)) {
          return undefined;
        }
        if (isValidInit) {
          this.initializePending = false;
        }
        return this.dispatchRequest(request);
      })
      .then(
        result => {
          if (result !== undefined && this.isActiveSession(activeSession)) {
            this.send({jsonrpc: '2.0', id: request.id, result});
          }
        },
        (error: unknown) => {
          if (this.isActiveSession(activeSession)) {
            this.handleRequestError(request, error);
          }
        },
      );
  }

  private handleRequestError(request: JsonRpcRequest, error: unknown): void {
    if (error instanceof RequestDenied) {
      this.emitDenied({
        reason: error.reason,
        method: request.method,
        ...(error.target === undefined ? {} : {target: error.target}),
        code: error.code,
        message: error.message,
      });
    }
    if (error instanceof RequestError) {
      this.sendError(request.id, error.code, error.message, error.data);
      return;
    }
    console.error(`${LOG_PREFIX} ${request.method} failed:`, error);
    this.sendError(request.id, AppBridgeErrorCode.InternalError, 'Internal host error.');
  }

  private async dispatchRequest(request: JsonRpcRequest): Promise<Record<string, unknown>> {
    const {method, params} = request;
    if (method === APP_INITIALIZE_METHOD) {
      return this.initialize(params);
    }
    if (!this.initialized) {
      throw new RequestError(
        AppBridgeErrorCode.NotInitialized,
        `${method} sent before ${APP_INITIALIZE_METHOD}.`,
      );
    }
    switch (method) {
      case 'data/get':
        return this.getData(params);
      case 'data/set':
        return this.setData(params);
      case 'data/subscribe':
        return valueField(this.subscribe(this.checkedPath(params)));
      case 'data/unsubscribe': {
        const path = this.requirePath(params);
        this.subscriptions.get(path)?.subscription.unsubscribe();
        this.subscriptions.delete(path);
        return {};
      }
      case 'function/call':
        return this.callFunction(params);
      case 'action/dispatch':
        return this.dispatchAction(params);
      default:
        throw new RequestError(AppBridgeErrorCode.MethodNotFound, `Unknown method ${method}`);
    }
  }

  private getData(params: Record<string, unknown>): Record<string, unknown> {
    const path = this.checkedPath(params);
    const value = snapshot(this.options.host.getData(path));
    const entry = this.subscriptions.get(path);
    if (entry) {
      entry.last = value;
    }
    return valueField(value);
  }

  private initialize(params: Record<string, unknown>): Record<string, unknown> {
    if (params['protocolVersion'] !== BRIDGE_PROTOCOL_VERSION) {
      throw new RequestError(
        AppBridgeErrorCode.InvalidParams,
        `Unsupported protocol version ${String(params['protocolVersion'])}; the host speaks ${BRIDGE_PROTOCOL_VERSION}.`,
      );
    }
    const requested = requestedPaths(params);
    const {dataPaths} = this.options.getProps();
    if (this.countAllowedPaths(requested, dataPaths) > MAX_SUBSCRIPTIONS) {
      throw new RequestDenied(
        'payload',
        AppBridgeErrorCode.PayloadRejected,
        `Too many subscriptions: at most ${MAX_SUBSCRIPTIONS} per session.`,
      );
    }
    const dataSnapshot: Record<string, unknown> = {};
    const deniedPaths: string[] = [];
    try {
      for (const path of requested) {
        if (hasForbiddenSegment(path)) {
          deniedPaths.push(path);
          this.emitDenied({
            reason: 'payload',
            method: APP_INITIALIZE_METHOD,
            target: path,
            code: AppBridgeErrorCode.InvalidParams,
            message: `Path ${path} has a forbidden segment.`,
          });
          continue;
        }
        if (!isPathAllowed(path, dataPaths)) {
          deniedPaths.push(path);
          this.emitDenied({
            reason: 'path',
            method: APP_INITIALIZE_METHOD,
            target: path,
            code: AppBridgeErrorCode.PathNotAllowed,
            message: `Path ${path} is not in the app's dataPaths.`,
          });
          continue;
        }
        const value = this.subscribe(path);
        if (value !== undefined) {
          dataSnapshot[path] = value;
        }
      }
      const result = {
        protocolVersion: BRIDGE_PROTOCOL_VERSION,
        theme: {...this.options.getTheme()},
        containerSize: this.options.getContainerSize(),
        dataSnapshot,
        deniedPaths,
      };
      this.initialized = true;
      return result;
    } catch (error) {
      this.clearSubscriptions();
      throw error;
    }
  }

  /** Validates that the `path` param is a string with no forbidden segments. */
  private requirePath(params: Record<string, unknown>): string {
    const path = params['path'];
    if (typeof path !== 'string') {
      throw new RequestError(AppBridgeErrorCode.InvalidParams, 'The path param must be a string.');
    }
    if (hasForbiddenSegment(path)) {
      throw new RequestDenied(
        'payload',
        AppBridgeErrorCode.InvalidParams,
        `Path ${path} has a forbidden segment.`,
        path,
      );
    }
    return path;
  }

  /** Validates the `path` param against the limits and the allowlist. */
  private checkedPath(params: Record<string, unknown>): string {
    const path = this.requirePath(params);
    if (!isPathAllowed(path, this.options.getProps().dataPaths)) {
      throw new RequestDenied(
        'path',
        AppBridgeErrorCode.PathNotAllowed,
        `Path ${path} is not in the app's dataPaths.`,
        path,
      );
    }
    return path;
  }

  /** Subscribes to `path` once per session and returns its current value. */
  private subscribe(path: string): unknown {
    const value = snapshot(this.options.host.getData(path));
    const existing = this.subscriptions.get(path);
    if (existing) {
      existing.last = value;
      return value;
    }
    if (this.subscriptions.size >= MAX_SUBSCRIPTIONS) {
      throw new RequestDenied(
        'payload',
        AppBridgeErrorCode.PayloadRejected,
        `Too many subscriptions: at most ${MAX_SUBSCRIPTIONS} per session.`,
        path,
      );
    }
    const entry: PathSubscription = {
      last: value,
      subscription: this.options.host.subscribeData(path, next =>
        this.handleHostChange(path, next),
      ),
    };
    this.subscriptions.set(path, entry);
    return value;
  }

  private handleHostChange(path: string, value: unknown): void {
    const entry = this.subscriptions.get(path);
    if (!entry) {
      return;
    }
    if (!isPathAllowed(path, this.options.getProps().dataPaths)) {
      return;
    }
    if (path === this.writingPath) {
      // The app's own write: it already holds the value.
      entry.last = snapshot(value);
      return;
    }
    if (deepEqual(entry.last, value)) {
      return;
    }
    entry.last = snapshot(value);
    if (this.initialized) {
      this.send({jsonrpc: '2.0', method: 'data/changed', params: {path, ...valueField(value)}});
    }
  }

  private setData(params: Record<string, unknown>): Record<string, unknown> {
    const path = this.checkedPath(params);
    if (!Object.hasOwn(params, 'value') || params['value'] === undefined) {
      throw new RequestError(AppBridgeErrorCode.InvalidParams, 'data/set requires a value param.');
    }
    const rawSeq = params['seq'];
    if (
      rawSeq !== undefined &&
      (typeof rawSeq !== 'number' || !Number.isInteger(rawSeq) || rawSeq < 0)
    ) {
      throw new RequestError(
        AppBridgeErrorCode.InvalidParams,
        'The seq param must be a non-negative integer.',
      );
    }
    const seq = rawSeq ?? 0;
    const {host} = this.options;
    if (!deepEqual(host.getData(path), params['value'])) {
      this.writingPath = path;
      try {
        host.setData(path, params['value']);
      } finally {
        this.writingPath = null;
      }
    }
    const value = snapshot(host.getData(path));
    const entry = this.subscriptions.get(path);
    if (entry) {
      entry.last = value;
    }
    return {seq, ...valueField(value)};
  }

  private async callFunction(params: Record<string, unknown>): Promise<Record<string, unknown>> {
    const name = params['name'];
    if (typeof name !== 'string') {
      throw new RequestError(AppBridgeErrorCode.InvalidParams, 'The name param must be a string.');
    }
    const args = params['args'] ?? {};
    if (!isRecord(args)) {
      throw new RequestError(AppBridgeErrorCode.InvalidParams, 'The args param must be an object.');
    }
    if (!isNameAllowed(name, this.options.getProps().functions)) {
      throw new RequestDenied(
        'function',
        AppBridgeErrorCode.FunctionNotAllowed,
        `Function ${name} is not in the app's functions.`,
        name,
      );
    }
    if (this.inFlightFunctionCalls >= MAX_IN_FLIGHT_FUNCTION_CALLS) {
      throw new RequestDenied(
        'rateLimit',
        AppBridgeErrorCode.TooManyRequests,
        `Too many concurrent function/call requests (limit ${MAX_IN_FLIGHT_FUNCTION_CALLS}).`,
        name,
      );
    }
    const session = this.sessionId;
    this.inFlightFunctionCalls++;
    try {
      return valueField(await this.options.host.invokeFunction(name, args));
    } catch (error) {
      throw new RequestError(AppBridgeErrorCode.FunctionFailed, errorMessage(error), {name});
    } finally {
      if (this.sessionId === session) {
        this.inFlightFunctionCalls--;
      }
    }
  }

  /**
   * Dispatches an action once it passes the `actions` allowlist, the user gesture check and the
   * rate limit, in that order. The checks run before the first `await`, while the user activation
   * of the click that sent the request is still current.
   */
  private async dispatchAction(params: Record<string, unknown>): Promise<Record<string, unknown>> {
    const name = params['name'];
    const context = params['context'] ?? {};
    if (typeof name !== 'string' || !isRecord(context)) {
      throw new RequestError(
        AppBridgeErrorCode.InvalidParams,
        'action/dispatch needs a string name and an object context.',
      );
    }
    if (!isNameAllowed(name, this.options.getProps().actions)) {
      throw new RequestDenied(
        'action',
        AppBridgeErrorCode.ActionNotAllowed,
        `Action ${name} is not in the app's actions.`,
        name,
      );
    }
    const hasUserActivation = this.options.hasUserActivation ?? hasTransientUserActivation;
    if (!hasUserActivation()) {
      throw new RequestDenied(
        'userGesture',
        AppBridgeErrorCode.ActionNeedsUserGesture,
        `Action ${name} needs a user gesture: dispatch it from a click or key handler, not from an effect or timer.`,
        name,
      );
    }
    if (!this.actionsLimiter.allow()) {
      throw new RequestDenied(
        'rateLimit',
        AppBridgeErrorCode.TooManyRequests,
        `Action ${name} was dropped: at most ${MAX_ACTIONS_PER_SECOND} actions per second.`,
        name,
      );
    }
    try {
      await this.options.host.dispatchAction(name, context);
    } catch (error) {
      throw new RequestError(AppBridgeErrorCode.ActionFailed, errorMessage(error), {name});
    }
    return {};
  }

  private handleNotification(method: string, params: Record<string, unknown>): void {
    switch (method) {
      case 'ui/rendered':
        this.handleRenderedNotification(params);
        return;
      case 'ui/resize':
        this.handleResizeNotification(params);
        return;
      case 'ui/error':
        this.handleErrorNotification(params);
        return;
      case 'ui/log':
        this.handleLogNotification(params);
        return;
      default:
        return;
    }
  }

  private handleRenderedNotification(params: Record<string, unknown>): void {
    const timings = readTimings(params['timings']);
    this.emit({
      type: 'rendered',
      timings,
      frameReadyToRenderedMs: Math.round(this.now() - this.readyAt),
    });
  }

  private handleResizeNotification(params: Record<string, unknown>): void {
    const height = optionalFiniteNumber(params, 'height');
    if (height !== undefined) {
      this.options.onResize?.(height, optionalFiniteNumber(params, 'width'));
    }
  }

  private handleErrorNotification(params: Record<string, unknown>): void {
    if (!this.errorLimiter.allow()) {
      return;
    }
    const error = readAppError(params);
    console.warn(`${LOG_PREFIX} App error (${error.phase}):`, error.message);
    this.emit({type: 'error', error});
  }

  private handleLogNotification(params: Record<string, unknown>): void {
    if (!this.logLimiter.allow()) {
      return;
    }
    const level = optionalString(params, 'level') ?? 'info';
    const args = Array.isArray(params['args']) ? params['args'] : [];
    this.emit({type: 'log', level, args});
  }

  private sendError(
    id: string | number,
    code: number,
    message: string,
    data?: Record<string, unknown>,
  ): void {
    this.send({jsonrpc: '2.0', id, error: {code, message, ...(data ? {data} : {})}});
  }

  private send(message: Record<string, unknown>): void {
    this.emit({type: 'message', direction: 'out', message, time: this.now()});
    this.options.transport.send(message);
  }

  /** Reports a refusal as a `denied` event. */
  private emitDenied(
    denial: Omit<Extract<AppBridgeEventBody, {type: 'denied'}>, 'type' | 'time'>,
  ): void {
    this.emit({type: 'denied', ...denial, time: this.now()});
  }

  private emit(event: AppBridgeEventBody): void {
    try {
      this.options.onEvent?.({...event, frameId: this.options.frameId ?? ''});
    } catch (error) {
      console.error(`${LOG_PREFIX} Event listener failed:`, error);
    }
  }
}
