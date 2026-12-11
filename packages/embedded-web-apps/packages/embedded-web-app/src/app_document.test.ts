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

import {describe, expect, it} from 'vitest';

import {APP_CONFIG_ELEMENT_ID, buildAppDocument, jsonForScript} from './app_document.js';
import type {EmbeddedWebAppRuntimeManifest, LoadedRuntime} from './runtime_config.js';

const MANIFEST: EmbeddedWebAppRuntimeManifest = {
  version: '0.1.0',
  protocolVersion: '1',
  importMap: {
    imports: {
      'a2ui': './a2ui-AAAA1111.js',
      'a2ui-runtime': './a2ui-runtime-BBBB2222.js',
    },
  },
  entry: 'a2ui-runtime',
  stylesheet: './a2ui-lite-CCCC3333.css',
  preload: ['./a2ui-AAAA1111.js'],
};

describe('jsonForScript', () => {
  it('escapes <, U+2028, and U+2029 while preserving valid JSON round-trips', () => {
    const raw = '</script><script>\u2028line\u2029end';
    const serialized = jsonForScript(raw);

    expect(serialized).toBe('"\\u003c/script>\\u003cscript>\\u2028line\\u2029end"');
    expect(serialized).not.toContain('<');
    expect(serialized).not.toContain('\u2028');
    expect(serialized).not.toContain('\u2029');
    expect(JSON.parse(serialized)).toBe(raw);
  });

  it('throws TypeError for non-JSON-serializable values', () => {
    expect(() => jsonForScript(undefined)).toThrow(TypeError);
  });
});

describe('buildAppDocument', () => {
  const runtime: LoadedRuntime = {
    manifest: MANIFEST,
    baseUrl: new URL('https://runtime.example/rt/v1/'),
  };

  it('maps runtime modules to absolute URLs and boots the entry module', () => {
    const html = buildAppDocument(runtime, {
      source: 'export default function App() {}',
      compiled: 'export default function App() { return null; }',
      title: 'Budget Explorer',
    });
    const doc = new DOMParser().parseFromString(html, 'text/html');

    expect(APP_CONFIG_ELEMENT_ID).toBe('a2ui-embedded-app-config');
    expect(doc.querySelectorAll('script').length).toBe(3);

    const importMap = JSON.parse(doc.querySelector('script[type="importmap"]')!.textContent!);
    expect(importMap).toEqual({
      imports: {
        'a2ui': 'https://runtime.example/rt/v1/a2ui-AAAA1111.js',
        'a2ui-runtime': 'https://runtime.example/rt/v1/a2ui-runtime-BBBB2222.js',
      },
    });

    const preload = doc.querySelector('link[rel="modulepreload"]');
    expect(preload?.getAttribute('href')).toBe('https://runtime.example/rt/v1/a2ui-AAAA1111.js');
    expect(preload?.hasAttribute('crossorigin')).toBe(true);

    const stylesheet = doc.querySelector('link[rel="stylesheet"]');
    expect(stylesheet?.getAttribute('href')).toBe(
      'https://runtime.example/rt/v1/a2ui-lite-CCCC3333.css',
    );
    expect(stylesheet?.hasAttribute('crossorigin')).toBe(true);

    const configEl = doc.getElementById(APP_CONFIG_ELEMENT_ID);
    expect(configEl?.getAttribute('type')).toBe('application/json');
    expect(JSON.parse(configEl!.textContent!)).toEqual({
      source: 'export default function App() {}',
      compiled: 'export default function App() { return null; }',
      title: 'Budget Explorer',
    });

    expect(doc.querySelector('script[type="module"]')?.textContent).toBe(
      'import {start} from "a2ui-runtime"; start();',
    );
    expect(doc.getElementById('root')?.tagName).toBe('DIV');
  });

  it('omits optional config fields and stylesheet link when absent', () => {
    const html = buildAppDocument(
      {
        manifest: {...MANIFEST, stylesheet: '', preload: []},
        baseUrl: runtime.baseUrl,
      },
      {source: 'export default () => null;'},
    );
    const doc = new DOMParser().parseFromString(html, 'text/html');

    expect(doc.querySelector('link[rel="stylesheet"]')).toBeNull();
    expect(doc.querySelectorAll('link[rel="modulepreload"]').length).toBe(0);
    expect(JSON.parse(doc.getElementById(APP_CONFIG_ELEMENT_ID)!.textContent!)).toEqual({
      source: 'export default () => null;',
    });
  });

  it('preserves data: URLs in importMap and stylesheet without altering them', () => {
    const jsDataUrl =
      'data:text/javascript;charset=utf-8;base64,ZXhwb3J0IGZ1bmN0aW9uIHN0YXJ0KCkge30=';
    const cssDataUrl = 'data:text/css;charset=utf-8;base64,Ym9keSB7fQ==';
    const html = buildAppDocument(
      {
        manifest: {
          ...MANIFEST,
          importMap: {imports: {'a2ui-runtime': jsDataUrl}},
          stylesheet: cssDataUrl,
          preload: [],
        },
        baseUrl: runtime.baseUrl,
        inlineDataUrls: true,
      },
      {source: 'export default () => null;'},
    );
    const doc = new DOMParser().parseFromString(html, 'text/html');

    const importMap = JSON.parse(doc.querySelector('script[type="importmap"]')!.textContent!);
    expect(importMap).toEqual({imports: {'a2ui-runtime': jsDataUrl}});
    expect(doc.querySelector('link[rel="stylesheet"]')?.getAttribute('href')).toBe(cssDataUrl);
  });

  it('prevents script-tag breakout in source, title, compiled, and manifest entry', () => {
    const source =
      'const s = "</script><script>alert(1)</script>";\u2028export default () => "\u2029";';
    const html = buildAppDocument(
      {
        manifest: {...MANIFEST, entry: 'rt"</script><script>evil()'},
        baseUrl: runtime.baseUrl,
      },
      {
        source,
        compiled: '/* </script> */',
        title: '</script><img src=x>',
      },
    );
    const doc = new DOMParser().parseFromString(html, 'text/html');

    expect(doc.querySelectorAll('script').length).toBe(3);
    expect(doc.querySelector('img')).toBeNull();
    const config = JSON.parse(doc.getElementById(APP_CONFIG_ELEMENT_ID)!.textContent!);
    expect(config).toEqual({
      source,
      compiled: '/* </script> */',
      title: '</script><img src=x>',
    });
    expect(doc.querySelector('script[type="module"]')?.textContent).toBe(
      'import {start} from "rt\\"\\u003c/script>\\u003cscript>evil()"; start();',
    );
  });

  it('escapes &, ", <, and > in link href attributes', () => {
    // Non-base64 data: URLs preserve raw ", <, >, and & in URL.href, exercising every branch of
    // attribute escaping.
    const rawDataCss = 'data:text/css,body{content:"<a&b>"}';
    const html = buildAppDocument(
      {
        manifest: {
          ...MANIFEST,
          stylesheet: rawDataCss,
          preload: ['./mod.js?a=1&b=2'],
        },
        baseUrl: runtime.baseUrl,
      },
      {source: 'export default () => null;'},
    );

    expect(html).toContain('href="data:text/css,body{content:&quot;&lt;a&amp;b&gt;&quot;}"');
    expect(html).toContain('href="https://runtime.example/rt/v1/mod.js?a=1&amp;b=2"');

    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.querySelector('link[rel="stylesheet"]')?.getAttribute('href')).toBe(rawDataCss);
  });
});
