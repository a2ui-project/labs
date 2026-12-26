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

// `vitest/config` re-exports Vite's `defineConfig` widened with the `test` block.
import {defineConfig} from 'vitest/config';

/**
 * Target URL for the local MCP proxy server started by `yarn dev`.
 */
const MCP_PROXY_URL = process.env['A2UI_MCP_URL'] ?? 'http://127.0.0.1:8787';

/**
 * The key `yarn dev` makes up for each run and gives the proxy. Only this
 * server sends it, so pages from other origins can't call the proxy directly.
 */
const MCP_PROXY_API_KEY = process.env['MCP_PROXY_API_KEY'];

export default defineConfig({
  resolve: {
    dedupe: ['lit', '@lit/context'],
  },
  build: {
    target: 'esnext',
  },
  server: {
    port: 5174,
    strictPort: true,
    proxy: {
      '/mcp': {
        target: MCP_PROXY_URL,
        changeOrigin: false,
        headers: MCP_PROXY_API_KEY ? {'X-API-Key': MCP_PROXY_API_KEY} : undefined,
      },
    },
  },
  test: {
    environment: 'jsdom',
  },
});
