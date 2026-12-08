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

import {DataContext} from '@a2ui/web_core/v1_0';
import type {PaneLayout} from '@sideshow/protocol';

/** Maximum character length for derived surface bar and tab titles. */
export const MAX_SURFACE_TITLE_LENGTH = 48;

const HEADING_VARIANTS: ReadonlySet<string> = new Set(['h1', 'h2', 'h3', 'h4', 'h5']);
const MAX_TITLE_TRAVERSAL_NODES = 250;

function resolveDynamicText(dataContext: DataContext, raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (raw === null || raw === undefined) return '';
  try {
    const resolved = dataContext.resolveDynamicValue<unknown>(raw);
    return typeof resolved === 'string' ? resolved : '';
  } catch {
    return '';
  }
}

function cleanHeadingLine(raw: string): string {
  const firstLine = raw
    .split(/\r?\n/)
    .map(line => line.trim())
    .find(line => line.length > 0);
  if (!firstLine) return '';
  return firstLine.replace(/^#+\s*/, '').trim();
}

function truncateTitle(text: string): string {
  if (text.length <= MAX_SURFACE_TITLE_LENGTH) return text;
  return `${text.slice(0, MAX_SURFACE_TITLE_LENGTH - 1).trimEnd()}…`;
}

function isHeadingText(comp: any): boolean {
  const variant = comp?.properties?.variant;
  return typeof variant === 'string' && HEADING_VARIANTS.has(variant);
}

function pushChildIds(stack: string[], componentsModel: any, id: string): void {
  if (typeof componentsModel.getChildIds !== 'function') return;
  const childIds: string[] = componentsModel.getChildIds(id) ?? [];
  for (let i = childIds.length - 1; i >= 0; i--) {
    stack.push(childIds[i]);
  }
}

interface TextCandidate {
  text: string;
  isHeading: boolean;
}

function extractTextCandidate(comp: any, dataContext: DataContext): TextCandidate | undefined {
  if (comp?.type !== 'Text') return undefined;
  const cleaned = cleanHeadingLine(resolveDynamicText(dataContext, comp.properties?.text));
  if (!cleaned) return undefined;
  return {text: cleaned, isHeading: isHeadingText(comp)};
}

/**
 * Derives a compact display title for a mounted A2UI surface.
 *
 * Traverses the component tree from `surface.rootId` via
 * `surface.componentsModel.getChildIds(id)` and resolves `Text` properties
 * through `DataContext`, preferring v0.9 `h1`..`h5` variants when present.
 * Leading Markdown `#` heading markers are stripped and long titles are
 * truncated to 48 characters, falling back to `surfaceId`.
 */
export function deriveSurfaceTitle(surface: any, surfaceId: string): string {
  const componentsModel = surface?.componentsModel;
  if (!componentsModel || typeof componentsModel.get !== 'function') {
    return surfaceId;
  }

  const rootId = typeof surface.rootId === 'string' && surface.rootId ? surface.rootId : 'root';
  const dataContext = new DataContext(surface, '/');
  const visited = new Set<string>();
  const stack: string[] = [rootId];
  let firstText: string | undefined;

  while (stack.length > 0 && visited.size < MAX_TITLE_TRAVERSAL_NODES) {
    const id = stack.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);

    const comp = componentsModel.get(id);
    if (!comp) continue;

    const candidate = extractTextCandidate(comp, dataContext);
    if (candidate?.isHeading) return truncateTitle(candidate.text);
    if (candidate) firstText ??= candidate.text;
    pushChildIds(stack, componentsModel, id);
  }

  return firstText ? truncateTitle(firstText) : surfaceId;
}

/**
 * Orders visible surface IDs with pinned surfaces first and unpinned surfaces
 * second, sorting each group by its index in `layout.order` and breaking ties
 * by creation order.
 */
export function orderSurfaceIds(visibleIds: readonly string[], layout: PaneLayout): string[] {
  const pinnedSet = new Set(layout.pinned);
  const orderIndex = new Map<string, number>();
  layout.order.forEach((id, index) => {
    if (!orderIndex.has(id)) orderIndex.set(id, index);
  });
  const creationIndex = new Map<string, number>();
  visibleIds.forEach((id, index) => creationIndex.set(id, index));

  return [...visibleIds].sort((a, b) => {
    const aPinned = pinnedSet.has(a);
    const bPinned = pinnedSet.has(b);
    if (aPinned !== bPinned) return aPinned ? -1 : 1;

    const aOrder = orderIndex.get(a) ?? Number.POSITIVE_INFINITY;
    const bOrder = orderIndex.get(b) ?? Number.POSITIVE_INFINITY;
    if (aOrder !== bOrder) return aOrder - bOrder;

    return (creationIndex.get(a) ?? 0) - (creationIndex.get(b) ?? 0);
  });
}

/** Returns the active surface ID in Tabs mode, falling back to the first visible surface. */
export function resolveActiveSurfaceId(
  orderedVisibleIds: readonly string[],
  activeSurfaceId?: string,
): string | undefined {
  if (orderedVisibleIds.length === 0) return undefined;
  if (activeSurfaceId && orderedVisibleIds.includes(activeSurfaceId)) {
    return activeSurfaceId;
  }
  return orderedVisibleIds[0];
}

