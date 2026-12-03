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
 * Stdio JSON-line bridge to `@a2ui-labs/react-app-compiler`.
 *
 * Protocol (one JSON object per line on stdin and stdout):
 *   Startup:  stdout <- {"id": 0, "ready": true, "warmupMs": <ms>}
 *   Compile:  stdin  -> {"id": 1, "op": "compile", "source": "...", "bindings"?: "...", "skipTypeCheck"?: false}
 *             stdout <- {"id": 1, "ok": ..., "compiled": ..., "diagnostics": [...], "timings": {...}}
 *   Ping:     stdin  -> {"id": 2, "op": "ping"}
 *             stdout <- {"id": 2, "ok": true}
 *   Error:    stdout <- {"id": <id | null>, "error": "..."}
 */

import {createInterface} from 'node:readline';
import {pathToFileURL} from 'node:url';

const compilerUrl = process.env.A2UI_REACT_APP_COMPILER_MODULE
  ? pathToFileURL(process.env.A2UI_REACT_APP_COMPILER_MODULE).href
  : new URL('../../../react-app-compiler/dist/index.js', import.meta.url).href;

const {createReactAppCompiler} = await import(compilerUrl);

const compiler = createReactAppCompiler();
const warmStarted = performance.now();
compiler.compile('export default function App() { return null; }\n');
const warmupMs = Math.round(performance.now() - warmStarted);

function respond(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

let closed = false;
const rl = createInterface({input: process.stdin, crlfDelay: Infinity});

function shutdown(exitCode) {
  if (!closed) {
    closed = true;
    rl.close();
    compiler.dispose();
  }
  if (exitCode !== undefined) {
    process.exit(exitCode);
  }
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
rl.on('close', () => shutdown());

respond({id: 0, ready: true, warmupMs});

rl.on('line', line => {
  if (!line.trim()) {
    return;
  }
  let request;
  try {
    request = JSON.parse(line);
  } catch {
    respond({id: null, error: 'Invalid JSON request.'});
    return;
  }
  if (request === null || typeof request !== 'object' || Array.isArray(request)) {
    respond({id: null, error: 'Invalid JSON request.'});
    return;
  }
  const id = request.id ?? null;
  try {
    if (request.op === 'ping') {
      respond({id, ok: true});
      return;
    }
    if (request.op !== 'compile' || typeof request.source !== 'string') {
      respond({id, error: 'Expected {"op": "compile", "source": string}.'});
      return;
    }
    const result = compiler.compile(request.source, {
      bindings: typeof request.bindings === 'string' ? request.bindings : undefined,
      skipTypeCheck: request.skipTypeCheck === true,
    });
    respond({id, ...result});
  } catch (error) {
    respond({id, error: error instanceof Error ? error.message : String(error)});
  }
});
