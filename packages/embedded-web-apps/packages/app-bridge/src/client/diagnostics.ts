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

import {MAX_DIAGNOSTICS_PER_SECOND} from '../shared/protocol.js';
import type {BridgeClient} from './bridge_client.js';

/** Phase of a `ui/error` notification (bridge protocol section 3.10). */
export type ErrorPhase = 'compile' | 'load' | 'render' | 'runtime' | 'bridge' | 'csp';

/** Fields of a `ui/error` notification besides the phase. */
export interface ErrorDetails {
  readonly message: string;
  readonly stack?: string;
  readonly line?: number;
  readonly column?: number;
  /** Phase `csp`: what the policy blocked (a URL, `inline` or `eval`). */
  readonly blockedUri?: string;
  /** Phase `csp`: the directive that blocked it, for example `connect-src`. */
  readonly directive?: string;
}

/** Sink that reports a `ui/error` notification to the host. */
export interface ErrorReporter {
  reportError(phase: ErrorPhase, details: ErrorDetails): void;
}

export {MAX_DIAGNOSTICS_PER_SECOND};

/** Most `csp` errors sent per second; a repeat of a violation already reported is not sent. */
export const MAX_CSP_ERRORS_PER_SECOND = 5;

/** Allows `limit` events per fixed one-second window. */
export class RateLimiter {
  private windowStart = -Infinity;
  private count = 0;

  constructor(
    private readonly limit: number,
    private readonly clock: () => number = () => Date.now(),
  ) {}

  /** Whether one more event fits in the current second. */
  tryAcquire(): boolean {
    const time = this.clock();
    if (time - this.windowStart >= 1000) {
      this.windowStart = time;
      this.count = 0;
    }
    if (this.count >= this.limit) {
      return false;
    }
    this.count++;
    return true;
  }
}

/**
 * Turns anything thrown into the fields of a `ui/error`, prefixing `context` when given. An
 * optional `formatMessage` hook lets framework runtimes rewrite opaque messages (such as minified
 * framework error codes).
 */
export function toErrorDetails(
  error: unknown,
  context?: string,
  formatMessage?: (message: string) => string,
): ErrorDetails {
  const raw = error instanceof Error ? error.message : String(error);
  const base = formatMessage ? formatMessage(raw) : raw;
  const message = context ? `${context}: ${base}` : base;
  const stack = error instanceof Error ? error.stack : undefined;
  return stack ? {message, stack} : {message};
}

const CSP_HINTS: Readonly<Record<string, string>> = {
  'connect-src':
    'Apps have no network access: get data from agent functions with callFunction ' +
    'instead of fetch, XMLHttpRequest, WebSocket or EventSource.',
  'img-src': 'Apps can show only data: and blob: images: draw with SVG or CSS instead.',
  'media-src': 'Apps can play only data: and blob: media.',
  'frame-src': 'Apps cannot embed frames.',
};

/** The `ui/error` message for a content security policy violation. */
export function cspViolationMessage(directive: string, blockedUri: string): string {
  const hint =
    CSP_HINTS[directive] ??
    "Apps can load only the runtime's own modules, styles and fonts, and nothing from other sites.";
  return `The content security policy blocked ${blockedUri} (${directive}). ${hint}`;
}

const FORBIDDEN_LOG_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

function truncateLogString(value: string): string {
  return value.length > 2000 ? `${value.slice(0, 2000)}…` : value;
}

function toLoggableObject(value: object, depth: number, ancestors: Set<object>): unknown {
  if (ancestors.has(value)) {
    return '[Circular]';
  }
  if (depth >= 3) {
    return Array.isArray(value) ? '[…]' : '{…}';
  }
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      return value.slice(0, 50).map(item => toLoggableValue(item, depth + 1, ancestors));
    }
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value).slice(0, 50)) {
      if (!FORBIDDEN_LOG_KEYS.has(key)) {
        out[key] = toLoggableValue(item, depth + 1, ancestors);
      }
    }
    return out;
  } finally {
    ancestors.delete(value);
  }
}

function toLoggableValue(value: unknown, depth: number, ancestors: Set<object>): unknown {
  if (value instanceof Error) {
    return {name: truncateLogString(value.name), message: truncateLogString(value.message)};
  }
  if (value === null || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : String(value);
  }
  if (typeof value === 'string') {
    return truncateLogString(value);
  }
  if (typeof value !== 'object') {
    return String(value);
  }
  return toLoggableObject(value, depth, ancestors);
}

