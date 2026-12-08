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

import {describe, it, expect, beforeEach, afterEach} from 'vitest';
import {
  SideshowView,
  createProcessor,
  SIDESHOW_CATALOG_ID,
  clampKeyValueColumns,
  filterTableRows,
} from '../src/index.js';

describe('KeyValueList, FilterBar, and Reactive Table Filtering', () => {
  let view: SideshowView;

  beforeEach(() => {
    view = new SideshowView();
    document.body.appendChild(view);
  });

  afterEach(() => {
    view.remove();
  });

  it('clamps KeyValueList columns to [1, 4]', () => {
    expect(clampKeyValueColumns(undefined)).toBe(2);
    expect(clampKeyValueColumns(0)).toBe(1);
    expect(clampKeyValueColumns(9)).toBe(4);
    expect(clampKeyValueColumns(3)).toBe(3);
  });

  it('filters Table rows while preserving original row indices', () => {
    const cols = [
      {key: 'name', label: 'Name', kind: 'text' as const},
      {key: 'state', label: 'State', kind: 'badge' as const},
    ];
    const indexed = [
      {index: 0, row: {name: 'alpha', state: {text: 'pass', tone: 'success'}}},
      {index: 1, row: {name: 'beta', state: {text: 'fail', tone: 'danger'}}},
      {index: 2, row: {name: 'gamma', state: {text: 'fail', tone: 'danger'}}},
      {index: 3, row: {name: 'delta', state: 'plain-badge'}},
    ];
    const filtered = filterTableRows(indexed, cols, 'gam', ['danger']);
    expect(filtered).toHaveLength(1);
    expect(filtered[0].index).toBe(2);
    expect(filterTableRows(indexed, cols, '', ['danger']).map(r => r.index)).toEqual([1, 2]);
    expect(filterTableRows(indexed, cols, '', ['neutral']).map(r => r.index)).toEqual([3]);
  });

  it('renders KeyValueList and links FilterBar to Table via shared data paths', async () => {
    const processor = createProcessor();
    processor.processMessages([
      {version: '1.0', createSurface: {surfaceId: 'filter-surf'}},
      {
        version: '1.0',
        updateComponents: {
          surfaceId: 'filter-surf',
          components: [
            {
              id: 'root',
              component: 'Column',
              catalogId: 'v1_0/basic',
              children: ['kv', 'fb', 'tbl'],
            },
            {
              id: 'kv',
              component: 'KeyValueList',
              catalogId: SIDESHOW_CATALOG_ID,
              layout: 'strip',
              items: [
                {label: 'Pass rate', value: '94%', delta: '+2%', tone: 'success', icon: 'check'},
              ],
            },
            {
              id: 'fb',
              component: 'FilterBar',
              catalogId: SIDESHOW_CATALOG_ID,
              query: {'@path': '/filter/query'},
              activeTones: {'@path': '/filter/tones'},
            },
            {
              id: 'tbl',
              component: 'Table',
              catalogId: SIDESHOW_CATALOG_ID,
              columns: [
                {key: 'suite', label: 'Suite'},
                {key: 'status', label: 'Status', kind: 'badge'},
              ],
              rows: {'@path': '/rows'},
              filterQuery: {'@path': '/filter/query'},
              filterTones: {'@path': '/filter/tones'},
            },
          ],
        },
      },
      {
        version: '1.0',
        updateDataModel: {
          surfaceId: 'filter-surf',
          path: '/',
          value: {
            filter: {query: '', tones: []},
            rows: [
              {suite: 'parser', status: {text: 'pass', tone: 'success'}},
              {suite: 'compiler', status: {text: 'fail', tone: 'danger'}},
            ],
          },
        },
      },
    ] as any);

    view.processor = processor;
    view.surfaceId = 'filter-surf';
    await view.updateComplete;
    await new Promise(r => setTimeout(r, 20));

    const kv = view.shadowRoot!.querySelector('a2ui-key-value-list')!;
    expect(kv.shadowRoot!.adoptedStyleSheets.length).toBeGreaterThan(0);
    expect(kv.shadowRoot!.textContent).toContain('94%');
    expect(kv.shadowRoot!.querySelector('svg.kv-icon[data-icon="check"]')).not.toBeNull();

    const fb = view.shadowRoot!.querySelector('a2ui-filter-bar')!;
    const tbl = view.shadowRoot!.querySelector('a2ui-table')!;
    expect(tbl.shadowRoot!.querySelectorAll('tbody tr')).toHaveLength(2);

    const input = fb.shadowRoot!.querySelector('input')!;
    input.value = 'comp';
    input.dispatchEvent(new Event('input'));
    await new Promise(r => setTimeout(r, 20));

    const rows = tbl.shadowRoot!.querySelectorAll('tbody tr');
    expect(rows).toHaveLength(1);
    expect(rows[0].getAttribute('data-index')).toBe('1');
  });

  it('hides FilterBar tone chips when activeTones is omitted', async () => {
    const processor = createProcessor();
    processor.processMessages([
      {version: '1.0', createSurface: {surfaceId: 'fb-only-surf'}},
      {
        version: '1.0',
        updateComponents: {
          surfaceId: 'fb-only-surf',
          components: [
            {
              id: 'root',
              component: 'FilterBar',
              catalogId: SIDESHOW_CATALOG_ID,
              query: {'@path': '/q'},
            },
          ],
        },
      },
      {version: '1.0', updateDataModel: {surfaceId: 'fb-only-surf', path: '/', value: {q: ''}}},
    ] as any);

    view.processor = processor;
    view.surfaceId = 'fb-only-surf';
    await view.updateComplete;
    await new Promise(r => setTimeout(r, 20));

    const fb = view.shadowRoot!.querySelector('a2ui-filter-bar')!;
    expect(fb.shadowRoot!.querySelectorAll('.chip')).toHaveLength(0);
  });
});
