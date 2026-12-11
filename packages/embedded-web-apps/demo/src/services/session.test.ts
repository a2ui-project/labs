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

import {afterEach, describe, expect, it, vi} from 'vitest';

import {LOAN_FOLLOW_UP, LOAN_USE_CASE, TRIP_USE_CASE} from '../use_cases';
import {DemoSession} from './session';

describe('DemoSession', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('aborts active turns, clears timeout timers, and drops queued repairs on dispose', async () => {
    vi.useFakeTimers();
    const session = new DemoSession();

    const firstTurn = session.send(LOAN_USE_CASE.prompt);
    await vi.runAllTimersAsync();
    await firstTurn;
    expect(session.getTurns()).toHaveLength(1);
    expect(session.getTurns()[0].status).toBe('done');

    const secondTurn = session.send(LOAN_FOLLOW_UP);
    expect(session.busy).toBe(true);
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    // Queue a repair while the second turn is still streaming.
    session.recordAppError('turn-1', {
      surfaceId: 'loan',
      componentId: 'calc',
      phase: 'runtime',
      message: 'boom',
    });

    session.dispose();
    // Active timeout timer and stream abort clean up without waiting for the 180s timeout.
    await secondTurn;

    expect(vi.getTimerCount()).toBe(0);
    expect(session.busy).toBe(false);
    expect(session.getTurns().some(turn => turn.kind === 'repair')).toBe(false);

    // Subsequent send() and recordAppError() calls after disposal are no-ops.
    const countBefore = session.getTurns().length;
    await session.send(TRIP_USE_CASE.prompt);
    session.recordAppError('turn-1', {
      surfaceId: 'loan',
      componentId: 'calc',
      phase: 'runtime',
      message: 'after dispose',
    });
    expect(session.getTurns()).toHaveLength(countBefore);
    expect(session.getTurns()[0].problems).not.toContain('The app failed (runtime): after dispose');
  });

  it('logs cleanly without unhandled rejection when a nullish callAgentFunction fails', async () => {
    const session = new DemoSession();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    try {
      const target = session as unknown as {handleOutboundMessage(message: unknown): void};
      target.handleOutboundMessage({version: '1.0', callAgentFunction: null});
      target.handleOutboundMessage({version: '1.0', callAgentFunction: undefined});

      await new Promise(resolve => setTimeout(resolve, 20));

      expect(unhandled).toEqual([]);
      expect(warnSpy).toHaveBeenCalledTimes(2);
      expect(warnSpy).toHaveBeenCalledWith(
        '[margin] Agent function call failed without functionCallId',
        expect.anything(),
      );
    } finally {
      process.off('unhandledRejection', onUnhandled);
      session.dispose();
    }
  });
});