/** Makes a logged value JSON-safe and small, dropping prototype-pollution keys. */
export function toLoggable(value: unknown, depth = 0): unknown {
  return toLoggableValue(value, depth, new Set<object>());
}

const LEVELS = ['debug', 'info', 'warn', 'error'] as const;

/**
 * Forwards the app's `console` calls to the host as `ui/log`, and still logs them locally.
 * Returns a function that restores the original `console` methods.
 */
export function forwardConsole(client: BridgeClient, target: Console = console): () => void {
  const limiter = new RateLimiter(MAX_DIAGNOSTICS_PER_SECOND);
  const sendLog = (level: string, args: unknown[]) => {
    if (!limiter.tryAcquire()) {
      return;
    }
    try {
      client.notify('ui/log', {level, args: args.map(arg => toLoggable(arg))});
    } catch {
      // Never let diagnostic forwarding break the app's console call.
    }
  };
  const saved: Array<{method: 'debug' | 'info' | 'warn' | 'error' | 'log'; fn: Console['log']}> =
    [];
  for (const level of LEVELS) {
    const orig = target[level];
    if (typeof orig !== 'function') {
      continue;
    }
    saved.push({method: level, fn: orig});
    const bound = orig.bind(target);
    target[level] = (...args: unknown[]) => {
      bound(...args);
      sendLog(level, args);
    };
  }
  const origLog = target.log;
  if (typeof origLog === 'function') {
    saved.push({method: 'log', fn: origLog});
    const boundLog = origLog.bind(target);
    target.log = (...args: unknown[]) => {
      boundLog(...args);
      sendLog('info', args);
    };
  }
  return () => {
    for (const {method, fn} of saved) {
      target[method] = fn;
    }
  };
}

/**
 * Reports uncaught errors and unhandled rejections as `ui/error` with phase `runtime`.
 * Returns a function that removes the listeners.
 */
export function watchUncaughtErrors(
  reporter: ErrorReporter,
  target: Window = window,
  formatMessage?: (message: string) => string,
): () => void {
  const limiter = new RateLimiter(MAX_DIAGNOSTICS_PER_SECOND);
  const onError = (event: ErrorEvent) => {
    if (limiter.tryAcquire()) {
      const base = toErrorDetails(event.error ?? event.message, undefined, formatMessage);
      reporter.reportError('runtime', {
        ...base,
        ...(typeof event.lineno === 'number' && event.lineno > 0 ? {line: event.lineno} : {}),
        ...(typeof event.colno === 'number' && event.colno > 0 ? {column: event.colno} : {}),
      });
    }
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    if (limiter.tryAcquire()) {
      reporter.reportError(
        'runtime',
        toErrorDetails(event.reason, 'Unhandled rejection', formatMessage),
      );
    }
  };
  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onRejection);
  return () => {
    target.removeEventListener('error', onError);
    target.removeEventListener('unhandledrejection', onRejection);
  };
}

/**
 * Reports content security policy violations as `ui/error` with phase `csp`, so a blocked `fetch`
 * or remote script reaches the host instead of only the frame's console. Each distinct
 * violation (directive and blocked URI) is reported once. Returns a function that removes the
 * listener.
 */
export function watchCspViolations(
  reporter: ErrorReporter,
  target: Document = document,
): () => void {
  const limiter = new RateLimiter(MAX_CSP_ERRORS_PER_SECOND);
  const reported = new Set<string>();
  const onViolation = (event: SecurityPolicyViolationEvent) => {
    const directive = event.effectiveDirective || event.violatedDirective;
    const blockedUri = event.blockedURI || 'inline';
    const key = `${directive} ${blockedUri}`;
    if (reported.has(key) || !limiter.tryAcquire()) {
      return;
    }
    reported.add(key);
    reporter.reportError('csp', {
      message: cspViolationMessage(directive, blockedUri),
      blockedUri,
      directive,
    });
  };
  target.addEventListener('securitypolicyviolation', onViolation);
  return () => {
    target.removeEventListener('securitypolicyviolation', onViolation);
  };
}
