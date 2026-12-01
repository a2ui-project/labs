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

import {
  FrameSizing,
  measureHostContext,
  observeHostContext,
  type FrameHostContext,
} from './frame_sizing.js';

describe('FrameSizing', () => {
  let container: HTMLDivElement;
  let frame: HTMLIFrameElement;
  let sizing: FrameSizing;

  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement('div');
    frame = document.createElement('iframe');
    container.appendChild(frame);
    document.body.appendChild(container);
    sizing = new FrameSizing({frame});
  });

  afterEach(() => {
    sizing.dispose();
    container.remove();
    vi.useRealTimers();
  });

  it('applies a request after the throttle window, to the frame and its parent', () => {
    sizing.requestSize(640, 480);
    expect(frame.style.height).toBe('');
    vi.advanceTimersByTime(100);
    expect(frame.style.width).toBe('640px');
    expect(frame.style.height).toBe('480px');
    expect(container.style.width).toBe('640px');
    expect(container.style.height).toBe('480px');
    expect(container.style.aspectRatio).toBe('auto');
  });

  it('clamps dimensions to the allowed range', () => {
    sizing.requestSize(10, 9000);
    vi.advanceTimersByTime(100);
    expect(frame.style.width).toBe('200px');
    expect(frame.style.height).toBe('2000px');
  });

  it('leaves an omitted dimension unchanged', () => {
    sizing.requestSize(undefined, 300);
    vi.advanceTimersByTime(100);
    expect(frame.style.width).toBe('');
    expect(frame.style.height).toBe('300px');
  });

  it('ignores changes below the threshold once a size is applied', () => {
    sizing.requestSize(400, 300);
    vi.advanceTimersByTime(100);
    sizing.requestSize(403, 304);
    vi.advanceTimersByTime(100);
    expect(frame.style.width).toBe('400px');
    expect(frame.style.height).toBe('300px');
    sizing.requestSize(405, 305);
    vi.advanceTimersByTime(100);
    expect(frame.style.width).toBe('405px');
    expect(frame.style.height).toBe('305px');
  });

  it('coalesces requests within a window and applies the latest', () => {
    sizing.requestSize(undefined, 300);
    vi.advanceTimersByTime(50);
    sizing.requestSize(undefined, 500);
    sizing.requestSize(undefined, 700);
    vi.advanceTimersByTime(50);
    expect(frame.style.height).toBe('700px');
    vi.advanceTimersByTime(200);
    expect(frame.style.height).toBe('700px');
  });

  it('merges separate width and height requests within the same throttle window', () => {
    sizing.requestSize(450, undefined);
    vi.advanceTimersByTime(50);
    sizing.requestSize(undefined, 550);
    vi.advanceTimersByTime(50);
    expect(frame.style.width).toBe('450px');
    expect(frame.style.height).toBe('550px');
  });

  it('honours custom limits, threshold and throttle', () => {
    sizing.dispose();
    sizing = new FrameSizing({
      frame,
      minWidth: 50,
      maxWidth: 100,
      minHeight: 20,
      maxHeight: 40,
      threshold: 1,
      throttleMs: 10,
    });
    sizing.requestSize(500, 1);
    vi.advanceTimersByTime(10);
    expect(frame.style.width).toBe('100px');
    expect(frame.style.height).toBe('20px');
    sizing.requestSize(99, 21);
    vi.advanceTimersByTime(10);
    expect(frame.style.width).toBe('99px');
    expect(frame.style.height).toBe('21px');
  });

  it('drops a pending request on dispose', () => {
    sizing.requestSize(640, 480);
    sizing.dispose();
    vi.advanceTimersByTime(100);
    expect(frame.style.width).toBe('');
    expect(frame.style.height).toBe('');
  });
});

describe('host context', () => {
  let frame: HTMLIFrameElement;

  beforeEach(() => {
    frame = document.createElement('iframe');
    document.body.appendChild(frame);
  });

  afterEach(() => {
    frame.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('measures the frame dimensions', () => {
    vi.spyOn(frame, 'getBoundingClientRect').mockReturnValue({
      width: 320,
      height: 240,
      top: 0,
      left: 0,
      bottom: 240,
      right: 320,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    expect(measureHostContext(frame)).toEqual({containerDimensions: {width: 320, height: 240}});
  });

  it('reports dimension changes until stopped', () => {
    let disconnected = false;
    const observed: Element[] = [];
    class FakeResizeObserver {
      static callback: ResizeObserverCallback | undefined;
      constructor(cb: ResizeObserverCallback) {
        FakeResizeObserver.callback = cb;
      }
      observe(target: Element) {
        observed.push(target);
      }
      unobserve() {}
      disconnect() {
        disconnected = true;
      }
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);

    const contexts: FrameHostContext[] = [];
    const stop = observeHostContext(frame, context => contexts.push(context));

    expect(observed).toEqual([frame]);
    FakeResizeObserver.callback?.(
      [{contentRect: {width: 320, height: 240}} as ResizeObserverEntry],
      {} as ResizeObserver,
    );
    FakeResizeObserver.callback?.(
      [{contentRect: {width: 400, height: 240}} as ResizeObserverEntry],
      {} as ResizeObserver,
    );
    stop();

    expect(disconnected).toBe(true);
    expect(contexts).toEqual([
      {containerDimensions: {width: 320, height: 240}},
      {containerDimensions: {width: 400, height: 240}},
    ]);
  });
});
