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

import {describe, it, expect, beforeEach, afterEach, vi} from 'vitest';
import {
  createSidecarServer,
  defaultStaticDir,
  resolveConfigWsBaseUrl,
  SidecarDeps,
} from '../src/server.js';
import {StoreReader} from '../src/store-reader.js';
import {ChangeNotifier} from '../src/change-notifier.js';
import {parseWsEvent, type StreamEvent} from '@sideshow/protocol';
import {SurfaceStore} from '@sideshow/protocol/store-fs';
import {WebSocket} from 'ws';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

describe('SidecarServer', () => {
  let tmpDir: string;
  let staticDir: string;
  let convDir: string;
  let server: http.Server;
  let port: number;
  let storeReader: StoreReader;
  let notifier: ChangeNotifier;

  const env = {
    port: 0,
    uiToken: 'test-secret-token',
    conversationId: 'default-conv-id',
    projectId: 'test-project',
    agentapiExe: '/bin/fake-agentapi',
    dataDir: '',
  };

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sidecar-server-test-'));
    staticDir = path.join(tmpDir, 'app-dist');
    convDir = path.join(tmpDir, 'conversations');
    fs.mkdirSync(staticDir, {recursive: true});
    fs.mkdirSync(convDir, {recursive: true});
    fs.writeFileSync(path.join(staticDir, 'index.html'), '<html>Pane App</html>');

    env.dataDir = tmpDir;
    storeReader = new StoreReader(tmpDir);
    notifier = new ChangeNotifier(tmpDir, 50);

    const deps: SidecarDeps = {
      storeReader,
      notifier,
      staticDir,
      keepaliveIntervalMs: 500,
    };

    server = createSidecarServer(env, deps);

    await new Promise<void>(resolve => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as any;
        port = addr.port;
        resolve();
      });
    });
  });

  afterEach(async () => {
    notifier.close();
    await new Promise<void>(resolve => {
      server.close(() => resolve());
    });
    fs.rmSync(tmpDir, {recursive: true, force: true});
  });

  const request = async (
    urlPath: string,
    options: {
      method?: string;
      headers?: Record<string, string>;
      body?: string;
    } = {},
  ): Promise<{
    status: number;
    headers: http.IncomingHttpHeaders;
    body: string;
  }> => {
    const method = options.method || 'GET';
    const headers: Record<string, string> = {...(options.headers || {})};
    if (method === 'POST' && !headers['Content-Type'] && !headers['content-type']) {
      headers['Content-Type'] = 'application/json';
    }
    return new Promise((resolve, reject) => {
      const req = http.request(
        `http://127.0.0.1:${port}${urlPath}`,
        {
          method,
          headers,
        },
        res => {
          let data = '';
          res.on('data', chunk => {
            data += chunk;
          });
          res.on('end', () => {
            resolve({
              status: res.statusCode || 0,
              headers: res.headers,
              body: data,
            });
          });
        },
      );
      req.on('error', reject);
      if (options.body) {
        req.write(options.body);
      }
      req.end();
    });
  };

  it('handles OPTIONS preflight with 204 and CORS headers including echoed Origin', async () => {
    const res = await request('/api/config', {method: 'OPTIONS'});
    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe('*');
    expect(res.headers['access-control-allow-credentials']).toBe('true');
    expect(res.headers['access-control-allow-methods']).toContain('GET, POST, OPTIONS');

    const resNullOrigin = await request('/_sidecar/send-message', {
      method: 'OPTIONS',
      headers: {Origin: 'null'},
    });
    expect(resNullOrigin.status).toBe(204);
    expect(resNullOrigin.headers['access-control-allow-origin']).toBe('null');
    expect(resNullOrigin.headers['vary']).toBe('Origin');
  });

  it('serves GET /api/health with status ok', async () => {
    const res = await request('/api/health');
    expect(res.status).toBe(200);
    const data = JSON.parse(res.body);
    expect(data.status).toBe('ok');
    expect(typeof data.uptime).toBe('number');
  });

  it('serves GET /api/config with configured conversationId and loopback wsBaseUrl', async () => {
    const res = await request('/api/config');
    expect(res.status).toBe(200);
    const data = JSON.parse(res.body);
    expect(data.conversationId).toBe('default-conv-id');
    expect(data.projectId).toBe('test-project');
    expect(data.wsBaseUrl).toBe(`ws://127.0.0.1:${port}/api/ws`);
  });

  it('derives wsBaseUrl from getBaseUrl in /api/config without leaking query tokens', async () => {
    let gatewayUrl: string | undefined =
      'https://proxy.example.com/sidecar/a2ui/?token=secret-tok#frag';
    const customServer = createSidecarServer(env, {
      storeReader,
      notifier,
      staticDir,
      getBaseUrl: () => gatewayUrl,
    });
    await new Promise<void>(resolve => customServer.listen(0, '127.0.0.1', resolve));
    const customPort = (customServer.address() as any).port;
    try {
      const fetchConfig = async () =>
        new Promise<Record<string, unknown>>((resolve, reject) => {
          http
            .get(`http://127.0.0.1:${customPort}/api/config`, res => {
              let body = '';
              res.on('data', chunk => {
                body += chunk.toString('utf-8');
              });
              res.on('end', () => resolve(JSON.parse(body)));
            })
            .on('error', reject);
        });

      expect((await fetchConfig()).wsBaseUrl).toBe('wss://proxy.example.com/sidecar/a2ui/api/ws');

      gatewayUrl = 'http://localhost:54288?token=secret-tok';
      expect((await fetchConfig()).wsBaseUrl).toBe('ws://localhost:54288/api/ws');

      gatewayUrl = undefined;
      expect((await fetchConfig()).wsBaseUrl).toBe(`ws://127.0.0.1:${customPort}/api/ws`);
    } finally {
      await new Promise<void>(resolve => customServer.close(() => resolve()));
    }
  });

  it('resolveConfigWsBaseUrl handles malformed URLs, non-http schemes, and zero port', () => {
    expect(resolveConfigWsBaseUrl('not-a-url', 54286)).toBe('ws://127.0.0.1:54286/api/ws');
    expect(resolveConfigWsBaseUrl('plugin://sideshow/', 54286)).toBe('ws://127.0.0.1:54286/api/ws');
    expect(resolveConfigWsBaseUrl(undefined, 0)).toBeUndefined();
  });

  it('reports a buildId from index.html mtime that changes after a repackage', async () => {
    const indexPath = path.join(staticDir, 'index.html');
    const first = JSON.parse((await request('/api/config')).body).buildId;
    expect(first).toBe(String(Math.round(fs.statSync(indexPath).mtimeMs)));

    const later = new Date(fs.statSync(indexPath).mtimeMs + 5_000);
    fs.utimesSync(indexPath, later, later);
    const second = JSON.parse((await request('/api/config')).body).buildId;
    expect(second).not.toBe(first);
    expect(second).toBe(String(Math.round(fs.statSync(indexPath).mtimeMs)));
  });

  it('serves GET /preload.js with javascript content type', async () => {
    const res = await request('/preload.js');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/javascript');
    expect(res.body).toContain('window.sidecar');
  });

  describe('GET /api/stream', () => {
    it('returns 401 when token is missing or invalid', async () => {
      const res1 = await request('/api/stream');
      expect(res1.status).toBe(401);

      const res2 = await request('/api/stream?token=wrong_token');
      expect(res2.status).toBe(401);
    });

    it('returns 400 when conversationId is invalid', async () => {
      const res = await request('/api/stream?token=test-secret-token&conversationId=../bad/id');
      expect(res.status).toBe(400);
      expect(res.body).toContain('Invalid or missing conversationId');

      const resNew = await request('/api/stream?token=test-secret-token&conversationId=_new');
      expect(resNew.status).toBe(400);
      expect(resNew.body).toContain('Invalid or missing conversationId: _new');
    });

    it('connects to SSE stream and sends the snapshot of existing surfaces', async () => {
      const convId = 'default-conv-id';
      new SurfaceStore(tmpDir).commit(convId, 'c1', [
        {
          version: 'v0.9',
          createSurface: {surfaceId: 's1', catalogId: 'basic'},
        },
      ]);

      return new Promise<void>((resolve, reject) => {
        const req = http.request(
          `http://127.0.0.1:${port}/api/stream?token=test-secret-token&conversationId=${convId}`,
          {method: 'GET'},
          res => {
            expect(res.statusCode).toBe(200);
            expect(res.headers['content-type']).toContain('text/event-stream');

            let buffer = '';
            res.on('data', chunk => {
              buffer += chunk.toString('utf-8');
              if (buffer.includes('event: snapshot') && buffer.includes('"surfaceId":"s1"')) {
                req.destroy();
                resolve();
              }
            });
            res.on('error', reject);
          },
        );
        req.on('error', (err: any) => {
          if (err.code === 'ECONNRESET') resolve();
          else reject(err);
        });
        req.end();
      });
    });
  });

  describe('POST /api/surfaces/delete', () => {
    const surfaceFile = (convId: string, surfaceId: string) =>
      path.join(convDir, convId, `${surfaceId}.jsonl`);

    const seed = (convId: string, surfaceId: string) =>
      new SurfaceStore(tmpDir).commit(convId, 'c1', [
        {version: '1.0', createSurface: {surfaceId, catalogId: 'basic'}},
      ]);

    const postDelete = (body: unknown, token: string | null = 'test-secret-token') =>
      request('/api/surfaces/delete', {
        method: 'POST',
        headers: token ? {'X-Sidecar-Token': token} : {},
        body: typeof body === 'string' ? body : JSON.stringify(body),
      });

    it('returns 401 without a valid token and leaves the file', async () => {
      seed('conv-del', 'main');
      const body = {
        conversationId: 'conv-del',
        surfaceId: 'main',
        reason: 'dismissed',
      };
      expect((await postDelete(body, null)).status).toBe(401);
      expect((await postDelete(body, 'wrong')).status).toBe(401);
      expect(fs.existsSync(surfaceFile('conv-del', 'main'))).toBe(true);
    });

    it('returns 400 for bad ids, a bad reason, or malformed JSON', async () => {
      const cases: unknown[] = [
        {conversationId: '../x', surfaceId: 'main', reason: 'dismissed'},
        {conversationId: '_new', surfaceId: 'main', reason: 'dismissed'},
        {
          conversationId: 'conv-del',
          surfaceId: '../main',
          reason: 'dismissed',
        },
        {conversationId: 'conv-del', surfaceId: 'main', reason: 'other'},
        {conversationId: 'conv-del', surfaceId: 'main'},
        '{not json',
        'null',
      ];
      for (const body of cases) {
        const res = await postDelete(body);
        expect(res.status, JSON.stringify(body)).toBe(400);
      }
    });

    it('returns 413 for a body over 4 KB', async () => {
      const res = await postDelete({
        conversationId: 'conv-del',
        surfaceId: 'main',
        reason: 'dismissed',
        pad: 'x'.repeat(5000),
      });
      expect(res.status).toBe(413);
      expect(JSON.parse(res.body)).toEqual({
        error: 'Payload Too Large: Maximum size 4KB',
      });
    });

    it('reports deleted false for an unknown conversation without creating its directory', async () => {
      const res = await postDelete({
        conversationId: 'conv-unknown',
        surfaceId: 'main',
        reason: 'dismissed',
      });
      expect(res.status).toBe(200);
      expect(JSON.parse(res.body)).toEqual({deleted: false});
      expect(fs.existsSync(path.join(convDir, 'conv-unknown'))).toBe(false);
    });

    it('migrates a legacy flat file before deleting from it', async () => {
      const line = {
        seq: 1,
        callId: 'c1',
        ts: 't',
        message: {
          version: '1.0',
          createSurface: {surfaceId: 'main', catalogId: 'basic'},
        },
      };
      fs.writeFileSync(path.join(convDir, 'conv-legacy.jsonl'), JSON.stringify(line) + '\n');
      const res = await postDelete({
        conversationId: 'conv-legacy',
        surfaceId: 'main',
        reason: 'submitted',
      });
      expect(JSON.parse(res.body)).toEqual({deleted: true});
      expect(fs.existsSync(path.join(convDir, 'conv-legacy.jsonl.migrated'))).toBe(true);
    });

    it('unlinks the surface file, bumps _seq, and reports deleted', async () => {
      seed('conv-del', 'main');
      const res = await postDelete({
        conversationId: 'conv-del',
        surfaceId: 'main',
        reason: 'submitted',
      });
      expect(res.status).toBe(200);
      expect(JSON.parse(res.body)).toEqual({deleted: true});
      expect(fs.existsSync(surfaceFile('conv-del', 'main'))).toBe(false);
      expect(new SurfaceStore(tmpDir).generation('conv-del')).toBe(2);

      const again = await postDelete({
        conversationId: 'conv-del',
        surfaceId: 'main',
        reason: 'dismissed',
      });
      expect(again.status).toBe(200);
      expect(JSON.parse(again.body)).toEqual({deleted: false});
    });

    it('returns 423 when the conversation lock cannot be taken', async () => {
      seed('conv-locked', 'main');
      fs.writeFileSync(path.join(convDir, 'conv-locked', '.lock'), `${process.pid} held`);
      const lockedServer = createSidecarServer(env, {
        storeReader,
        notifier,
        staticDir,
        surfaceStore: new SurfaceStore(tmpDir, {lockTimeoutMs: 30}),
      });
      await new Promise<void>(resolve => lockedServer.listen(0, '127.0.0.1', resolve));
      const lockedPort = (lockedServer.address() as any).port;
      try {
        const res = await new Promise<{status: number; body: string}>((resolve, reject) => {
          const req = http.request(
            `http://127.0.0.1:${lockedPort}/api/surfaces/delete?token=test-secret-token`,
            {
              method: 'POST',
              headers: {'Content-Type': 'application/json'},
            },
            r => {
              let data = '';
              r.on('data', c => (data += c));
              r.on('end', () => resolve({status: r.statusCode || 0, body: data}));
            },
          );
          req.on('error', reject);
          req.end(
            JSON.stringify({
              conversationId: 'conv-locked',
              surfaceId: 'main',
              reason: 'dismissed',
            }),
          );
        });
        expect(res.status).toBe(423);
        expect(fs.existsSync(surfaceFile('conv-locked', 'main'))).toBe(true);
      } finally {
        await new Promise<void>(resolve => lockedServer.close(() => resolve()));
      }
    });

    it('returns 500 when the store fails unexpectedly', async () => {
      seed('c', 's');
      const failing = new SurfaceStore(tmpDir);
      vi.spyOn(failing, 'deleteSurfaceAsync').mockRejectedValue(new Error('disk on fire'));
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const failingServer = createSidecarServer(env, {
        storeReader,
        notifier,
        staticDir,
        surfaceStore: failing,
      });
      await new Promise<void>(resolve => failingServer.listen(0, '127.0.0.1', resolve));
      const failingPort = (failingServer.address() as any).port;
      try {
        const status = await new Promise<number>((resolve, reject) => {
          const req = http.request(
            `http://127.0.0.1:${failingPort}/api/surfaces/delete?token=test-secret-token`,
            {method: 'POST', headers: {'Content-Type': 'application/json'}},
            r => {
              r.resume();
              r.on('end', () => resolve(r.statusCode || 0));
            },
          );
          req.on('error', reject);
          req.end(
            JSON.stringify({
              conversationId: 'c',
              surfaceId: 's',
              reason: 'dismissed',
            }),
          );
        });
        expect(status).toBe(500);
      } finally {
        errSpy.mockRestore();
        await new Promise<void>(resolve => failingServer.close(() => resolve()));
      }
    });
  });

  describe('POST /api/layout', () => {
    it('requires a valid X-Sidecar-Token and persists layout when authorized', async () => {
      new SurfaceStore(tmpDir).commit('conv-layout', 'c1', [
        {
          version: '1.0',
          createSurface: {surfaceId: 'main', catalogId: 'basic'},
        },
      ]);
      const payload = JSON.stringify({
        conversationId: 'conv-layout',
        layout: {
          version: 1,
          viewMode: 'tabs',
          activeSurfaceId: 'main',
          order: ['main'],
          pinned: ['main'],
          collapsed: [],
        },
      });

      const unauth = await request('/api/layout', {
        method: 'POST',
        body: payload,
      });
      expect(unauth.status).toBe(401);

      const badToken = await request('/api/layout', {
        method: 'POST',
        headers: {'X-Sidecar-Token': 'wrong'},
        body: payload,
      });
      expect(badToken.status).toBe(401);

      const auth = await request('/api/layout', {
        method: 'POST',
        headers: {'X-Sidecar-Token': 'test-secret-token'},
        body: payload,
      });
      expect(auth.status).toBe(200);
      const body = JSON.parse(auth.body);
      expect(body.saved).toBe(true);
      expect(body.layout.pinned).toEqual(['main']);
    });
  });

  describe('POST /_sidecar/send-message', () => {
    it('returns 401 when token is missing or invalid', async () => {
      const res = await request('/_sidecar/send-message', {
        method: 'POST',
        body: JSON.stringify({
          conversationId: 'default-conv-id',
          message: 'hello',
        }),
      });
      expect(res.status).toBe(401);
    });

    it('returns 415 when Content-Type is not application/json or text/plain (M2)', async () => {
      const res = await request('/_sidecar/send-message?token=test-secret-token', {
        method: 'POST',
        headers: {'Content-Type': 'application/x-www-form-urlencoded'},
        body: JSON.stringify({
          conversationId: 'default-conv-id',
          message: 'hello',
        }),
      });
      expect(res.status).toBe(415);
      expect(res.body).toContain('Unsupported Media Type');
    });

    it('returns 400 when payload is malformed JSON', async () => {
      const res = await request('/_sidecar/send-message?token=test-secret-token', {
        method: 'POST',
        body: 'invalid-json',
      });
      expect(res.status).toBe(400);
      expect(res.body).toContain('Malformed JSON');
    });

    it('returns 400 when conversationId is invalid or missing', async () => {
      const res1 = await request('/_sidecar/send-message?token=test-secret-token', {
        method: 'POST',
        body: JSON.stringify({message: 'hello'}),
      });
      expect(res1.status).toBe(400);

      const res2 = await request('/_sidecar/send-message?token=test-secret-token', {
        method: 'POST',
        body: JSON.stringify({conversationId: '../bad', message: 'hello'}),
      });
      expect(res2.status).toBe(400);
      expect(res2.body).toContain('Invalid conversationId');
    });

    it('returns 400 when message is empty or missing', async () => {
      const res = await request('/_sidecar/send-message?token=test-secret-token', {
        method: 'POST',
        body: JSON.stringify({
          conversationId: 'default-conv-id',
          message: '   ',
        }),
      });
      expect(res.status).toBe(400);
      expect(res.body).toContain("Missing required 'message'");
    });

    it('successfully invokes agentapiExe with agentapi subcommand argv and returns JSON result', async () => {
      const mockExecFile = vi.fn((file: any, args: any, _options: any, callback: any) => {
        expect(file).toBe('/bin/fake-agentapi');
        expect(args).toEqual(['agentapi', 'send-message', 'default-conv-id', 'clicked button']);
        callback(null, JSON.stringify({status: 'sent', messageId: 'm123'}), '');
      });

      const customServer = createSidecarServer(env, {
        storeReader,
        notifier,
        staticDir,
        execFileFn: mockExecFile as any,
      });

      let customPort = 0;
      await new Promise<void>(resolve => {
        customServer.listen(0, '127.0.0.1', () => {
          customPort = (customServer.address() as any).port;
          resolve();
        });
      });

      const res = await new Promise<any>(resolve => {
        const req = http.request(
          `http://127.0.0.1:${customPort}/_sidecar/send-message?token=test-secret-token`,
          {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
          },
          r => {
            let data = '';
            r.on('data', c => (data += c));
            r.on('end', () => resolve({status: r.statusCode, body: data}));
          },
        );
        req.write(
          JSON.stringify({
            conversationId: 'default-conv-id',
            message: 'clicked button',
          }),
        );
        req.end();
      });

      expect(res.status).toBe(200);
      const parsed = JSON.parse(res.body);
      expect(parsed).toEqual({status: 'sent', messageId: 'm123'});
      expect(mockExecFile).toHaveBeenCalledTimes(1);

      await new Promise<void>(resolve => customServer.close(() => resolve()));
    });

    it('returns 500 when agentapi execution fails', async () => {
      const mockExecFile = vi.fn((_file: any, _args: any, _options: any, callback: any) => {
        callback(new Error('Agent execution failed'), '', 'Error output');
      });

      const customServer = createSidecarServer(env, {
        storeReader,
        notifier,
        staticDir,
        execFileFn: mockExecFile as any,
      });

      let customPort = 0;
      await new Promise<void>(resolve => {
        customServer.listen(0, '127.0.0.1', () => {
          customPort = (customServer.address() as any).port;
          resolve();
        });
      });

      const res = await new Promise<any>(resolve => {
        const req = http.request(
          `http://127.0.0.1:${customPort}/_sidecar/send-message?token=test-secret-token`,
          {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
          },
          r => {
            let data = '';
            r.on('data', c => (data += c));
            r.on('end', () => resolve({status: r.statusCode, body: data}));
          },
        );
        req.write(
          JSON.stringify({
            conversationId: 'default-conv-id',
            message: 'failing message',
          }),
        );
        req.end();
      });

      expect(res.status).toBe(500);
      const parsed = JSON.parse(res.body);
      expect(parsed.ok).toBe(false);
      expect(parsed.error).toContain('Agent execution failed');

      await new Promise<void>(resolve => customServer.close(() => resolve()));
    });

    it('returns 413 when payload exceeds 120KB (M1)', async () => {
      const hugeBody = JSON.stringify({
        conversationId: 'default-conv-id',
        message: 'x'.repeat(120 * 1024 + 100),
      });

      const res = await request('/_sidecar/send-message?token=test-secret-token', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: hugeBody,
      });

      expect(res.status).toBe(413);
      expect(res.body).toContain('Payload Too Large');
    });

    it('handles non-JSON plain text stdout from agentapi', async () => {
      const mockExecFile = vi.fn((_file: any, _args: any, _options: any, callback: any) => {
        callback(null, 'Plain text confirmation', '');
      });

      const customServer = createSidecarServer(env, {
        storeReader,
        notifier,
        staticDir,
        execFileFn: mockExecFile as any,
      });

      let customPort = 0;
      await new Promise<void>(resolve => {
        customServer.listen(0, '127.0.0.1', () => {
          customPort = (customServer.address() as any).port;
          resolve();
        });
      });

      const res = await new Promise<any>(resolve => {
        const req = http.request(
          `http://127.0.0.1:${customPort}/_sidecar/send-message?token=test-secret-token`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'text/plain;charset=UTF-8',
              Origin: 'null',
            },
          },
          r => {
            let data = '';
            r.on('data', c => (data += c));
            r.on('end', () => resolve({status: r.statusCode, headers: r.headers, body: data}));
          },
        );
        req.write(
          JSON.stringify({
            conversationId: 'default-conv-id',
            message: 'hello',
          }),
        );
        req.end();
      });

      expect(res.status).toBe(200);
      expect(res.headers['access-control-allow-origin']).toBe('null');
      expect(res.headers['access-control-allow-credentials']).toBe('true');
      const parsed = JSON.parse(res.body);
      expect(parsed).toEqual({ok: true, output: 'Plain text confirmation'});

      await new Promise<void>(resolve => customServer.close(() => resolve()));
    });

    it('invokes agentapi with fallback command when agentapiExe is not configured', async () => {
      const envNoExe = {
        ...env,
        agentapiExe: undefined,
        conversationId: undefined,
      };
      const mockExec = vi.fn((file, args, _opts, cb) => {
        expect(file).toBe('agentapi');
        expect(args).toEqual(['send-message', 'c_no_exe', 'msg']);
        cb(null, JSON.stringify({ok: true}), '');
      });
      const custom = createSidecarServer(envNoExe, {
        storeReader,
        notifier,
        staticDir,
        execFileFn: mockExec as any,
      });
      let p = 0;
      await new Promise<void>(resolve => {
        custom.listen(0, '127.0.0.1', () => {
          p = (custom.address() as any).port;
          resolve();
        });
      });
      const res = await new Promise<any>(resolve => {
        const req = http.request(
          `http://127.0.0.1:${p}/_sidecar/send-message?token=test-secret-token`,
          {method: 'POST', headers: {'Content-Type': 'application/json'}},
          r => {
            let d = '';
            r.on('data', c => (d += c));
            r.on('end', () => resolve({status: r.statusCode, body: d}));
          },
        );
        req.write(JSON.stringify({conversationId: 'c_no_exe', message: 'msg'}));
        req.end();
      });
      expect(res.status).toBe(200);
      expect(mockExec).toHaveBeenCalled();
      await new Promise<void>(resolve => custom.close(() => resolve()));
    });

    it('handles empty stdout from agentapi', async () => {
      const mockExec = vi.fn((_file, _args, _opts, cb) => {
        cb(null, '', '');
      });
      const custom = createSidecarServer(env, {
        storeReader,
        notifier,
        staticDir,
        execFileFn: mockExec as any,
      });
      let p = 0;
      await new Promise<void>(resolve => {
        custom.listen(0, '127.0.0.1', () => {
          p = (custom.address() as any).port;
          resolve();
        });
      });
      const res = await new Promise<any>(resolve => {
        const req = http.request(
          `http://127.0.0.1:${p}/_sidecar/send-message?token=test-secret-token`,
          {method: 'POST', headers: {'Content-Type': 'application/json'}},
          r => {
            let d = '';
            r.on('data', c => (d += c));
            r.on('end', () => resolve({status: r.statusCode, body: d}));
          },
        );
        req.write(
          JSON.stringify({
            conversationId: 'default-conv-id',
            message: 'hello',
          }),
        );
        req.end();
      });
      expect(res.status).toBe(200);
      expect(JSON.parse(res.body)).toEqual({ok: true});
      await new Promise<void>(resolve => custom.close(() => resolve()));
    });

    it('returns 400 when message is not a string or body is null', async () => {
      const res1 = await request('/_sidecar/send-message?token=test-secret-token', {
        method: 'POST',
        body: JSON.stringify({
          conversationId: 'default-conv-id',
          message: 123,
        }),
      });
      expect(res1.status).toBe(400);

      const res2 = await request('/_sidecar/send-message?token=test-secret-token', {
        method: 'POST',
        body: 'null',
      });
      expect(res2.status).toBe(400);
    });

    it('stamps submittedComponents and submittedGroups into embed_*.html on disk when embedFile is passed', async () => {
      const embedDir = path.join(tmpDir, 'embeds', 'default-conv-id');
      fs.mkdirSync(embedDir, {recursive: true});
      const embedFile = 'embed_surf1_1700000000000_abcdef0123456789.html';
      const embedPath = path.join(embedDir, embedFile);
      fs.writeFileSync(
        embedPath,
        `<!DOCTYPE html><html><body>
  <script id="a2ui-action-config" type="application/json">
{"surfaceId":"surf1","conversationId":"default-conv-id","embedFile":"${embedFile}"}
  </script>
</body></html>`,
      );

      const fakeExec = vi.fn((_f: any, _a: any, _o: any, cb: any) => {
        cb(null, '{"ok":true}', '');
      }) as any;

      const custom = createSidecarServer(env, {
        storeReader,
        notifier,
        staticDir,
        execFileFn: fakeExec,
      });

      let p = 0;
      await new Promise<void>(resolve => {
        custom.listen(0, '127.0.0.1', () => {
          p = (custom.address() as any).port;
          resolve();
        });
      });

      try {
        const resp = await new Promise<{status: number; body: string}>(resolve => {
          const req = http.request(
            `http://127.0.0.1:${p}/_sidecar/send-message?token=test-secret-token`,
            {
              method: 'POST',
              headers: {'Content-Type': 'application/json'},
            },
            r => {
              let d = '';
              r.on('data', c => (d += c));
              r.on('end', () => resolve({status: r.statusCode ?? 0, body: d}));
            },
          );
          req.write(
            JSON.stringify({
              conversationId: 'default-conv-id',
              message: '[A2UI] Triggered "Approve"',
              embedFile,
              sourceComponentId: 'confirm_btn',
              group: 'gate_decision',
            }),
          );
          req.end();
        });

        expect(resp.status).toBe(200);
        const updatedHtml = fs.readFileSync(embedPath, 'utf-8');
        expect(updatedHtml).toContain('"submittedComponents":["confirm_btn"]');
        expect(updatedHtml).toContain('"submittedGroups":["gate_decision"]');
      } finally {
        await new Promise<void>(resolve => custom.close(() => resolve()));
      }
    });

    it('stamps submittedDataModel into embed_*.html literally, keeps it when absent, and clears it on null', async () => {
      const embedDir = path.join(tmpDir, 'embeds', 'default-conv-id');
      fs.mkdirSync(embedDir, {recursive: true});
      const embedFile = 'embed_surf2_1700000000000_abcdef0123456789.html';
      const embedPath = path.join(embedDir, embedFile);
      const blockRe =
        /<script id="a2ui-action-config" type="application\/json">\r?\n([\s\S]*?)\r?\n\s*<\/script>/;
      const initialHtml = `<!DOCTYPE html><html><body>
  <script id="a2ui-action-config" type="application/json">
{"surfaceId":"surf2","conversationId":"default-conv-id","embedFile":"${embedFile}"}
  </script>
  <script>// bundle</script>
</body></html>`;
      fs.writeFileSync(embedPath, initialHtml);
      const readConfig = () => JSON.parse(fs.readFileSync(embedPath, 'utf-8').match(blockRe)![1]);

      const fakeExec = vi.fn((_f: any, _a: any, _o: any, cb: any) => {
        cb(null, '{"ok":true}', '');
      }) as any;
      const custom = createSidecarServer(env, {
        storeReader,
        notifier,
        staticDir,
        execFileFn: fakeExec,
      });
      const p = await new Promise<number>(resolve => {
        custom.listen(0, '127.0.0.1', () => resolve((custom.address() as any).port));
      });
      const post = (extra: Record<string, unknown>) =>
        fetch(`http://127.0.0.1:${p}/_sidecar/send-message?token=test-secret-token`, {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({
            conversationId: 'default-conv-id',
            message: '[A2UI] Triggered "Approve"',
            embedFile,
            sourceComponentId: 'confirm_btn',
            ...extra,
          }),
        });

      try {
        // `$&`, `$1`, `` $` `` and `$'` are String.replace patterns; `</script>` would end the block.
        const notes = "costs $1 or $& or $` or $' </script><script>alert(1)</script>";
        expect((await post({submittedDataModel: {surf2: {notes}}})).status).toBe(200);
        expect(readConfig().submittedDataModel).toEqual({surf2: {notes}});
        const stampedHtml = fs.readFileSync(embedPath, 'utf-8');
        expect(stampedHtml.match(blockRe)![1]).not.toContain('<');
        expect(stampedHtml.replace(blockRe, '')).toBe(initialHtml.replace(blockRe, ''));

        // The loopback endpoint forwards here without a snapshot; that must not erase it.
        expect((await post({})).status).toBe(200);
        expect((await post({submittedDataModel: ['surf2']})).status).toBe(200);
        expect(readConfig().submittedDataModel).toEqual({surf2: {notes}});

        expect((await post({submittedDataModel: null})).status).toBe(200);
        expect('submittedDataModel' in readConfig()).toBe(false);
        expect(readConfig().submittedComponents).toEqual(['confirm_btn']);
      } finally {
        await new Promise<void>(resolve => custom.close(() => resolve()));
      }
    });
  });

  it('exercises preload cache on repeated calls', async () => {
    const res1 = await request('/preload.js');
    const res2 = await request('/preload.js');
    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);
    expect(res1.body).toBe(res2.body);
  });

  it('serves static files and returns 404 for unhandled paths', async () => {
    const resRoot = await request('/');
    expect(resRoot.status).toBe(200);
    expect(resRoot.body).toBe('<html>Pane App</html>');

    const res404 = await request('/api/unknown-endpoint');
    expect(res404.status).toBe(404);
  });

  describe('POST /api/visibility and SSE disconnect visibility tracking', () => {
    it('validates token, payload, and invokes onVisibilityChange across POST /api/visibility and SSE close', async () => {
      const visibilityEvents: Array<{convId: string; visible: boolean}> = [];
      const custom = createSidecarServer(env, {
        storeReader,
        notifier,
        staticDir,
        onVisibilityChange: (convId, visible) => {
          visibilityEvents.push({convId, visible});
        },
      });

      let p = 0;
      await new Promise<void>(resolve => {
        custom.listen(0, '127.0.0.1', () => {
          p = (custom.address() as any).port;
          resolve();
        });
      });

      const postVis = (pathStr: string, body: string) =>
        new Promise<{status: number; body: string}>(resolve => {
          const req = http.request(
            `http://127.0.0.1:${p}${pathStr}`,
            {method: 'POST', headers: {'Content-Type': 'application/json'}},
            r => {
              let d = '';
              r.on('data', c => (d += c));
              r.on('end', () => resolve({status: r.statusCode ?? 0, body: d}));
            },
          );
          req.write(body);
          req.end();
        });

      const unauth = await postVis(
        '/api/visibility',
        JSON.stringify({conversationId: 'conv-vis', visible: true}),
      );
      expect(unauth.status).toBe(401);

      const badJson = await postVis('/api/visibility?token=test-secret-token', '{bad');
      expect(badJson.status).toBe(400);

      const badArgs = await postVis(
        '/api/visibility?token=test-secret-token',
        JSON.stringify({conversationId: '../bad', visible: 'yes'}),
      );
      expect(badArgs.status).toBe(400);

      const newPlaceholder = await postVis(
        '/api/visibility?token=test-secret-token',
        JSON.stringify({conversationId: '_new', visible: true}),
      );
      expect(newPlaceholder.status).toBe(400);

      const okTrue = await postVis(
        '/api/visibility?token=test-secret-token',
        JSON.stringify({conversationId: 'conv-vis', visible: true}),
      );
      expect(okTrue.status).toBe(200);
      expect(visibilityEvents).toContainEqual({
        convId: 'conv-vis',
        visible: true,
      });

      // Open two overlapping SSE streams for conv-vis; closing the first must not mark false, closing the second must mark false
      const openSse = () =>
        new Promise<http.ClientRequest>(resolve => {
          const req = http.get(
            `http://127.0.0.1:${p}/api/stream?conversationId=conv-vis&token=test-secret-token`,
            () => resolve(req),
          );
        });

      const sse1 = await openSse();
      const sse2 = await openSse();

      sse1.destroy();
      await new Promise(r => setTimeout(r, 30));
      expect(visibilityEvents.filter(e => !e.visible)).toHaveLength(0);

      sse2.destroy();
      await new Promise(r => setTimeout(r, 30));
      expect(visibilityEvents).toContainEqual({
        convId: 'conv-vis',
        visible: false,
      });

      await new Promise<void>(resolve => custom.close(() => resolve()));
    });
  });

  describe('GET /api/ws', () => {
    const expectUpgradeRejection = (
      targetPort: number,
      urlPath: string,
      headers?: Record<string, string>,
    ): Promise<number> =>
      new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${targetPort}${urlPath}`, {
          headers,
        });
        ws.once('open', () => {
          ws.close();
          reject(new Error(`Expected upgrade rejection for ${urlPath}, but connection opened`));
        });
        ws.once('unexpected-response', (_req, res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        });
        ws.once('error', err => {
          reject(err);
        });
      });

    const connectWs = (
      targetPort: number,
      urlPath: string,
      headers?: Record<string, string>,
    ): Promise<{ws: WebSocket; firstEvent: StreamEvent}> =>
      new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${targetPort}${urlPath}`, {
          headers,
        });
        ws.once('message', data => {
          resolve({ws, firstEvent: parseWsEvent(data.toString('utf-8'))});
        });
        ws.once('unexpected-response', (_req, res) => {
          res.resume();
          reject(new Error(`Unexpected HTTP status ${res.statusCode} for ${urlPath}`));
        });
        ws.once('error', reject);
      });

    it('rejects unknown upgrade paths with 404', async () => {
      const status = await expectUpgradeRejection(port, '/api/not-ws?token=test-secret-token');
      expect(status).toBe(404);
    });

    it('rejects missing or invalid token with 401', async () => {
      expect(await expectUpgradeRejection(port, '/api/ws')).toBe(401);
      expect(await expectUpgradeRejection(port, '/api/ws?token=wrong-token')).toBe(401);
    });

    it('rejects invalid or _new conversationId with 400', async () => {
      expect(
        await expectUpgradeRejection(
          port,
          '/api/ws?token=test-secret-token&conversationId=../bad/id',
        ),
      ).toBe(400);
      expect(
        await expectUpgradeRejection(port, '/api/ws?token=test-secret-token&conversationId=_new'),
      ).toBe(400);
    });

    it('falls back to env.conversationId when query parameter is omitted', async () => {
      new SurfaceStore(tmpDir).commit('default-conv-id', 'c1', [
        {
          version: '1.0',
          createSurface: {surfaceId: 'fallback_s1', catalogId: 'basic'},
        },
      ]);

      const {ws, firstEvent} = await connectWs(port, '/api/ws', {
        'x-sidecar-token': 'test-secret-token',
      });
      try {
        expect(firstEvent.type).toBe('snapshot');
        if (firstEvent.type === 'snapshot') {
          expect(firstEvent.lines).toHaveLength(1);
          expect((firstEvent.lines[0].message as any).createSurface.surfaceId).toBe('fallback_s1');
        }
      } finally {
        ws.close();
      }
    });

    it('streams initial snapshot and live line updates over WebSocket', async () => {
      const convId = 'conv-ws-live';
      const store = new SurfaceStore(tmpDir);
      store.commit(convId, 'c1', [
        {
          version: '1.0',
          createSurface: {surfaceId: 's1', catalogId: 'basic'},
        },
      ]);

      const {ws, firstEvent} = await connectWs(
        port,
        `/api/ws?token=test-secret-token&conversationId=${convId}`,
      );
      try {
        expect(firstEvent.type).toBe('snapshot');
        if (firstEvent.type === 'snapshot') {
          expect(firstEvent.lines).toHaveLength(1);
          expect((firstEvent.lines[0].message as any).createSurface.surfaceId).toBe('s1');
        }

        const nextEventPromise = new Promise<StreamEvent>(resolve => {
          ws.once('message', data => resolve(parseWsEvent(data.toString('utf-8'))));
        });

        store.commit(convId, 'c2', [
          {
            version: '1.0',
            createSurface: {surfaceId: 's2', catalogId: 'basic'},
          },
        ]);

        const nextEvent = await nextEventPromise;
        expect(nextEvent.type).toBe('line');
        if (nextEvent.type === 'line') {
          expect((nextEvent.line.message as any).createSurface.surfaceId).toBe('s2');
        }
      } finally {
        ws.close();
      }
    });

    it('shares activeStreams visibility tracking across SSE and WebSocket streams', async () => {
      const visibilityEvents: Array<{convId: string; visible: boolean}> = [];
      const custom = createSidecarServer(env, {
        storeReader,
        notifier,
        staticDir,
        onVisibilityChange: (convId, visible) => {
          visibilityEvents.push({convId, visible});
        },
      });

      const customPort = await new Promise<number>(resolve => {
        custom.listen(0, '127.0.0.1', () => resolve((custom.address() as any).port));
      });

      try {
        const sseReq = await new Promise<http.ClientRequest>(resolve => {
          const req = http.get(
            `http://127.0.0.1:${customPort}/api/stream?conversationId=conv-mixed&token=test-secret-token`,
            () => resolve(req),
          );
        });
        const {ws} = await connectWs(
          customPort,
          '/api/ws?conversationId=conv-mixed&token=test-secret-token',
        );

        // Closing the SSE stream while WS is still open must not emit visible: false.
        sseReq.destroy();
        await new Promise(r => setTimeout(r, 40));
        expect(visibilityEvents.filter(e => !e.visible)).toHaveLength(0);

        // Closing the final WS stream must emit visible: false exactly once.
        ws.terminate();
        await new Promise(r => setTimeout(r, 40));
        expect(visibilityEvents.filter(e => e.convId === 'conv-mixed' && !e.visible)).toHaveLength(
          1,
        );

        // Reverse order: closing WS first while SSE remains open must not emit visible: false.
        const sseReq2 = await new Promise<http.ClientRequest>(resolve => {
          const req = http.get(
            `http://127.0.0.1:${customPort}/api/stream?conversationId=conv-mixed-2&token=test-secret-token`,
            () => resolve(req),
          );
        });
        const {ws: ws2} = await connectWs(
          customPort,
          '/api/ws?conversationId=conv-mixed-2&token=test-secret-token',
        );

        ws2.terminate();
        await new Promise(r => setTimeout(r, 40));
        expect(
          visibilityEvents.filter(e => e.convId === 'conv-mixed-2' && !e.visible),
        ).toHaveLength(0);

        sseReq2.destroy();
        await new Promise(r => setTimeout(r, 40));
        expect(
          visibilityEvents.filter(e => e.convId === 'conv-mixed-2' && !e.visible),
        ).toHaveLength(1);
      } finally {
        await new Promise<void>(resolve => custom.close(() => resolve()));
      }
    });

    it('resolves server.close() promptly while a WebSocket client is connected', async () => {
      const custom = createSidecarServer(env, {
        storeReader,
        notifier,
        staticDir,
      });
      const customPort = await new Promise<number>(resolve => {
        custom.listen(0, '127.0.0.1', () => resolve((custom.address() as any).port));
      });

      const {ws} = await connectWs(
        customPort,
        '/api/ws?token=test-secret-token&conversationId=conv-close-test',
      );
      const clientClosed = new Promise<void>(resolve => {
        ws.once('close', () => resolve());
      });

      const closeResult = await Promise.race([
        new Promise<'closed'>(resolve => custom.close(() => resolve('closed'))),
        new Promise<'timeout'>(resolve => setTimeout(() => resolve('timeout'), 1000)),
      ]);

      expect(closeResult).toBe('closed');
      await clientClosed;
    });

    it('does not invoke onVisibilityChange(false) when terminating WebSocket clients during server.close()', async () => {
      const onVisibilityChange = vi.fn();
      const custom = createSidecarServer(env, {
        storeReader,
        notifier,
        staticDir,
        onVisibilityChange,
      });
      const customPort = await new Promise<number>(resolve => {
        custom.listen(0, '127.0.0.1', () => resolve((custom.address() as any).port));
      });

      const {ws} = await connectWs(
        customPort,
        '/api/ws?token=test-secret-token&conversationId=conv-shutdown-vis',
      );
      const clientClosed = new Promise<void>(resolve => {
        ws.once('close', () => resolve());
      });

      await new Promise<void>(resolve => custom.close(() => resolve()));
      await clientClosed;
      await new Promise(r => setTimeout(r, 40));

      expect(onVisibilityChange).not.toHaveBeenCalledWith('conv-shutdown-vis', false);
    });

    it('awaits async getBaseUrl in /api/config and falls back to loopback if it rejects', async () => {
      const asyncServer = createSidecarServer(env, {
        storeReader,
        notifier,
        staticDir,
        getBaseUrl: async () => {
          await new Promise(r => setTimeout(r, 10));
          return 'https://gateway.example.com/proxy?token=secret';
        },
      });
      const asyncPort = await new Promise<number>(resolve => {
        asyncServer.listen(0, '127.0.0.1', () => resolve((asyncServer.address() as any).port));
      });
      try {
        const res = await new Promise<{status?: number; body: string}>(resolve => {
          http.get(`http://127.0.0.1:${asyncPort}/api/config`, r => {
            let body = '';
            r.on('data', c => (body += c));
            r.on('end', () => resolve({status: r.statusCode, body}));
          });
        });
        expect(res.status).toBe(200);
        expect(JSON.parse(res.body).wsBaseUrl).toBe('wss://gateway.example.com/proxy/api/ws');
      } finally {
        await new Promise<void>(resolve => asyncServer.close(() => resolve()));
      }

      const failingServer = createSidecarServer(env, {
        storeReader,
        notifier,
        staticDir,
        getBaseUrl: async () => {
          throw new Error('rpc failed');
        },
      });
      const failingPort = await new Promise<number>(resolve => {
        failingServer.listen(0, '127.0.0.1', () => resolve((failingServer.address() as any).port));
      });
      try {
        const res = await new Promise<{status?: number; body: string}>(resolve => {
          http.get(`http://127.0.0.1:${failingPort}/api/config`, r => {
            let body = '';
            r.on('data', c => (body += c));
            r.on('end', () => resolve({status: r.statusCode, body}));
          });
        });
        expect(res.status).toBe(200);
        expect(JSON.parse(res.body).wsBaseUrl).toBe(`ws://127.0.0.1:${failingPort}/api/ws`);
      } finally {
        await new Promise<void>(resolve => failingServer.close(() => resolve()));
      }
    });
  });

  describe('defaultStaticDir', () => {
    it('prefers a sibling app directory, then falls back to workspace packages/app/dist', () => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sideshow-static-dir-'));
      try {
        const bundledDist = path.join(root, 'plugin', 'sidecars', 'sideshow', 'dist');
        fs.mkdirSync(bundledDist, {recursive: true});
        // No candidates exist yet -> returns sibling `app` candidate
        expect(defaultStaticDir(bundledDist)).toBe(path.join(bundledDist, 'app'));

        // Workspace layout: <root>/packages/sidecar/src -> ../../app/dist
        const sidecarSrc = path.join(root, 'packages', 'sidecar', 'src');
        const appDist = path.join(root, 'packages', 'app', 'dist');
        fs.mkdirSync(sidecarSrc, {recursive: true});
        fs.mkdirSync(appDist, {recursive: true});
        expect(defaultStaticDir(sidecarSrc)).toBe(appDist);

        // Bundled sibling `app` wins when present
        const bundledApp = path.join(bundledDist, 'app');
        fs.mkdirSync(bundledApp, {recursive: true});
        expect(defaultStaticDir(bundledDist)).toBe(bundledApp);
      } finally {
        fs.rmSync(root, {recursive: true, force: true});
      }
    });
  });
});
