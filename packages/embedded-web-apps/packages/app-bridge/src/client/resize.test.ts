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

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

import {watchContentHeight} from './resize.js';

describe('watchContentHeight', () => {
  let element: HTMLDivElement;

  beforeEach(() => {
    element = document.createElement('div');
    document.body.appendChild(element);
  });

  afterEach(() => {
    element.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('returns a no-op cleanup when ResizeObserver is unavailable', () => {
    vi.stubGlobal('ResizeObserver', undefined);
    const onHeight = vi.fn();

    const stop = watchContentHeight(element, onHeight);
    stop();

    expect(onHeight).not.toHaveBeenCalled();
  });

  it('coalesces observations per frame, rounds margins and subpixel rect height, and deduplicates', () => {
    let disconnected = false;
    class FakeResizeObserver {
      static callback: ResizeObserverCallback | undefined;
      constructor(cb: ResizeObserverCallback) {
        FakeResizeObserver.callback = cb;
      }
      observe() {}
      unobserve() {}
      disconnect() {
        disconnected = true;
      }
    }
    const rafQueue = new Map<number, FrameRequestCallback>();
    let nextRafId = 1;
    const cancelled: number[] = [];
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      cancelled.push(id);
      rafQueue.delete(id);
    });

    let scrollHeight = 200;
    Object.defineProperty(element, 'scrollHeight', {get: () => scrollHeight});
    element.style.marginTop = '8px';
    element.style.marginBottom = '12px';

    const heights: number[] = [];
    const stop = watchContentHeight(element, h => heights.push(h));

    // Multiple observer triggers before the frame flush coalesce into one RAF.
    FakeResizeObserver.callback?.([], {} as ResizeObserver);
    FakeResizeObserver.callback?.([], {} as ResizeObserver);
    expect(rafQueue.size).toBe(1);
    for (const [id, cb] of [...rafQueue]) {
      rafQueue.delete(id);
      cb(0);
    }
    expect(heights).toEqual([220]);

    // Same height is not re-reported.
    FakeResizeObserver.callback?.([], {} as ResizeObserver);
    for (const [id, cb] of [...rafQueue]) {
      rafQueue.delete(id);
      cb(16);
    }
    expect(heights).toEqual([220]);

    // 'auto' margins treat as 0 rather than NaN, and fractional rect height rounds up without +4 buffer.
    scrollHeight = 310;
    vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({height: 310.2} as DOMRect);
    element.style.marginTop = 'auto';
    element.style.marginBottom = 'auto';
    FakeResizeObserver.callback?.([], {} as ResizeObserver);
    for (const [id, cb] of [...rafQueue]) {
      rafQueue.delete(id);
      cb(32);
    }
    expect(heights).toEqual([220, 311]);

    // Queued RAF is cancelled when stopped before flush.
    scrollHeight = 400;
    FakeResizeObserver.callback?.([], {} as ResizeObserver);
    expect(rafQueue.size).toBe(1);
    stop();
    expect(disconnected).toBe(true);
    expect(cancelled).toHaveLength(1);
    expect(rafQueue.size).toBe(0);
    expect(heights).toEqual([220, 311]);
  });
});