/**
 * Computes the next active tab when `removedId` is dismissed or deleted.
 * Focuses the next adjacent surface, or the previous one when `removedId` was last.
 */
export function resolveNextActiveAfterRemoval(
  orderedVisibleIds: readonly string[],
  removedId: string,
  currentActiveId?: string,
): string | undefined {
  const remaining = orderedVisibleIds.filter(id => id !== removedId);
  if (remaining.length === 0) return undefined;

  const effectiveActive = resolveActiveSurfaceId(orderedVisibleIds, currentActiveId);
  if (effectiveActive !== removedId && effectiveActive && remaining.includes(effectiveActive)) {
    return effectiveActive;
  }

  const removedIndex = orderedVisibleIds.indexOf(removedId);
  if (removedIndex < 0) return remaining[0];
  return remaining[Math.min(removedIndex, remaining.length - 1)];
}

function sectionIdsForSurface(
  orderedVisibleIds: readonly string[],
  pinnedSet: ReadonlySet<string>,
  surfaceId: string,
): string[] {
  const isPinned = pinnedSet.has(surfaceId);
  return orderedVisibleIds.filter(id => pinnedSet.has(id) === isPinned);
}

/** Whether `surfaceId` can move by `delta` (`-1` up, `+1` down) within its pin group. */
export function canMoveSurface(
  orderedVisibleIds: readonly string[],
  pinnedSet: ReadonlySet<string>,
  surfaceId: string,
  delta: -1 | 1,
): boolean {
  const section = sectionIdsForSurface(orderedVisibleIds, pinnedSet, surfaceId);
  const index = section.indexOf(surfaceId);
  if (index < 0) return false;
  const target = index + delta;
  return target >= 0 && target < section.length;
}

function withUpdatedAt(layout: PaneLayout, patch: Partial<PaneLayout>): PaneLayout {
  return {
    ...layout,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
}

function toggleListMember(list: readonly string[], id: string): string[] {
  return list.includes(id) ? list.filter(item => item !== id) : [...list, id];
}

/** Toggles whether `surfaceId` is pinned in `layout`. */
export function togglePinSurface(layout: PaneLayout, surfaceId: string): PaneLayout {
  return withUpdatedAt(layout, {
    pinned: toggleListMember(layout.pinned, surfaceId),
  });
}

/** Toggles whether `surfaceId` is collapsed (in stack mode) in `layout`. */
export function toggleCollapseSurface(layout: PaneLayout, surfaceId: string): PaneLayout {
  return withUpdatedAt(layout, {
    collapsed: toggleListMember(layout.collapsed, surfaceId),
  });
}

/** Returns a copy of `layout` with `activeSurfaceId` set (or omitted when `undefined`). */
export function withActiveSurface(layout: PaneLayout, activeSurfaceId?: string): PaneLayout {
  const {activeSurfaceId: _prev, ...rest} = layout;
  return activeSurfaceId !== undefined ? {...rest, activeSurfaceId} : rest;
}

/** Selects `surfaceId` as the active surface in Tabs mode. */
export function selectActiveSurface(layout: PaneLayout, surfaceId: string): PaneLayout {
  return withUpdatedAt(withActiveSurface(layout, surfaceId), {});
}

/**
 * Moves `surfaceId` up (`-1`) or down (`+1`) within its pin group.
 * Returns `undefined` if the move is out of bounds.
 */
export function moveSurfaceByOffset(
  layout: PaneLayout,
  orderedVisibleIds: readonly string[],
  surfaceId: string,
  delta: -1 | 1,
): PaneLayout | undefined {
  const pinnedSet = new Set(layout.pinned);
  const section = sectionIdsForSurface(orderedVisibleIds, pinnedSet, surfaceId);
  const index = section.indexOf(surfaceId);
  const targetIndex = index + delta;
  if (index < 0 || targetIndex < 0 || targetIndex >= section.length) {
    return undefined;
  }

  const neighborId = section[targetIndex];
  const nextOrder = [...orderedVisibleIds];
  const posA = nextOrder.indexOf(surfaceId);
  const posB = nextOrder.indexOf(neighborId);
  if (posA < 0 || posB < 0) return undefined;
  nextOrder[posA] = neighborId;
  nextOrder[posB] = surfaceId;
  return withUpdatedAt(layout, {order: nextOrder});
}

/**
 * Reorders `sourceId` to the position of `targetId` in `orderedVisibleIds`.
 * Returns `undefined` when either ID is missing or they are identical.
 */
export function reorderSurface(
  layout: PaneLayout,
  orderedVisibleIds: readonly string[],
  sourceId: string,
  targetId: string,
): PaneLayout | undefined {
  if (!sourceId || !targetId || sourceId === targetId) return undefined;
  const sourceIndex = orderedVisibleIds.indexOf(sourceId);
  const targetIndex = orderedVisibleIds.indexOf(targetId);
  if (sourceIndex < 0 || targetIndex < 0) return undefined;

  const nextOrder = orderedVisibleIds.filter(id => id !== sourceId);
  nextOrder.splice(targetIndex, 0, sourceId);
  return withUpdatedAt(layout, {order: nextOrder});
}
