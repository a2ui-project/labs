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

import type {LoadedRuntime} from './runtime_config.js';

/** Id of the JSON script element the runtime reads the app payload from. */
export const APP_CONFIG_ELEMENT_ID = 'a2ui-embedded-app-config';

/** The app payload serialized into the app document. */
export interface AppDocumentContent {
  readonly source: string;
  readonly compiled?: string;
  readonly title?: string;
}

/**
 * Serializes a value for an inline `<script>` element: `<` is escaped so the content can never
 * close the tag, and U+2028 / U+2029 (allowed in JSON but line terminators in older JS parsers)
 * are escaped too.
 */
export function jsonForScript(value: unknown): string {
  const serialized = JSON.stringify(value);
  if (serialized === undefined) {
    throw new TypeError('Value is not JSON-serializable.');
  }
  return serialized
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Builds the app document of bridge protocol section 2: the import map with resolved URLs of the
 * runtime files, module preloads, the stylesheet, the JSON app config, and the bootstrap script.
 * The sandbox proxy injects the CSP meta tag when it loads the document.
 */
export function buildAppDocument(runtime: LoadedRuntime, content: AppDocumentContent): string {
  const {manifest, baseUrl} = runtime;
  const resolve = (path: string) => new URL(path, baseUrl).href;
  const imports: Record<string, string> = {};
  for (const [name, path] of Object.entries(manifest.importMap.imports)) {
    imports[name] = resolve(path);
  }
  // Quoted keys preserve wire-format JSON names under advanced minification.
  const config: Record<string, string> = {'source': content.source};
  if (content.compiled !== undefined) {
    config['compiled'] = content.compiled;
  }
  if (content.title !== undefined) {
    config['title'] = content.title;
  }
  const preloads = manifest.preload.map(
    path => `<link rel="modulepreload" href="${escapeAttribute(resolve(path))}" crossorigin>`,
  );
  const stylesheetLink = manifest.stylesheet
    ? [
        `<link rel="stylesheet" href="${escapeAttribute(resolve(manifest.stylesheet))}" crossorigin>`,
      ]
    : [];
  return [
    '<!doctype html>',
    '<html>',
    '<head>',
    '<meta charset="utf-8">',
    // Quoted key preserves the standard importmap schema under advanced minification.
    `<script type="importmap">${jsonForScript({'imports': imports})}</script>`,
    ...preloads,
    ...stylesheetLink,
    `<script type="application/json" id="${APP_CONFIG_ELEMENT_ID}">${jsonForScript(config)}</script>`,
    `<script type="module">import {start} from ${jsonForScript(manifest.entry)}; start();</script>`,
    '</head>',
    '<body><div id="root"></div></body>',
    '</html>',
  ].join('\n');
}
