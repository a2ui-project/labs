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

import {describe, expect, it, vi} from 'vitest';

import {
  cspViolationMessage,
  forwardConsole,
  RateLimiter,
  toErrorDetails,
  toLoggable,
  watchCspViolations,
  watchUncaughtErrors,
} from './diagnostics.js';
import {FakeHost} from './testing/fake_host.js';

describe('RateLimiter', () => {
  it('allows `limit` events per second', () => {
    let time = 0;
    const limiter = new RateLimiter(2, () => time);

    expect([limiter.tryAcquire(), limiter.tryAcquire(), limiter.tryAcquire()]).toEqual([
      true,
      true,
      false,
    ]);
    time = 1000;
    expect(limiter.tryAcquire()).toBe(true);
  });
});

describe('toLoggable', () => {
  it('keeps JSON values, summarizes errors, drops forbidden prototype keys, and truncates deep or long values', () => {
    expect(toLoggable({a: [1, 'x', null, true]})).toEqual({a: [1, 'x', null, true]});
    expect(toLoggable(new TypeError('bad'))).toEqual({name: 'TypeError', message: 'bad'});
    expect(toLoggable({a: {b: {c: {d: 1}}}})).toEqual({a: {b: {c: '{…}'}}});
    expect((toLoggable('x'.repeat(3000)) as string).length).toBe(2001);
    expect(toLoggable(undefined)).toBe('undefined');

    const unsafe = JSON.parse(
      '{"__proto__":{"polluted":true},"constructor":"x","prototype":"y","ok":1}',
    );
    const cleaned = toLoggable(unsafe) as Record<string, unknown>;
    expect(Object.getOwnPropertyNames(cleaned)).toEqual(['ok']);
    expect(cleaned['ok']).toBe(1);
  });

  it('stringifies non-finite numbers, truncates long Error text, and breaks cycles', () => {
    expect(toLoggable(Number.NaN)).toBe('NaN');
    expect(toLoggable(Number.POSITIVE_INFINITY)).toBe('Infinity');
    expect(toLoggable(Number.NEGATIVE_INFINITY)).toBe('-Infinity');

    const longErr = new Error('x'.repeat(2500));
    const loggedErr = toLoggable(longErr) as {name: string; message: string};
    expect(loggedErr.message.length).toBe(2001);
    expect(loggedErr.message.endsWith('…')).toBe(true);

    const cyclic: Record<string, unknown> = {label: 'root'};
    cyclic['self'] = cyclic;
    expect(toLoggable(cyclic)).toEqual({label: 'root', self: '[Circular]'});

    const shared = {v: 1};
    expect(toLoggable([shared, shared])).toEqual([{v: 1}, {v: 1}]);
  });
});

describe('toErrorDetails', () => {
  it('extracts message and stack, applies optional context and formatter', () => {
    const err = new Error('raw');
    const details = toErrorDetails(err, 'Writing /x failed', msg => `formatted:${msg}`);

    expect(details.message).toBe('Writing /x failed: formatted:raw');
    expect(details.stack).toBe(err.stack);
    expect(toErrorDetails('plain')).toEqual({message: 'plain'});
  });
});

describe('cspViolationMessage', () => {
  it('gives specific guidance for known directives and a general fallback otherwise', () => {
    expect(cspViolationMessage('connect-src', 'https://api.example/')).toContain(
      'Apps have no network access',
    );
    expect(cspViolationMessage('script-src', 'https://cdn.example/a.js')).toContain(
      "Apps can load only the runtime's own modules",
    );
  });
});

