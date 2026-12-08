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
  parseUnifiedDiff,
  copyTextWithFallback,
} from '../src/index.js';

describe('CodeDiff and CodeBlock Web Components', () => {
  let view: SideshowView;

  beforeEach(() => {
    view = new SideshowView();
    document.body.appendChild(view);
  });

  afterEach(() => {
    view.remove();
  });

  it('parses unified diff hunks and line numbers', () => {
    const hunks = parseUnifiedDiff(
      '--- a/foo.ts\n+++ b/foo.ts\n@@ -10,3 +10,3 @@ export function f()\n const a = 1;\n-const b = 2;\n+const b = 3;\n',
    );
    expect(hunks).toHaveLength(1);
    expect(hunks[0].lines).toEqual([
      {kind: 'context', oldLine: 10, newLine: 10, text: 'const a = 1;'},
      {kind: 'del', oldLine: 11, text: 'const b = 2;'},
      {kind: 'add', newLine: 11, text: 'const b = 3;'},
    ]);
  });

  it('preserves --- / +++ lines inside hunks and skips git diff headers and no-newline markers', () => {
    const patch = [
      'diff --git a/query.sql b/query.sql',
      'index 1111111..2222222 100644',
      '--- a/query.sql',
      '+++ b/query.sql',
      '@@ -1,2 +1,2 @@',
      '--- old comment',
      '+++ new marker',
      '\\ No newline at end of file',
      ' SELECT 1;',
    ].join('\n');
    const hunks = parseUnifiedDiff(patch);
    expect(hunks).toHaveLength(1);
    expect(hunks[0].header).toBe('@@ -1,2 +1,2 @@');
    expect(hunks[0].lines).toEqual([
      {kind: 'del', oldLine: 1, text: '-- old comment'},
      {kind: 'add', newLine: 1, text: '++ new marker'},
      {kind: 'context', oldLine: 2, newLine: 2, text: 'SELECT 1;'},
    ]);
  });

  it('renders <a2ui-code-diff> with shadow styles, hunks > unified precedence, and empty state', async () => {
    const processor = createProcessor();
    processor.processMessages([
      {
        version: '1.0',
        createSurface: {surfaceId: 'diff-surf'},
      },
      {
        version: '1.0',
        updateComponents: {
          surfaceId: 'diff-surf',
          components: [
            {id: 'root', component: 'Column', catalogId: 'v1_0/basic', children: ['d1', 'd2']},
            {
              id: 'd1',
              component: 'CodeDiff',
              catalogId: SIDESHOW_CATALOG_ID,
              path: 'src/app.ts',
              unified: '@@ -1 +1 @@\n-old\n+new',
              hunks: [
                {header: '@@ -5 +5 @@', lines: [{kind: 'add', newLine: 5, text: 'from_hunks'}]},
              ],
            },
            {
              id: 'd2',
              component: 'CodeDiff',
              catalogId: SIDESHOW_CATALOG_ID,
              path: 'src/empty.ts',
            },
          ],
        },
      },
    ] as any);

    view.processor = processor;
    view.surfaceId = 'diff-surf';
    await view.updateComplete;
    await new Promise(r => setTimeout(r, 20));

    const diffs = view.shadowRoot!.querySelectorAll('a2ui-code-diff');
    expect(diffs).toHaveLength(2);
    expect(diffs[0].shadowRoot!.adoptedStyleSheets.length).toBeGreaterThan(0);
    expect(diffs[0].shadowRoot!.textContent).toContain('from_hunks');
    expect(diffs[0].shadowRoot!.textContent).not.toContain('old');
    expect(diffs[0].shadowRoot!.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
    expect(diffs[1].shadowRoot!.textContent).toContain('No diff changes to display.');
  });

  it('renders <a2ui-code-diff> split view and tolerates null hunks', async () => {
    const processor = createProcessor();
    processor.processMessages([
      {version: '1.0', createSurface: {surfaceId: 'split-surf'}},
      {
        version: '1.0',
        updateComponents: {
          surfaceId: 'split-surf',
          components: [
            {
              id: 'root',
              component: 'CodeDiff',
              catalogId: SIDESHOW_CATALOG_ID,
              path: 'a.ts',
              view: 'split',
              hunks: {'@path': '/hunks'},
            },
          ],
        },
      },
      {
        version: '1.0',
        updateDataModel: {
          surfaceId: 'split-surf',
          path: '/',
          value: {
            hunks: [
              null,
              {
                header: '@@ -1 +1 @@',
                lines: [
                  {kind: 'del', oldLine: 1, text: 'before'},
                  {kind: 'add', newLine: 1, text: 'after'},
                  {kind: 'unknown', text: 'fallback'},
                ],
              },
            ],
          },
        },
      },
    ] as any);

    view.processor = processor;
    view.surfaceId = 'split-surf';
    await view.updateComplete;
    await new Promise(r => setTimeout(r, 20));

    const diff = view.shadowRoot!.querySelector('a2ui-code-diff')!;
    expect(diff.shadowRoot!.querySelector('.diff-box')?.getAttribute('data-view')).toBe('split');
    expect(diff.shadowRoot!.querySelectorAll('.diff-split-row')).toHaveLength(2);
    expect(diff.shadowRoot!.textContent).toContain('before');
    expect(diff.shadowRoot!.textContent).toContain('after');
    expect(diff.shadowRoot!.textContent).toContain('fallback');
  });

  it('renders <a2ui-code-block> with line numbers, truncation cap, and clipboard fallback', async () => {
    const bigCode = Array.from({length: 510}, (_, i) => `line_${i + 1}`).join('\n');
    const processor = createProcessor();
    processor.processMessages([
      {version: '1.0', createSurface: {surfaceId: 'code-surf'}},
      {
        version: '1.0',
        updateComponents: {
          surfaceId: 'code-surf',
          components: [
            {
              id: 'root',
              component: 'CodeBlock',
              catalogId: SIDESHOW_CATALOG_ID,
              title: 'Run tests',
              language: 'bash',
              code: bigCode,
            },
          ],
        },
      },
    ] as any);

    view.processor = processor;
    view.surfaceId = 'code-surf';
    await view.updateComplete;
    await new Promise(r => setTimeout(r, 20));

    const el = view.shadowRoot!.querySelector('a2ui-code-block')!;
    expect(el.shadowRoot!.adoptedStyleSheets.length).toBeGreaterThan(0);
    expect(el.shadowRoot!.querySelectorAll('.code-line')).toHaveLength(500);
    expect(el.shadowRoot!.textContent).toContain('Truncated 10 additional line(s)');

    // Fallback path does not throw when clipboard API is absent.
    const copied = await copyTextWithFallback('echo ok');
    expect(typeof copied).toBe('boolean');
  });
});
