/**
 * @vitest-environment node
 */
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

import {mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {createServer, type IncomingMessage, type Server, type ServerResponse} from 'node:http';
import type {AddressInfo} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

import {afterAll, beforeAll, describe, expect, it, vi} from 'vitest';

import {
  createReactAppRuntimeHandler,
  isHashedFileName,
  readRuntimeManifest,
  runtimeHeaders,
} from './index.js';

describe('runtime headers', () => {
  it('marks uppercase hashed files immutable and leaves lowercase hyphenated names revalidated', () => {
    expect(isHashedFileName('react-ABCD1234.js')).toBe(true);
    expect(isHashedFileName('a2ui-lite-0F3A9C21.css')).toBe(true);
    expect(isHashedFileName('manifest.json')).toBe(false);
    expect(isHashedFileName('app-bootstrap.js')).toBe(false);
    expect(isHashedFileName('a2ui-components.css')).toBe(false);

    expect(runtimeHeaders('chunks/chunk-ABCD1234.js')).toMatchObject({
      'Content-Type': 'text/javascript; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    });
    expect(runtimeHeaders('a2ui-lite-0F3A9C21.css')['Content-Type']).toBe(
      'text/css; charset=utf-8',
    );
    expect(runtimeHeaders('manifest.json')).toMatchObject({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-cache',
    });
    expect(runtimeHeaders('data.bin')['Content-Type']).toBe('application/octet-stream');
  });
});

describe('createReactAppRuntimeHandler', () => {
  let dir: string;
  let outsideDir: string;
  let server: Server;
  let origin: string;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'react-app-runtime-'));
    outsideDir = mkdtempSync(join(tmpdir(), 'react-app-outside-'));
    mkdirSync(join(dir, 'chunks'));
    writeFileSync(join(dir, 'a2ui-ABCD1234.js'), 'export const x = 1;');
    writeFileSync(join(dir, 'chunks', 'chunk-DEADBEEF.js'), 'export const y = 2;');
    writeFileSync(join(dir, 'a2ui-lite-0F3A9C21.css'), 'body { margin: 0; }');
    writeFileSync(
      join(dir, 'manifest.json'),
      JSON.stringify({
        version: '0.1.0',
        protocolVersion: '1',
        importMap: {imports: {a2ui: './a2ui-ABCD1234.js'}},
        entry: 'a2ui-runtime',
        stylesheet: './a2ui-lite-0F3A9C21.css',
        preload: ['./a2ui-ABCD1234.js'],
      }),
    );
    writeFileSync(join(outsideDir, 'secret.txt'), 'top-secret');
    symlinkSync(join(outsideDir, 'secret.txt'), join(dir, 'escape-link.js'));

    // Passing `basePath` without leading or trailing slash tests normalization.
    const handler = createReactAppRuntimeHandler({dir, basePath: 'rt'});
    server = createServer((req, res) => handler(req, res));
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    rmSync(dir, {recursive: true, force: true});
    rmSync(outsideDir, {recursive: true, force: true});
  });

  it('reads a runtime manifest from a directory', () => {
    const manifest = readRuntimeManifest(dir);

    expect(manifest.protocolVersion).toBe('1');
    expect(manifest.entry).toBe('a2ui-runtime');
    expect(manifest.importMap.imports['a2ui']).toBe('./a2ui-ABCD1234.js');
  });

  it('serves files and nested chunks under the base path with CORS', async () => {
    const response = await fetch(`${origin}/rt/a2ui-ABCD1234.js`, {headers: {Origin: 'null'}});
    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    expect(response.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(await response.text()).toBe('export const x = 1;');

    const chunk = await fetch(`${origin}/rt/chunks/chunk-DEADBEEF.js`);
    expect(chunk.status).toBe(200);
    expect(await chunk.text()).toBe('export const y = 2;');

    const css = await fetch(`${origin}/rt/a2ui-lite-0F3A9C21.css`);
    expect(css.status).toBe(200);
    expect(css.headers.get('content-type')).toBe('text/css; charset=utf-8');
  });

  it('supports HEAD and OPTIONS and rejects unsupported HTTP methods', async () => {
    const head = await fetch(`${origin}/rt/a2ui-ABCD1234.js`, {method: 'HEAD'});
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');

    const options = await fetch(`${origin}/rt/a2ui-ABCD1234.js`, {method: 'OPTIONS'});
    expect(options.status).toBe(204);
    expect(options.headers.get('access-control-allow-origin')).toBe('*');

    const post = await fetch(`${origin}/rt/a2ui-ABCD1234.js`, {method: 'POST'});
    expect(post.status).toBe(405);
  });

  it('answers 404 outside the base path, for missing files, directories, traversal, and symlink escapes', async () => {
    expect((await fetch(`${origin}/other/manifest.json`)).status).toBe(404);
    expect((await fetch(`${origin}/rt-other/manifest.json`)).status).toBe(404);
    expect((await fetch(`${origin}/rt/missing.js`)).status).toBe(404);
    expect((await fetch(`${origin}/rt/chunks`)).status).toBe(404);
    expect((await fetch(`${origin}/rt/..%2F..%2Fetc%2Fpasswd`)).status).toBe(404);
    expect((await fetch(`${origin}/rt/escape-link.js`)).status).toBe(404);
  });

  it('answers 400 for invalid percent encoding under basePath, and delegates unrelated routes to next()', async () => {
    expect((await fetch(`${origin}/rt/%E0`)).status).toBe(400);
    expect((await fetch(`${origin}/rt/a2ui-ABCD1234.js`)).status).toBe(200);

    const handler = createReactAppRuntimeHandler({dir, basePath: '/rt/'});
    const callNext = (url: string) => {
      const next = vi.fn();
      const res = {statusCode: 200, end: vi.fn()} as unknown as ServerResponse;
      handler({url, method: 'GET'} as IncomingMessage, res, next);
      return {next, res};
    };

    expect(callNext('/other/%E0').next).toHaveBeenCalledOnce();
    expect(callNext('//[invalid').next).toHaveBeenCalledOnce();
    expect(callNext('//evil.com/rt/a2ui-ABCD1234.js').next).toHaveBeenCalledOnce();
    expect(callNext('/other/file.js').next).toHaveBeenCalledOnce();
    expect(callNext('/rt/missing.js').next).toHaveBeenCalledOnce();
    expect(callNext('/rt/chunks').next).toHaveBeenCalledOnce();
    expect(callNext('/rt/escape-link.js').next).toHaveBeenCalledOnce();
  });

  it('serves from root when basePath is omitted', async () => {
    const rootHandler = createReactAppRuntimeHandler({dir});
    const rootServer = createServer((req, res) => rootHandler(req, res));
    await new Promise<void>(resolve => rootServer.listen(0, '127.0.0.1', resolve));
    const rootOrigin = `http://127.0.0.1:${(rootServer.address() as AddressInfo).port}`;
    try {
      const response = await fetch(`${rootOrigin}/manifest.json`);
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-cache');
    } finally {
      await new Promise<void>(resolve => rootServer.close(() => resolve()));
    }
  });
});
