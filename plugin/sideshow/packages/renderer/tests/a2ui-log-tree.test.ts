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
  filterLogEntries,
} from '../src/index.js';

describe('LogViewer and TreeView Web Components', () => {
  let view: SideshowView;

  beforeEach(() => {
    view = new SideshowView();
    document.body.appendChild(view);
  });

  afterEach(() => {
    view.remove();
  });

  it('filters log entries by query and tone', () => {
    const entries = [
      {level: 'INFO', tone: 'info', message: 'Build started'},
      {level: 'ERROR', tone: 'danger', message: 'Test failed', detail: 'AssertionError'},
    ];
    expect(filterLogEntries(entries, 'assertion', [])).toHaveLength(1);
    expect(filterLogEntries(entries, '', ['danger'])).toHaveLength(1);
    expect(filterLogEntries(entries, 'started', ['danger'])).toHaveLength(0);
    expect(filterLogEntries([null as any, ...entries], 'failed', [])).toHaveLength(1);
  });

  it('combines filterQuery with local search and preserves expanded detail by original index', async () => {
    const processor = createProcessor();
    processor.processMessages([
      {version: '1.0', createSurface: {surfaceId: 'log-detail-surf'}},
      {
        version: '1.0',
        updateComponents: {
          surfaceId: 'log-detail-surf',
          components: [
            {
              id: 'root',
              component: 'LogViewer',
              catalogId: SIDESHOW_CATALOG_ID,
              entries: {'@path': '/entries'},
              filterQuery: {'@path': '/q'},
            },
          ],
        },
      },
      {
        version: '1.0',
        updateDataModel: {
          surfaceId: 'log-detail-surf',
          path: '/',
          value: {
            q: 'build',
            entries: [
              {message: 'build alpha', detail: 'detail-alpha'},
              {message: 'build beta', detail: 'detail-beta'},
            ],
          },
        },
      },
    ] as any);

    view.processor = processor;
    view.surfaceId = 'log-detail-surf';
    await view.updateComplete;
    await new Promise(r => setTimeout(r, 20));

    const el = view.shadowRoot!.querySelector('a2ui-log-viewer')!;
    const buttons = el.shadowRoot!.querySelectorAll<HTMLButtonElement>('.toggle-btn');
    expect(buttons).toHaveLength(2);
    buttons[1].click();
    await new Promise(r => setTimeout(r, 20));
    expect(el.shadowRoot!.textContent).toContain('detail-beta');

    const input = el.shadowRoot!.querySelector<HTMLInputElement>('.search-input')!;
    input.value = 'beta';
    input.dispatchEvent(new Event('input'));
    await new Promise(r => setTimeout(r, 20));
    expect(el.shadowRoot!.querySelectorAll('.log-row')).toHaveLength(1);
    expect(el.shadowRoot!.textContent).toContain('detail-beta');
  });

  it('renders <a2ui-log-viewer> with reactive filtering and 500-entry cap', async () => {
    const entries = Array.from({length: 505}, (_, i) => ({
      level: i === 0 ? 'ERR' : 'INFO',
      tone: i === 0 ? 'danger' : 'info',
      message: `Entry ${i}`,
    }));
    const processor = createProcessor();
    processor.processMessages([
      {version: '1.0', createSurface: {surfaceId: 'log-surf'}},
      {
        version: '1.0',
        updateComponents: {
          surfaceId: 'log-surf',
          components: [
            {
              id: 'root',
              component: 'LogViewer',
              catalogId: SIDESHOW_CATALOG_ID,
              entries: {'@path': '/entries'},
              filterTones: {'@path': '/tones'},
            },
          ],
        },
      },
      {
        version: '1.0',
        updateDataModel: {surfaceId: 'log-surf', path: '/', value: {entries, tones: []}},
      },
    ] as any);

    view.processor = processor;
    view.surfaceId = 'log-surf';
    await view.updateComplete;
    await new Promise(r => setTimeout(r, 20));

    const el = view.shadowRoot!.querySelector('a2ui-log-viewer')!;
    expect(el.shadowRoot!.adoptedStyleSheets.length).toBeGreaterThan(0);
    expect(el.shadowRoot!.querySelectorAll('.log-row')).toHaveLength(500);
    expect(el.shadowRoot!.textContent).toContain('Truncated 5 additional log entry(s)');

    processor.processMessages([
      {version: '1.0', updateDataModel: {surfaceId: 'log-surf', path: '/tones', value: ['danger']}},
    ] as any);
    await new Promise(r => setTimeout(r, 20));
    expect(el.shadowRoot!.querySelectorAll('.log-row')).toHaveLength(1);
  });

  it('renders <a2ui-tree-view> with maxDepth guard and expandable nodes', async () => {
    const processor = createProcessor();
    processor.processMessages([
      {version: '1.0', createSurface: {surfaceId: 'tree-surf'}},
      {
        version: '1.0',
        updateComponents: {
          surfaceId: 'tree-surf',
          components: [
            {
              id: 'root',
              component: 'TreeView',
              catalogId: SIDESHOW_CATALOG_ID,
              maxDepth: 2,
              expanded: ['n1', 'n2'],
              nodes: [
                {
                  id: 'n1',
                  label: 'packages',
                  children: [
                    {
                      id: 'n2',
                      label: 'renderer',
                      children: [{id: 'n3', label: 'too-deep.ts'}],
                    },
                  ],
                },
              ],
            },
          ],
        },
      },
    ] as any);

    view.processor = processor;
    view.surfaceId = 'tree-surf';
    await view.updateComplete;
    await new Promise(r => setTimeout(r, 20));

    const el = view.shadowRoot!.querySelector('a2ui-tree-view')!;
    expect(el.shadowRoot!.adoptedStyleSheets.length).toBeGreaterThan(0);
    expect(el.shadowRoot!.textContent).toContain('renderer');
    expect(el.shadowRoot!.textContent).toContain('+1 nested');
    expect(el.shadowRoot!.textContent).not.toContain('too-deep.ts');

    // Toggle collapse on literal expanded array
    el.shadowRoot!.querySelector<HTMLButtonElement>('.toggle')!.click();
    await new Promise(r => setTimeout(r, 20));
    expect(el.shadowRoot!.textContent).not.toContain('renderer');
  });

  it('renders TreeView icons and toggles unbound selectable checkboxes', async () => {
    const processor = createProcessor();
    processor.processMessages([
      {version: '1.0', createSurface: {surfaceId: 'tree-sel-surf'}},
      {
        version: '1.0',
        updateComponents: {
          surfaceId: 'tree-sel-surf',
          components: [
            {
              id: 'root',
              component: 'TreeView',
              catalogId: SIDESHOW_CATALOG_ID,
              selectable: true,
              nodes: [{id: 'n1', label: 'check-node', icon: 'check'}],
            },
          ],
        },
      },
    ] as any);

    view.processor = processor;
    view.surfaceId = 'tree-sel-surf';
    await view.updateComplete;
    await new Promise(r => setTimeout(r, 20));

    const el = view.shadowRoot!.querySelector('a2ui-tree-view')!;
    expect(el.shadowRoot!.querySelector('svg.node-icon[data-icon="check"]')).not.toBeNull();
    const cb = el.shadowRoot!.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(cb.checked).toBe(false);
    cb.dispatchEvent(new Event('change'));
    await new Promise(r => setTimeout(r, 20));
    expect(cb.checked).toBe(true);
  });
});
