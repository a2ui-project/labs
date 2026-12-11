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
import {createElement} from 'react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

import {theme} from '@a2ui-labs/app-bridge/client';

import {RuntimeSession, setSession} from './session.js';
import {FakeHost, flush} from './testing/fake_host.js';
import {VegaChart, themeConfig, withDefaultDataset, withPlainFieldNames} from './vega_chart.js';

interface MockView {
  clickListener?: (event: unknown, item: unknown) => void;
  signalListeners: Map<string, (name: string, value: unknown) => void>;
  changes: Array<{name: string; inserted: unknown[]}>;
  runAsync: ReturnType<typeof vi.fn>;
  finalize: ReturnType<typeof vi.fn>;
}

const mockEmbed = vi.fn();

vi.mock('vega-embed', () => ({
  default: (...args: unknown[]) => mockEmbed(...args),
  vega: {
    changeset() {
      let inserted: unknown[] = [];
      const cs = {
        remove: () => cs,
        insert: (rows: unknown[]) => {
          inserted = rows;
          return cs;
        },
        get _inserted() {
          return inserted;
        },
      };
      return cs;
    },
  },
}));

function createMockView(): MockView {
  const state: MockView = {
    signalListeners: new Map(),
    changes: [],
    runAsync: vi.fn(async () => {}),
    finalize: vi.fn(),
  };
  return state;
}

describe('withPlainFieldNames', () => {
  it('adds the plain field next to time-unit keys and keeps other keys', () => {
    expect(withPlainFieldNames({yearmonth_date: [1, 2], region: ['EMEA']})).toEqual({
      yearmonth_date: [1, 2],
      date: [1, 2],
      region: ['EMEA'],
    });
    expect(withPlainFieldNames({utcyearmonthdate_day: [3, 4]})).toEqual({
      utcyearmonthdate_day: [3, 4],
      day: [3, 4],
    });
    expect(withPlainFieldNames({date: [0, 1], yearmonth_date: [5, 6]})).toEqual({
      date: [0, 1],
      yearmonth_date: [5, 6],
    });
    expect(withPlainFieldNames({})).toEqual({});
    expect(withPlainFieldNames(3)).toBe(3);
  });
});

describe('themeConfig', () => {
  it('takes the mark color and the palette from the theme', () => {
    const config = themeConfig(theme) as {mark: {color: string}; range: {category: string[]}};

    expect(config.mark.color).toBe(theme.colors.primary);
    expect(config.range.category[0]).toBe(theme.colors.primary);
  });
});

describe('withDefaultDataset', () => {
  it('binds the only named dataset to a spec without data', () => {
    expect(withDefaultDataset({mark: 'bar'}, 'table')).toEqual({
      mark: 'bar',
      data: {name: 'table'},
    });
    expect(withDefaultDataset({mark: 'bar', data: {values: []}}, 'table')).toEqual({
      mark: 'bar',
      data: {values: []},
    });
    expect(withDefaultDataset({mark: 'bar'}, 'a,b')).toEqual({mark: 'bar'});
    expect(withDefaultDataset({mark: 'bar'}, '')).toEqual({mark: 'bar'});
  });
});

describe('VegaChart component', () => {
  let host: FakeHost;

  beforeEach(() => {
    mockEmbed.mockReset();
    host = new FakeHost();
    setSession(new RuntimeSession(host.createClient()));
  });

  afterEach(() => {
    cleanup();
    setSession(null);
  });

  it('embeds once, binds onSelect/onSignal, updates datasets in place, and finalizes on unmount', async () => {
    const state = createMockView();
    mockEmbed.mockResolvedValue({
      finalize: state.finalize,
      view: {
        addEventListener: (_type: string, fn: (event: unknown, item: unknown) => void) => {
          state.clickListener = fn;
        },
        addSignalListener: (name: string, fn: (name: string, value: unknown) => void) => {
          state.signalListeners.set(name, fn);
        },
        change: (name: string, cs: {_inserted: unknown[]}) => {
          state.changes.push({name, inserted: cs._inserted});
        },
        runAsync: state.runAsync,
      },
    });

    const onSelect = vi.fn();
    const onBrush = vi.fn();
    const rows1 = [{x: 1}];
    const rows2 = [{x: 1}, {x: 2}];

    const {rerender, unmount} = render(
      createElement(VegaChart, {
        spec: {mark: 'bar'},
        data: {table: rows1},
        onSelect,
        onSignal: {brush: onBrush},
      }),
    );

    await act(flush);
    expect(mockEmbed).toHaveBeenCalledOnce();
    expect(state.changes).toEqual([{name: 'table', inserted: [{x: 1}]}]);

    // Click with datum and empty click.
    state.clickListener?.({}, {datum: {x: 1}});
    state.clickListener?.({}, null);
    expect(onSelect).toHaveBeenNthCalledWith(1, {x: 1});
    expect(onSelect).toHaveBeenNthCalledWith(2, null);

    // Signal with timeUnit key gets plain field alias.
    state.signalListeners.get('brush')?.('brush', {yearmonth_date: [10, 20]});
    expect(onBrush).toHaveBeenCalledWith({yearmonth_date: [10, 20], date: [10, 20]});

    // Updating dataset updates the view in place without re-embedding.
    rerender(
      createElement(VegaChart, {
        spec: {mark: 'bar'},
        data: {table: rows2},
        onSelect,
        onSignal: {brush: onBrush},
      }),
    );
    await act(flush);
    expect(mockEmbed).toHaveBeenCalledOnce();
    expect(state.changes).toHaveLength(2);
    expect(state.changes[1]).toEqual({name: 'table', inserted: [{x: 1}, {x: 2}]});

    unmount();
    expect(state.finalize).toHaveBeenCalledOnce();
  });

  it('renders an inline alert and reports ui/error when embed fails', async () => {
    mockEmbed.mockRejectedValue(new Error('Invalid mark type'));

    render(createElement(VegaChart, {spec: {mark: 'bogus'}}));
    await act(flush);

    expect(screen.getByRole('alert').textContent).toBe('VegaChart failed: Invalid mark type');
    expect(host.received.filter(m => m.method === 'ui/error').map(m => m.params)).toEqual([
      {
        phase: 'runtime',
        message: 'VegaChart failed: Invalid mark type',
        stack: expect.any(String),
      },
    ]);
  });

  it('clears the error alert when a later dataset update succeeds', async () => {
    const state = createMockView();
    mockEmbed.mockResolvedValue({
      finalize: state.finalize,
      view: {
        addEventListener: () => {},
        addSignalListener: () => {},
        change: (name: string, cs: {_inserted: unknown[]}) => {
          state.changes.push({name, inserted: cs._inserted});
        },
        runAsync: state.runAsync,
      },
    });

    const spec = {mark: 'bar'};
    const {rerender} = render(createElement(VegaChart, {spec, data: {table: [{x: 1}]}}));
    await act(flush);
    expect(screen.queryByRole('alert')).toBeNull();

    state.runAsync.mockRejectedValueOnce(new Error('Malformed row'));
    rerender(createElement(VegaChart, {spec, data: {table: [{x: 'bad'}]}}));
    await act(flush);
    expect(screen.getByRole('alert').textContent).toBe('VegaChart failed: Malformed row');
    expect(host.received.filter(m => m.method === 'ui/error')).toHaveLength(1);

    rerender(createElement(VegaChart, {spec, data: {table: [{x: 2}]}}));
    await act(flush);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(mockEmbed).toHaveBeenCalledOnce();
  });
});
