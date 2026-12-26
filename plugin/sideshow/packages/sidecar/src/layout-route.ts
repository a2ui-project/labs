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

import fs from 'node:fs';
import {IncomingMessage, ServerResponse} from 'node:http';
import {DEFAULT_PANE_LAYOUT, isValidId, type PaneLayout, parsePaneLayout} from '@sideshow/protocol';
import {
  conversationDir,
  legacyFile,
  StoreLockError,
  SurfaceStore,
} from '@sideshow/protocol/store-fs';

/** Dependencies of `handleLayoutUpdate`. */
export interface LayoutUpdateOptions {
  /** Plugin data directory holding `conversations/`. */
  dataDir: string;
  /** Store to persist layout to; defaults to a `SurfaceStore` over `dataDir`. */
  store?: SurfaceStore;
}

/** Validated body of `POST /api/layout`. */
interface LayoutUpdateRequest {
  conversationId: string;
  layout: PaneLayout;
}

const MAX_BODY_BYTES = 8 * 1024;

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  if (res.writableEnded) return;
  res.writeHead(status, {'Content-Type': 'application/json'});
  res.end(JSON.stringify(body));
}

function parseValidatedLayout(raw: unknown): PaneLayout | string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return 'Invalid layout payload';
  }
  const version = (raw as Record<string, unknown>).version;
  if (version !== 1) {
    return `Unsupported layout version: ${String(version)}`;
  }
  const parsed = parsePaneLayout(raw);
  return parsed.valid ? parsed.layout : 'Invalid layout payload';
}

/** Parses and validates the request body; returns an error message when invalid. */
function parseLayoutRequest(body: string): LayoutUpdateRequest | string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body || '{}');
  } catch {
    return 'Malformed JSON body';
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return 'Request body must be a JSON object';
  }
  const {conversationId, layout: rawLayout} = parsed as Record<string, unknown>;
  if (!isValidId(conversationId) || conversationId === '_new') {
    return `Invalid conversationId: ${String(conversationId)}`;
  }
  const layout = parseValidatedLayout(rawLayout);
  if (typeof layout === 'string') {
    return layout;
  }
  return {conversationId, layout};
}

/** Whether the conversation has a store directory or a legacy flat file to migrate. */
function conversationExists(dataDir: string, conversationId: string): boolean {
  return (
    fs.existsSync(conversationDir(dataDir, conversationId)) ||
    fs.existsSync(legacyFile(dataDir, conversationId))
  );
}

async function saveLayout(
  res: ServerResponse,
  store: SurfaceStore,
  request: LayoutUpdateRequest,
): Promise<void> {
  if (!conversationExists(store.dataDir, request.conversationId)) {
    // Taking the lock would create an empty conversation directory.
    sendJson(res, 200, {saved: false, layout: DEFAULT_PANE_LAYOUT});
    return;
  }
  try {
    const layout = await store.writeLayoutAsync(request.conversationId, request.layout);
    sendJson(res, 200, {saved: true, layout});
  } catch (err) {
    if (err instanceof StoreLockError) {
      sendJson(res, 423, {error: `Store is locked: ${err.message}`});
      return;
    }
    console.error('[layout-route] Failed to save layout:', err);
    sendJson(res, 500, {error: (err as Error)?.message ?? String(err)});
  }
}

/**
 * Handles `POST /api/layout` with body `{conversationId, layout}`.
 *
 * Validates `conversationId` and a `version === 1` `PaneLayout` payload, then
 * persists `_layout.json` under the conversation lock without bumping `_seq`.
 * Responds `200 {saved, layout}` (`saved: false` when the conversation does
 * not exist on disk), `400` for an invalid body, `413` for a body over 8 KB,
 * and `423` when the lock cannot be acquired in time.
 */
export function handleLayoutUpdate(
  req: IncomingMessage,
  res: ServerResponse,
  options: LayoutUpdateOptions,
): void {
  const store = options.store ?? new SurfaceStore(options.dataDir);
  const chunks: Buffer[] = [];
  let bytesReceived = 0;

  req.on('error', err => {
    console.error('[layout-route] Request stream error:', err);
    if (!res.writableEnded) {
      sendJson(res, 400, {error: 'Request stream aborted'});
    }
  });

  req.on('data', (chunk: Buffer | string) => {
    if (res.writableEnded) return;
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytesReceived += buf.length;
    if (bytesReceived > MAX_BODY_BYTES) {
      req.pause();
      // Destroy the request only once the 413 is flushed, so it is not cut off.
      res.once('finish', () => req.destroy());
      sendJson(res, 413, {error: 'Payload Too Large: Maximum size 8KB'});
      return;
    }
    chunks.push(buf);
  });

  req.on('end', () => {
    if (res.writableEnded) return;
    const request = parseLayoutRequest(Buffer.concat(chunks).toString('utf-8'));
    if (typeof request === 'string') {
      sendJson(res, 400, {error: request});
      return;
    }
    void saveLayout(res, store, request);
  });
}
