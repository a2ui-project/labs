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

import {join} from 'node:path';
import {
  createDefaultPaneLayout,
  type PaneLayout,
  parsePaneLayout,
} from '../pane-layout.js';
import {
  conversationDir,
  SEQ_FILE_NAME,
  SURFACE_FILE_PATTERN,
  writeFileAtomic,
} from './layout.js';
import {readIfExists} from './store-io.js';

/** File name of the per-conversation user layout metadata file. */
export const LAYOUT_FILE_NAME = '_layout.json';

/** Result of reading `_layout.json` from a conversation directory. */
export interface LayoutFileReadResult {
  layout: PaneLayout;
  preserveOnDisk: boolean;
  exists: boolean;
}

/** `<dataDir>/conversations/<conversationId>/_layout.json`. */
export function layoutFile(dataDir: string, conversationId: string): string {
  return join(conversationDir(dataDir, conversationId), LAYOUT_FILE_NAME);
}

/**
 * Whether a basename inside a conversation directory represents a surface
 * state change that stream subscribers should diff (`<surfaceId>.jsonl` or `_seq`).
 * Ignores `_layout.json`, `.lock`, and atomic temp files.
 */
export function isWatchedStoreFile(basename: string): boolean {
  return basename === SEQ_FILE_NAME || SURFACE_FILE_PATTERN.test(basename);
}

/** Pure, lock-free read of `<dir>/_layout.json`. */
export function readLayoutFile(dir: string): LayoutFileReadResult {
  const text = readIfExists(join(dir, LAYOUT_FILE_NAME));
  if (text === undefined) {
    return {layout: createDefaultPaneLayout(), preserveOnDisk: false, exists: false};
  }
  try {
    const parsed = parsePaneLayout(JSON.parse(text));
    if (!parsed.valid) {
      console.warn(
        `[SurfaceStore] Ignoring invalid or newer ${LAYOUT_FILE_NAME} in ${dir}`,
      );
    }
    return {
      layout: parsed.layout,
      preserveOnDisk: parsed.preserveOnDisk,
      exists: true,
    };
  } catch (err: any) {
    console.warn(
      `[SurfaceStore] Skipping unreadable ${LAYOUT_FILE_NAME} in ${dir}: ${err?.message ?? err}`,
    );
    return {layout: createDefaultPaneLayout(), preserveOnDisk: false, exists: true};
  }
}

/** Atomically writes `<dir>/_layout.json` with mode `0600`. */
export function writeLayoutFileAtomic(dir: string, layout: PaneLayout): void {
  writeFileAtomic(dir, LAYOUT_FILE_NAME, `${JSON.stringify(layout, null, 2)}\n`);
}

/** Filters `layout` arrays so only IDs accepted by `keep` remain. */
export function filterLayoutSurfaceIds(
  layout: PaneLayout,
  keep: (id: string) => boolean,
): {layout: PaneLayout; changed: boolean} {
  const order = layout.order.filter(keep);
  const pinned = layout.pinned.filter(keep);
  const collapsed = layout.collapsed.filter(keep);
  const activeSurfaceId =
    layout.activeSurfaceId && keep(layout.activeSurfaceId) ? layout.activeSurfaceId : undefined;
  const changed =
    order.length !== layout.order.length ||
    pinned.length !== layout.pinned.length ||
    collapsed.length !== layout.collapsed.length ||
    activeSurfaceId !== layout.activeSurfaceId;
  return {
    changed,
    layout: {
      version: 1,
      viewMode: layout.viewMode,
      ...(activeSurfaceId !== undefined ? {activeSurfaceId} : {}),
      order,
      pinned,
      collapsed,
      updatedAt: changed ? new Date().toISOString() : layout.updatedAt,
    },
  };
}

/**
 * Eagerly prunes deleted surface IDs from `<dir>/_layout.json` when the file
 * exists and holds a `version === 1` layout. Must be called under `.lock`.
 */
export function pruneDeletedIdsFromLayout(dir: string, deletedIds: ReadonlySet<string>): void {
  if (deletedIds.size === 0) return;
  const current = readLayoutFile(dir);
  if (!current.exists || current.preserveOnDisk) return;
  const {layout, changed} = filterLayoutSurfaceIds(current.layout, id => !deletedIds.has(id));
  if (changed) {
    writeLayoutFileAtomic(dir, layout);
  }
}
