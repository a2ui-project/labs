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
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {cleanupOldFiles} from './cleanup.js';
import {readSidecarEnv, SidecarEnv} from './env.js';
import {createSidecarServer} from './server.js';

/**
 * Returns whether the current module is being executed directly as the Node entrypoint.
 */
export function isMainModule(): boolean {
  if (!process.argv[1]) return false;
  try {
    const scriptPath = fs.realpathSync(process.argv[1]);
    const modulePath = fs.realpathSync(fileURLToPath(import.meta.url));
    return scriptPath === modulePath;
  } catch {
    return false;
  }
}

/**
 * Writes `sidecar-endpoint.json` with mode `0600` so the MCP server can discover the running sidecar.
 */
export function writeSidecarEndpointFile(
  dataDir: string,
  port: number,
  uiToken?: string,
  baseUrl?: string,
  visibleConversations?: Record<string, boolean>,
): void {
  try {
    fs.mkdirSync(dataDir, {recursive: true, mode: 0o700});
    fs.writeFileSync(
      path.join(dataDir, 'sidecar-endpoint.json'),
      JSON.stringify({port, uiToken, baseUrl, visibleConversations}),
      {mode: 0o600},
    );
  } catch {
    // Ignore file write errors if dataDir is unavailable
  }
}

/**
 * Queries the host language server `GetSidecars` RPC for the browser-reachable base URL of this sidecar.
 */
export async function resolveSidecarBaseUrl(
  env: SidecarEnv,
  fetchFn: typeof fetch = fetch,
): Promise<string | undefined> {
  if (!env.lsAddress || !env.csrfToken) return undefined;
  try {
    const resp = await fetchFn(
      `http://${env.lsAddress}/exa.language_server_pb.LanguageServerService/GetSidecars`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-codeium-csrf-token': env.csrfToken,
        },
        body: '{}',
        signal: AbortSignal.timeout(3000),
      },
    );
    if (!resp.ok) return undefined;
    const data = (await resp.json()) as {
      sidecars?: Array<{sidecarId?: string; webPort?: number; baseUrl?: string}>;
    };
    const match = data.sidecars?.find(
      s => s.webPort === env.port || s.sidecarId === 'a2ui-pane/a2ui-pane',
    );
    return match?.baseUrl || undefined;
  } catch {
    return undefined;
  }
}

/** Default maximum time `/api/config` waits for an in-flight `GetSidecars` RPC. */
const CONFIG_BASE_URL_WAIT_MS = 1000;

/**
 * Coordinates `GetSidecars` base URL resolution across startup and `/api/config` requests.
 *
 * Shares a single in-flight RPC, caches the first resolved URL, retries lazily if an earlier
 * attempt returned `undefined`, and bounds how long `/api/config` waits so the pane never stalls.
 */
export function createBaseUrlResolver(
  env: SidecarEnv,
  fetchFn: typeof fetch = fetch,
  onResolved?: (baseUrl: string) => void,
  waitTimeoutMs: number = CONFIG_BASE_URL_WAIT_MS,
): {
  start: () => Promise<string | undefined>;
  getBaseUrl: () => string | undefined | Promise<string | undefined>;
} {
  let resolvedBaseUrl: string | undefined;
  let inFlight: Promise<string | undefined> | null = null;

  const start = (): Promise<string | undefined> => {
    if (resolvedBaseUrl) return Promise.resolve(resolvedBaseUrl);
    if (!env.lsAddress || !env.csrfToken) return Promise.resolve(undefined);
    if (!inFlight) {
      inFlight = resolveSidecarBaseUrl(env, fetchFn)
        .then(baseUrl => {
          if (baseUrl) {
            resolvedBaseUrl = baseUrl;
            onResolved?.(baseUrl);
          }
          return resolvedBaseUrl;
        })
        .catch(() => resolvedBaseUrl)
        .finally(() => {
          inFlight = null;
        });
    }
    return inFlight;
  };

  const getBaseUrl = (): string | undefined | Promise<string | undefined> => {
    if (resolvedBaseUrl) return resolvedBaseUrl;
    if (!env.lsAddress || !env.csrfToken) return undefined;
    const pending = start();
    if (!Number.isFinite(waitTimeoutMs) || waitTimeoutMs <= 0) return pending;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<undefined>(resolve => {
      timer = setTimeout(() => resolve(undefined), waitTimeoutMs);
      timer.unref?.();
    });
    return Promise.race([pending, timeout]).finally(() => {
      if (timer !== undefined) clearTimeout(timer);
    });
  };

  return {start, getBaseUrl};
}

function removeSidecarEndpointFile(dataDir: string): void {
  const endpointFile = path.join(dataDir, 'sidecar-endpoint.json');
  try {
    if (fs.existsSync(endpointFile)) {
      fs.unlinkSync(endpointFile);
    }
  } catch {
    // Ignore cleanup errors
  }
}

/**
 * Starts the sidecar HTTP server, runs initial file cleanup, and registers shutdown signal handlers.
 */
export function run(): void {
  try {
    const env = readSidecarEnv();

    // Run housekeeping cleanup on startup
    const cleanup = cleanupOldFiles(env.dataDir);
    if (cleanup.deleted > 0) {
      console.log(`[a2ui-pane-sidecar] Cleaned up ${cleanup.deleted} stale files.`);
    }

    const visibleConversations: Record<string, boolean> = {};
    let resolvedBaseUrl: string | undefined;

    const persistEndpoint = () => {
      writeSidecarEndpointFile(
        env.dataDir,
        env.port,
        env.uiToken,
        resolvedBaseUrl,
        visibleConversations,
      );
    };

    const baseUrlResolver = createBaseUrlResolver(env, fetch, baseUrl => {
      resolvedBaseUrl = baseUrl;
      persistEndpoint();
    });

    const server = createSidecarServer(env, {
      onVisibilityChange: (convId, visible) => {
        visibleConversations[convId] = visible;
        persistEndpoint();
      },
      getBaseUrl: () => baseUrlResolver.getBaseUrl(),
    });

    server.listen(env.port, '127.0.0.1', () => {
      persistEndpoint();
      void baseUrlResolver.start();
      console.log(
        `[a2ui-pane-sidecar] Listening on http://127.0.0.1:${env.port} (data: ${env.dataDir})`,
      );
    });

    const shutdown = (signal: string) => {
      console.log(`[a2ui-pane-sidecar] Received ${signal}, closing server...`);
      removeSidecarEndpointFile(env.dataDir);
      server.close(() => {
        console.log('[a2ui-pane-sidecar] Server closed.');
        process.exit(0);
      });
      setTimeout(() => {
        process.exit(0);
      }, 3000).unref();
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
  } catch (err: any) {
    console.error('[a2ui-pane-sidecar] Fatal startup error:', err?.message || err);
    process.exit(1);
  }
}

// Auto-run when executed directly
if (isMainModule()) {
  run();
}
