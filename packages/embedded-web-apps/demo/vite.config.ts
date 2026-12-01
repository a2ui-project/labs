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

/**
 * Vite configuration for the pure-browser Margin demo.
 *
 * Serves `@a2ui/sandbox` proxy pages at `/a2ui-sandbox/` and
 * `@a2ui-labs/react-app-runtime` at `/a2ui-sandbox/embedded-web-app/v1/` during dev
 * and preview, copies both directories into `dist/a2ui-sandbox/` on `vite build`,
 * and aliases Node's `fs`/`path` imports from `@a2ui/agent` to an empty
 * browser stub.
 */

import {cpSync, createReadStream, mkdirSync, statSync} from 'node:fs';
import {createRequire} from 'node:module';
import {dirname, extname, join, normalize, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';

import {REACT_APP_RUNTIME_DIR, createReactAppRuntimeHandler} from '@a2ui-labs/react-app-runtime';
import react from '@vitejs/plugin-react';
import {defineConfig, type Connect, type Plugin, type ResolvedConfig} from 'vite';

const require = createRequire(import.meta.url);
const demoDir = dirname(fileURLToPath(import.meta.url));
const sandboxDir = dirname(require.resolve('@a2ui/sandbox/sandbox/sandbox.html'));
const emptyStub = resolve(demoDir, 'src/stubs/empty.ts');

const host = process.env['DEMO_CLIENT_HOST'] ?? '127.0.0.1';
const port = Number(process.env['DEMO_CLIENT_PORT'] ?? 5317);

const SANDBOX_BASE = '/a2ui-sandbox/';
const RUNTIME_BASE = '/a2ui-sandbox/embedded-web-app/v1/';
const SANDBOX_CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
};

function sandboxAndRuntimeAssets(): Plugin {
  const runtimeHandler = createReactAppRuntimeHandler({basePath: RUNTIME_BASE});
  let resolvedConfig: ResolvedConfig | null = null;

  const middleware: Connect.NextHandleFunction = (req, res, next) => {
    let pathname: string;
    try {
      pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
    } catch {
      res.statusCode = 400;
      res.end('Bad request');
      return;
    }
    if (pathname.startsWith(RUNTIME_BASE)) {
      runtimeHandler(req, res, next);
      return;
    }
    if (!pathname.startsWith(SANDBOX_BASE)) {
      next();
      return;
    }
    const candidate = resolve(sandboxDir, normalize(pathname.slice(SANDBOX_BASE.length)));
    try {
      if (!candidate.startsWith(sandboxDir + sep) || !statSync(candidate).isFile()) {
        next();
        return;
      }
    } catch {
      next();
      return;
    }
    const method = req.method ?? 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, {Allow: 'GET, HEAD'});
      res.end('Method not allowed');
      return;
    }
    res.setHeader(
      'Content-Type',
      SANDBOX_CONTENT_TYPES[extname(candidate)] ?? 'application/octet-stream',
    );
    if (method === 'HEAD') {
      res.statusCode = 200;
      res.end();
      return;
    }
    const stream = createReadStream(candidate);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.statusCode = 500;
        res.end('Internal server error');
      } else {
        res.destroy();
      }
    });
    res.on('close', () => {
      if (!res.writableEnded) {
        stream.destroy();
      }
    });
    stream.pipe(res);
  };

  return {
    name: 'a2ui-margin-sandbox-assets',
    configResolved(config) {
      resolvedConfig = config;
    },
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
    writeBundle() {
      if (!resolvedConfig) {
        return;
      }
      const outDir = resolve(demoDir, resolvedConfig.build.outDir);
      const sandboxDest = join(outDir, 'a2ui-sandbox');
      const runtimeDest = join(sandboxDest, 'embedded-web-app', 'v1');
      mkdirSync(runtimeDest, {recursive: true});
      cpSync(sandboxDir, sandboxDest, {recursive: true});
      cpSync(REACT_APP_RUNTIME_DIR, runtimeDest, {recursive: true});
    },
  };
}

const serverOptions = {
  host,
  port,
  strictPort: true,
};

export default defineConfig({
  root: demoDir,
  plugins: [react(), sandboxAndRuntimeAssets()],
  resolve: {
    alias: {
      'fs': emptyStub,
      'node:fs': emptyStub,
      'path': emptyStub,
      'node:path': emptyStub,
    },
    dedupe: ['react', 'react-dom', 'lit', '@a2ui/web_core'],
  },
  server: serverOptions,
  preview: serverOptions,
});