describe('forwardConsole', () => {
  it('forwards console calls as ui/log notifications and restores originals on cleanup', () => {
    const host = new FakeHost();
    const client = host.createClient();
    const localCalls: Array<[string, unknown[]]> = [];
    const fakeConsole = {
      debug: (...args: unknown[]) => localCalls.push(['debug', args]),
      info: (...args: unknown[]) => localCalls.push(['info', args]),
      warn: (...args: unknown[]) => localCalls.push(['warn', args]),
      error: (...args: unknown[]) => localCalls.push(['error', args]),
      log: (...args: unknown[]) => localCalls.push(['log', args]),
    } as unknown as Console;

    const restore = forwardConsole(client, fakeConsole);
    fakeConsole.log('hello', new Error('oops'));
    fakeConsole.warn('careful');
    restore();
    fakeConsole.info('after restore');

    expect(localCalls.map(([level]) => level)).toEqual(['log', 'warn', 'info']);
    expect(host.received).toEqual([
      {
        jsonrpc: '2.0',
        method: 'ui/log',
        params: {level: 'info', args: ['hello', {name: 'Error', message: 'oops'}]},
      },
      {
        jsonrpc: '2.0',
        method: 'ui/log',
        params: {level: 'warn', args: ['careful']},
      },
    ]);
  });
  it('swallows getter errors during forwarding without breaking the local console call', () => {
    const host = new FakeHost();
    const client = host.createClient();
    const localCalls: unknown[] = [];
    const fakeConsole = {
      debug: () => {},
      info: () => {},
      warn: () => {},
      error: () => {},
      log: (...args: unknown[]) => localCalls.push(args),
    } as unknown as Console;
    const exploding = Object.defineProperty({}, 'bad', {
      enumerable: true,
      get() {
        throw new Error('getter boom');
      },
    });

    const restore = forwardConsole(client, fakeConsole);
    expect(() => fakeConsole.log(exploding)).not.toThrow();
    restore();
    expect(localCalls).toHaveLength(1);
    expect(host.received).toEqual([]);
  });

  it('skips missing methods on a partial custom console and restores only wrapped methods', () => {
    const host = new FakeHost();
    const client = host.createClient();
    const localCalls: unknown[] = [];
    const origWarn = (...args: unknown[]) => localCalls.push(args);
    const partialConsole = {warn: origWarn} as unknown as Console;

    const restore = forwardConsole(client, partialConsole);
    partialConsole.warn('careful');
    expect('debug' in partialConsole).toBe(false);
    expect('log' in partialConsole).toBe(false);

    restore();
    expect(partialConsole.warn).toBe(origWarn);
    expect('log' in partialConsole).toBe(false);
    expect(localCalls).toEqual([['careful']]);
    expect(host.received).toEqual([
      {
        jsonrpc: '2.0',
        method: 'ui/log',
        params: {level: 'warn', args: ['careful']},
      },
    ]);
  });
});

describe('watchUncaughtErrors', () => {
  it('reports error with line/column and unhandledrejection events until stopped', () => {
    const reportError = vi.fn();
    const target = new EventTarget() as unknown as Window;
    const stop = watchUncaughtErrors({reportError}, target, msg => `fmt:${msg}`);

    const errEvent = Object.assign(new Event('error'), {
      error: new Error('boom'),
      lineno: 12,
      colno: 5,
    });
    const rejEvent = Object.assign(new Event('unhandledrejection'), {reason: 'nope'});
    target.dispatchEvent(errEvent);
    target.dispatchEvent(rejEvent);
    stop();
    target.dispatchEvent(errEvent);

    expect(reportError).toHaveBeenCalledTimes(2);
    expect(reportError.mock.calls[0][0]).toBe('runtime');
    expect(reportError.mock.calls[0][1]).toMatchObject({message: 'fmt:boom', line: 12, column: 5});
    expect(reportError.mock.calls[1]).toEqual([
      'runtime',
      {message: 'Unhandled rejection: fmt:nope'},
    ]);
  });
});

describe('watchCspViolations', () => {
  function violation(effectiveDirective: string, blockedURI: string): Event {
    return Object.assign(new Event('securitypolicyviolation'), {
      effectiveDirective,
      violatedDirective: effectiveDirective,
      blockedURI,
    });
  }

  it('reports each distinct violation once as a csp error, at most 5 per second', () => {
    const reportError = vi.fn();
    const target = document.implementation.createHTMLDocument('csp');
    const stop = watchCspViolations({reportError}, target);

    target.dispatchEvent(violation('connect-src', 'https://api.example/price'));
    target.dispatchEvent(violation('connect-src', 'https://api.example/price'));
    for (let index = 0; index < 10; index++) {
      target.dispatchEvent(violation('img-src', `https://img.example/${index}.png`));
    }
    stop();

    expect(reportError).toHaveBeenCalledTimes(5);
    expect(reportError.mock.calls[0]).toEqual([
      'csp',
      {
        message: expect.stringMatching(
          /^The content security policy blocked https:\/\/api\.example\/price \(connect-src\)\./,
        ),
        blockedUri: 'https://api.example/price',
        directive: 'connect-src',
      },
    ]);
  });
});
