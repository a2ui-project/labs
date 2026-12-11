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

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {DEFAULT_PANE_LAYOUT} from '@sideshow/protocol';
import {layoutFile, SurfaceStore} from '@sideshow/protocol/store-fs';
import {handleLayoutUpdate} from '../src/layout-route.js';

describe('handleLayoutUpdate', () => {
  let tmpDir: string;
  let store: SurfaceStore;
  let server: http.Server;
  let port: number;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'layout-route-test-'));
    store = new SurfaceStore(tmpDir, {lockTimeoutMs: 50});
    server = http.createServer((req, res) => {
      handleLayoutUpdate(req, res, {dataDir: tmpDir, store});
    });
    await new Promise<void>(resolve => {
      server.listen(0, '127.0.0.1', () => {
        port = (server.address() as {port: number}).port;
        resolve();
      });
    });
  });

  afterEach(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    fs.rmSync(tmpDir, {recursive: true, force: true});
  });

  const postLayout = (body: unknown): Promise<{status: number; body: string}> =>
    new Promise((resolve, reject) => {
      const payload = typeof body === 'string' ? body : JSON.stringify(body);
      const req = http.request(
        `http://127.0.0.1:${port}/api/layout`,
        {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
        },
        res => {
          let data = '';
          res.on('data', chunk => {
            data += chunk;
          });
          res.on('end', () => resolve({status: res.statusCode ?? 0, body: data}));
        },
      );
      req.on('error', err => {
        // Destroyed socket after 413 can surface as ECONNRESET if client wasn't done writing.
        if ((err as NodeJS.ErrnoException).code === 'ECONNRESET') return;
        reject(err);
      });
      req.end(payload);
    });

  const seed = (convId: string, surfaceIds: string[]) => {
    store.commit(
      convId,
      'c1',
      surfaceIds.map(surfaceId => ({
        version: '1.0',
        createSurface: {surfaceId, catalogId: 'basic'},
      })),
    );
  };

  it('persists a valid v1 layout without bumping _seq', async () => {
    seed('conv-1', ['main', 'board']);
    const seqBefore = store.generation('conv-1');

    const res = await postLayout({
      conversationId: 'conv-1',
      layout: {
        version: 1,
        viewMode: 'tabs',
        activeSurfaceId: 'board',
        order: ['board', 'main', 'gone'],
        pinned: ['board'],
        collapsed: ['main'],
      },
    });

    expect(res.status).toBe(200);
    const parsed = JSON.parse(res.body);
    expect(parsed.saved).toBe(true);
    expect(parsed.layout).toMatchObject({
      version: 1,
      viewMode: 'tabs',
      activeSurfaceId: 'board',
      order: ['board', 'main'],
      pinned: ['board'],
      collapsed: ['main'],
    });
    expect(typeof parsed.layout.updatedAt).toBe('string');
    expect(parsed.layout.updatedAt.length).toBeGreaterThan(0);
    expect(fs.existsSync(layoutFile(tmpDir, 'conv-1'))).toBe(true);
    expect(store.generation('conv-1')).toBe(seqBefore);
  });

  it('returns 400 on version !== 1, invalid ids, or malformed payloads', async () => {
    const tooManyIds = Array.from({length: 201}, (_, i) => `s${i}`);
    const validLayout = {
      version: 1,
      viewMode: 'stack',
      order: ['main'],
      pinned: [],
      collapsed: [],
    };
    const cases: unknown[] = [
      {conversationId: '../bad', layout: validLayout},
      {conversationId: '_new', layout: validLayout},
      {conversationId: 'conv-1', layout: {...validLayout, version: 2}},
      {conversationId: 'conv-1', layout: {...validLayout, version: 0}},
      {conversationId: 'conv-1', layout: {...validLayout, version: '1'}},
      {
        conversationId: 'conv-1',
        layout: {...validLayout, viewMode: 'grid'},
      },
      {
        conversationId: 'conv-1',
        layout: {...validLayout, order: ['../bad']},
      },
      {
        conversationId: 'conv-1',
        layout: {...validLayout, pinned: ['../bad']},
      },
      {
        conversationId: 'conv-1',
        layout: {...validLayout, activeSurfaceId: '../bad'},
      },
      {
        conversationId: 'conv-1',
        layout: {...validLayout, order: tooManyIds},
      },
      {conversationId: 'conv-1', layout: null},
      {conversationId: 'conv-1'},
      '{not json',
      'null',
      '[]',
    ];

    for (const body of cases) {
      const res = await postLayout(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
  });

  it('returns 413 when body exceeds 8 KB', async () => {
    const res = await postLayout({
      conversationId: 'conv-1',
      layout: {
        version: 1,
        viewMode: 'stack',
        order: [],
        pinned: [],
        collapsed: [],
        pad: 'x'.repeat(9 * 1024),
      },
    });
    expect(res.status).toBe(413);
    expect(JSON.parse(res.body)).toEqual({
      error: 'Payload Too Large: Maximum size 8KB',
    });
  });

  it('returns 200 {saved: false} without creating a missing conversation directory', async () => {
    const res = await postLayout({
      conversationId: 'conv-missing',
      layout: {
        version: 1,
        viewMode: 'stack',
        order: [],
        pinned: [],
        collapsed: [],
      },
    });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({
      saved: false,
      layout: DEFAULT_PANE_LAYOUT,
    });
    expect(fs.existsSync(path.join(tmpDir, 'conversations', 'conv-missing'))).toBe(false);
  });

  it('returns 423 when the conversation lock is held', async () => {
    seed('conv-locked', ['main']);
    fs.writeFileSync(
      path.join(tmpDir, 'conversations', 'conv-locked', '.lock'),
      `${process.pid} held`,
    );

    const res = await postLayout({
      conversationId: 'conv-locked',
      layout: {
        version: 1,
        viewMode: 'stack',
        order: ['main'],
        pinned: ['main'],
        collapsed: [],
      },
    });
    expect(res.status).toBe(423);
    expect(fs.existsSync(layoutFile(tmpDir, 'conv-locked'))).toBe(false);
  });

  it('returns 500 when writeLayoutAsync rejects unexpectedly', async () => {
    seed('conv-err', ['main']);
    vi.spyOn(store, 'writeLayoutAsync').mockRejectedValueOnce(new Error('disk full'));
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      const res = await postLayout({
        conversationId: 'conv-err',
        layout: {
          version: 1,
          viewMode: 'stack',
          order: ['main'],
          pinned: [],
          collapsed: [],
        },
      });
      expect(res.status).toBe(500);
      expect(JSON.parse(res.body)).toEqual({error: 'disk full'});
    } finally {
      errSpy.mockRestore();
    }
  });

  it('handles request stream errors without throwing unhandled errors', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const req = new EventEmitter() as unknown as http.IncomingMessage;
      let statusCode = 0;
      let body = '';
      const res = {
        writableEnded: false,
        writeHead(status: number) {
          statusCode = status;
          return this;
        },
        end(chunk?: string) {
          body = chunk ?? '';
          this.writableEnded = true;
          return this;
        },
        once() {
          return this;
        },
      } as unknown as http.ServerResponse;

      handleLayoutUpdate(req, res, {dataDir: tmpDir, store});
      req.emit('error', new Error('aborted'));

      expect(statusCode).toBe(400);
      expect(JSON.parse(body)).toEqual({error: 'Request stream aborted'});
    } finally {
      errSpy.mockRestore();
    }
  });
});
