#!/usr/bin/env node
/**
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

// Manual check (not used by the test suite): compiles every template under
// plugin/skills/sideshow/templates with its fixture data through the real worker.
// Requires a built dist/ and a Python interpreter with the a2ui agent SDK:
//   SIDESHOW_PYTHON=/path/to/python node packages/mcp-server/scripts/check-templates.mjs
import {readdirSync, readFileSync, existsSync} from 'node:fs';
import {resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(here, '..');
const repoRoot = resolve(pkgRoot, '..', '..');

const {ExpressWorker} = await import(resolve(pkgRoot, 'dist', 'server.mjs'));

const templatesDir = resolve(repoRoot, 'plugin', 'skills', 'sideshow', 'templates');
const fixturesDir = resolve(pkgRoot, 'tests', 'fixtures', 'templates');
const worker = new ExpressWorker({
  pythonBin: process.env.SIDESHOW_PYTHON,
  agentSdkPath: process.env.SIDESHOW_AGENT_SDK_PATH,
  workerScript: resolve(pkgRoot, 'python', 'express_worker.py'),
  catalogPaths: [
    resolve(repoRoot, 'catalogs', 'v1_0', 'basic', 'catalog.json'),
    resolve(repoRoot, 'catalogs', 'v1_0', 'charts', 'catalog.json'),
    resolve(repoRoot, 'catalogs', 'v1_0', 'sideshow', 'catalog.json'),
  ],
  log: () => {},
});

let failures = 0;
for (const name of readdirSync(templatesDir)
  .filter(n => n.endsWith('.a2ui'))
  .sort()) {
  const id = name.replace(/\.a2ui$/, '');
  const body = readFileSync(resolve(templatesDir, name), 'utf-8');
  const fixture = resolve(fixturesDir, `${id}.data.a2ui`);
  const data = existsSync(fixture) ? readFileSync(fixture, 'utf-8') : '';
  const source = `surface("${id}", sendDataModel=true)\n${body}\n${data}`;
  try {
    const messages = await worker.compile(source, id);
    console.log(`ok   ${id} (${messages.length} messages)`);
  } catch (err) {
    failures++;
    console.log(`FAIL ${id}: ${err.detail ? JSON.stringify(err.detail) : err.message}`);
  }
}
worker.dispose();
process.exit(failures ? 1 : 0);
