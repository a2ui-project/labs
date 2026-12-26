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

import {isValidId} from './store.js';

/** View mode for arranging multiple surfaces in the Sideshow pane. */
export type PaneViewMode = 'stack' | 'tabs';

/** User-managed per-conversation surface layout persisted in `_layout.json`. */
export interface PaneLayout {
  version: 1;
  viewMode: PaneViewMode;
  activeSurfaceId?: string;
  order: string[];
  pinned: string[];
  collapsed: string[];
  updatedAt: string;
}

/** Maximum number of surface IDs permitted in any single layout array. */
export const MAX_LAYOUT_IDS = 200;

/** Default layout used when `_layout.json` is absent, corrupt, or unsupported. */
export const DEFAULT_PANE_LAYOUT: Readonly<PaneLayout> = Object.freeze({
  version: 1,
  viewMode: 'stack',
  order: [],
  pinned: [],
  collapsed: [],
  updatedAt: '',
});

/** Result of Postel-tolerant `PaneLayout` parsing. */
export interface ParsedPaneLayout {
  layout: PaneLayout;
  /** True when the input had `version > 1`; rolled-back binaries must not overwrite disk. */
  preserveOnDisk: boolean;
  /** True when the input was a valid `version === 1` layout. */
  valid: boolean;
}

const VALID_VIEW_MODES: ReadonlySet<string> = new Set<PaneViewMode>(['stack', 'tabs']);

/** Returns a fresh mutable copy of `DEFAULT_PANE_LAYOUT`. */
export function createDefaultPaneLayout(): PaneLayout {
  return {
    version: 1,
    viewMode: 'stack',
    order: [],
    pinned: [],
    collapsed: [],
    updatedAt: '',
  };
}

function parseIdList(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw) || raw.length > MAX_LAYOUT_IDS) return undefined;
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    if (!isValidId(item)) return undefined;
    if (!seen.has(item)) {
      seen.add(item);
      result.push(item);
    }
  }
  return result;
}

function parseOptionalActiveId(raw: unknown): {ok: true; value?: string} | {ok: false} {
  if (raw === undefined || raw === null || raw === '') return {ok: true, value: undefined};
  if (!isValidId(raw)) return {ok: false};
  return {ok: true, value: raw};
}

/**
 * Postel-tolerant parser for `PaneLayout`.
 *
 * - Ignores unknown fields on `version === 1`.
 * - When `version` is a finite number `> 1`, returns `DEFAULT_PANE_LAYOUT` with
 *   `preserveOnDisk: true` so rolled-back binaries never overwrite newer files.
 * - On malformed data, returns `DEFAULT_PANE_LAYOUT` with `valid: false`.
 */
export function parsePaneLayout(raw: unknown): ParsedPaneLayout {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {layout: createDefaultPaneLayout(), preserveOnDisk: false, valid: false};
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.version === 'number' && Number.isFinite(obj.version) && obj.version > 1) {
    return {layout: createDefaultPaneLayout(), preserveOnDisk: true, valid: false};
  }
  if (obj.version !== 1) {
    return {layout: createDefaultPaneLayout(), preserveOnDisk: false, valid: false};
  }
  if (typeof obj.viewMode !== 'string' || !VALID_VIEW_MODES.has(obj.viewMode)) {
    return {layout: createDefaultPaneLayout(), preserveOnDisk: false, valid: false};
  }
  const order = parseIdList(obj.order);
  const pinned = parseIdList(obj.pinned);
  const collapsed = parseIdList(obj.collapsed);
  const active = parseOptionalActiveId(obj.activeSurfaceId);
  if (!order || !pinned || !collapsed || !active.ok) {
    return {layout: createDefaultPaneLayout(), preserveOnDisk: false, valid: false};
  }
  const updatedAt = typeof obj.updatedAt === 'string' ? obj.updatedAt : '';
  const layout: PaneLayout = {
    version: 1,
    viewMode: obj.viewMode as PaneViewMode,
    ...(active.value !== undefined ? {activeSurfaceId: active.value} : {}),
    order,
    pinned,
    collapsed,
    updatedAt,
  };
  return {layout, preserveOnDisk: false, valid: true};
}
