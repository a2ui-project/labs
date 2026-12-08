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

import {describe, it, expect} from 'vitest';
import {
  DEFAULT_PANE_LAYOUT,
  MAX_LAYOUT_IDS,
  parsePaneLayout,
} from './pane-layout.js';

describe('parsePaneLayout', () => {
  it('parses a valid v1 layout, deduplicates IDs, and ignores unknown fields', () => {
    const parsed = parsePaneLayout({
      version: 1,
      viewMode: 'tabs',
      activeSurfaceId: 'monitor',
      order: ['monitor', 'decision', 'monitor'],
      pinned: ['monitor', 'monitor'],
      collapsed: ['decision'],
      updatedAt: '2026-12-08T00:00:00.000Z',
      extraFutureField: true,
    });
    expect(parsed.valid).toBe(true);
    expect(parsed.preserveOnDisk).toBe(false);
    expect(parsed.layout).toEqual({
      version: 1,
      viewMode: 'tabs',
      activeSurfaceId: 'monitor',
      order: ['monitor', 'decision'],
      pinned: ['monitor'],
      collapsed: ['decision'],
      updatedAt: '2026-12-08T00:00:00.000Z',
    });
  });

  it('returns default layout with preserveOnDisk when version > 1', () => {
    const parsed = parsePaneLayout({
      version: 2,
      viewMode: 'grid',
      order: ['a'],
      pinned: [],
      collapsed: [],
    });
    expect(parsed.valid).toBe(false);
    expect(parsed.preserveOnDisk).toBe(true);
    expect(parsed.layout).toEqual(DEFAULT_PANE_LAYOUT);
  });

  it('rejects non-objects, bad viewMode, invalid IDs, and oversized arrays', () => {
    expect(parsePaneLayout(null).valid).toBe(false);
    expect(parsePaneLayout([]).valid).toBe(false);
    expect(
      parsePaneLayout({version: 1, viewMode: 'grid', order: [], pinned: [], collapsed: []}).valid,
    ).toBe(false);
    expect(
      parsePaneLayout({
        version: 1,
        viewMode: 'stack',
        order: ['../bad'],
        pinned: [],
        collapsed: [],
      }).valid,
    ).toBe(false);
    expect(
      parsePaneLayout({
        version: 1,
        viewMode: 'stack',
        activeSurfaceId: 'bad id!',
        order: [],
        pinned: [],
        collapsed: [],
      }).valid,
    ).toBe(false);
    const tooMany = Array.from({length: MAX_LAYOUT_IDS + 1}, (_, i) => `s${i}`);
    expect(
      parsePaneLayout({version: 1, viewMode: 'stack', order: tooMany, pinned: [], collapsed: []})
        .valid,
    ).toBe(false);
  });
});
