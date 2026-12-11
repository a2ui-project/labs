/*
 * Copyright 2024 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *      https://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import {basicCatalog} from '@a2ui/lit/v0_9';
import * as v0_9 from '@a2ui/web_core/v0_9';
import {injectBasicCatalogStyles, basicCatalog as v1BasicCatalog} from '@a2ui/web_core/v1_0';

let stylesInjected = false;

function ensureCatalogStylesInjected(): void {
  if (stylesInjected) {
    return;
  }
  if (
    typeof CSSStyleSheet === 'undefined' ||
    typeof CSSStyleSheet.prototype.replaceSync !== 'function'
  ) {
    return;
  }
  try {
    injectBasicCatalogStyles();
    stylesInjected = true;
  } catch {
    // Minimal DOM test environments without constructable stylesheet support can skip style injection.
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function extractCreatedSurfaceId(messages: readonly Record<string, unknown>[]): string | null {
  for (const msg of messages) {
    if (!isPlainRecord(msg)) {
      continue;
    }
    const createSurface = msg['createSurface'];
    if (isPlainRecord(createSurface) && typeof createSurface['surfaceId'] === 'string') {
      return createSurface['surfaceId'];
    }
  }
  return null;
}

/**
 * Owns the A2UI dual-catalog `MessageProcessor` (`v0.9` + `v1.0`) and manages
 * surface lifecycles for Direct Prose preview and multi-turn Live Chat modes.
 */
export class SurfaceManager {
  readonly processor: v0_9.MessageProcessor<v0_9.ComponentApi>;
  private _activePreviewId: string | null = null;

  constructor() {
    ensureCatalogStylesInjected();
    this.processor = new v0_9.MessageProcessor<v0_9.ComponentApi>(
      [basicCatalog, v1BasicCatalog],
      async () => {},
    );
  }

  /**
   * Replaces the Direct Prose preview surface with `messages`.
   *
   * Unconditionally deletes any active preview surface first (including when
   * `messages` is empty on abstention) so repeated edits never raise
   * `A2uiIntegrityError` and stale preview cards clear immediately.
   *
   * @param messages Serialized A2UI messages from `/api/prose`.
   * @returns The newly created `surfaceId`, or `null` when abstained.
   */
  applyProseResponse(messages: readonly Record<string, unknown>[]): string | null {
    if (this._activePreviewId !== null) {
      this.deleteIfPresent(this._activePreviewId);
      this._activePreviewId = null;
    }
    if (messages.length === 0) {
      return null;
    }
    const nextSurfaceId = extractCreatedSurfaceId(messages);
    if (nextSurfaceId !== null) {
      this.deleteIfPresent(nextSurfaceId);
    }
    this.processor.processMessages(messages as unknown as v0_9.ProcessableMessage[]);
    if (nextSurfaceId !== null && this.getSurface(nextSurfaceId) !== undefined) {
      this._activePreviewId = nextSurfaceId;
      return nextSurfaceId;
    }
    return null;
  }

  /**
   * Applies A2UI messages for one Live Chat assistant turn while preserving
   * all prior `card_turn_<N>` surfaces in scrollback.
   *
   * @param surfaceId Unique per-turn surface identifier (such as `card_turn_1`).
   * @param messages Serialized A2UI messages from `/api/chat`.
   * @returns Whether `surfaceId` exists in the processor after applying `messages`.
   */
  applyChatTurnMessages(surfaceId: string, messages: readonly Record<string, unknown>[]): boolean {
    this.deleteIfPresent(surfaceId);
    if (messages.length === 0) {
      return false;
    }
    this.processor.processMessages(messages as unknown as v0_9.ProcessableMessage[]);
    return this.getSurface(surfaceId) !== undefined;
  }

  /** Returns the active `SurfaceModel` for `surfaceId`, if present. */
  getSurface(surfaceId: string): v0_9.SurfaceModel<v0_9.ComponentApi> | undefined {
    return this.processor.model.getSurface(surfaceId);
  }

  /** Deletes all surfaces currently managed by the processor. */
  clearAll(): void {
    for (const surfaceId of Array.from(this.processor.model.surfacesMap.keys())) {
      this.processor.model.deleteSurface(surfaceId);
    }
    this._activePreviewId = null;
  }

  private deleteIfPresent(surfaceId: string): void {
    if (this.processor.model.getSurface(surfaceId) !== undefined) {
      this.processor.model.deleteSurface(surfaceId);
    }
  }
}
