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

import {DEFAULT_SANDBOX_BASE_URL, getSandboxConfig} from '@a2ui/sandbox';
import {afterEach, describe, expect, it, vi} from 'vitest';

import {
  DEFAULT_RUNTIME_BASE_URL,
  configureEmbeddedWebApp,
  getEmbeddedWebAppConfig,
  inlineRuntimeAsDataUrls,
  loadRuntime,
  resetEmbeddedWebAppConfig,
  resolveRuntimeBaseUrl,
  type EmbeddedWebAppRuntimeManifest,
} from './runtime_config.js';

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

function decodeDataUrl(dataUrl: string): string {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

describe('runtime configuration', () => {
  afterEach(() => {
    resetEmbeddedWebAppConfig();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('resolves the default runtime base URL and appends trailing slashes', () => {
    expect(DEFAULT_RUNTIME_BASE_URL).toBe('/a2ui-sandbox/embedded-web-app/v1/');
    expect(resolveRuntimeBaseUrl().href).toBe('http://localhost/a2ui-sandbox/embedded-web-app/v1/');

    expect(
      resolveRuntimeBaseUrl({
        defaultBaseUrl: '/custom-rt/v1',
        documentBase: 'https://host.example/app/page',
      }).href,
    ).toBe('https://host.example/custom-rt/v1/');

    configureEmbeddedWebApp({runtimeBaseUrl: 'https://cdn.example/rt/v2'});
    expect(resolveRuntimeBaseUrl({defaultBaseUrl: '/custom-rt/v1'}).href).toBe(
      'https://cdn.example/rt/v2/',
    );
  });

  it('merges partial configuration updates and forwards sandbox settings', () => {
    const fontFaces = [{family: 'Sans', src: 'data:font/woff2;base64,AAAA', weight: '400'}];
    configureEmbeddedWebApp({
      themeVariables: ['--brand-ink'],
      sandbox: {baseUrl: 'https://sandbox.example/proxy/'},
    });
    configureEmbeddedWebApp({fontFaces});

    expect(getEmbeddedWebAppConfig()).toEqual({
      themeVariables: ['--brand-ink'],
      fontFaces,
    });
    // @ts-expect-error -- sandbox is forwarded to @a2ui/sandbox and omitted from getEmbeddedWebAppConfig().
    expect(getEmbeddedWebAppConfig().sandbox).toBeUndefined();
    expect(getSandboxConfig().baseUrl).toBe('https://sandbox.example/proxy/');

    resetEmbeddedWebAppConfig();
    expect(getEmbeddedWebAppConfig()).toEqual({});
    expect(getSandboxConfig().baseUrl).toBe(DEFAULT_SANDBOX_BASE_URL);
  });

  it('uses a configured manifest without fetching and sets inlineDataUrls to false', async () => {
    configureEmbeddedWebApp({
      runtimeBaseUrl: 'https://cdn.example/embedded-app/v1',
      manifest: MANIFEST,
    });
    const fetchMock = vi.fn<typeof fetch>(() => Promise.reject(new Error('no fetch expected')));

    const runtime = await loadRuntime({fetch: fetchMock});

    expect(runtime.baseUrl.href).toBe('https://cdn.example/embedded-app/v1/');
    expect(runtime.manifest).toBe(MANIFEST);
    expect(runtime.inlineDataUrls).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('inlines assets when inlineDataUrls is explicitly true with a pre-supplied manifest', async () => {
    configureEmbeddedWebApp({
      runtimeBaseUrl: 'https://cdn.example/rt/v1/',
      manifest: MANIFEST,
      inlineDataUrls: true,
    });
    const fetchImpl = vi.fn<typeof fetch>(async input => {
      const url = String(input);
      if (url.endsWith('.css')) {
        return new Response('body { color: black; }');
      }
      return new Response('export function start() {}');
    });

    const runtime = await loadRuntime({fetch: fetchImpl});

    expect(runtime.inlineDataUrls).toBe(true);
    expect(runtime.manifest.stylesheet).toMatch(/^data:text\/css;charset=utf-8;base64,/);
    expect(runtime.manifest.importMap.imports['a2ui-runtime']).toMatch(
      /^data:text\/javascript;charset=utf-8;base64,/,
    );
  });

  it('fetches manifest.json once per base URL, caches distinct runtimes, and invalidates on reconfigure', async () => {
    configureEmbeddedWebApp({inlineDataUrls: false});
    const fetchedUrls: string[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async input => {
      const url = String(input);
      fetchedUrls.push(url);
      return new Response(JSON.stringify(MANIFEST));
    });

    const [first, second, other] = await Promise.all([
      loadRuntime({fetch: fetchImpl}),
      loadRuntime({fetch: fetchImpl}),
      loadRuntime({defaultBaseUrl: '/a2ui-sandbox/other/v1/', fetch: fetchImpl}),
    ]);

    expect(first.manifest).toEqual(MANIFEST);
    expect(first.inlineDataUrls).toBe(false);
    expect(second).toBe(first);
    expect(other.baseUrl.href).toBe('http://localhost/a2ui-sandbox/other/v1/');
    expect(fetchedUrls).toEqual([
      'http://localhost/a2ui-sandbox/embedded-web-app/v1/manifest.json',
      'http://localhost/a2ui-sandbox/other/v1/manifest.json',
    ]);

    // Calling configureEmbeddedWebApp invalidates the cache so the next call refetches.
    configureEmbeddedWebApp({themeVariables: ['--brand']});
    const reloaded = await loadRuntime({fetch: fetchImpl});
    expect(reloaded).not.toBe(first);
    expect(fetchedUrls.length).toBe(3);
  });

  it('defaults inlineDataUrls to false for absolute and protocol-relative runtimeBaseUrl', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(JSON.stringify(MANIFEST)));

    configureEmbeddedWebApp({runtimeBaseUrl: 'https://cdn.example/rt/v1/'});
    const absoluteRuntime = await loadRuntime({fetch: fetchImpl});
    expect(absoluteRuntime.inlineDataUrls).toBe(false);
    expect(fetchImpl).toHaveBeenCalledWith('https://cdn.example/rt/v1/manifest.json');

    configureEmbeddedWebApp({runtimeBaseUrl: '//cdn.example/rt/v2/'});
    const protocolRelativeRuntime = await loadRuntime({fetch: fetchImpl});
    expect(protocolRelativeRuntime.inlineDataUrls).toBe(false);
    expect(fetchImpl).toHaveBeenCalledWith('http://cdn.example/rt/v2/manifest.json');
  });

  it('returns a rejected promise rather than throwing synchronously when fetch or URL resolution throws', async () => {
    configureEmbeddedWebApp({inlineDataUrls: false});
    const throwingFetch = vi.fn<typeof fetch>(() => {
      throw new Error('sync fetch failure');
    });

    const promise = loadRuntime({fetch: throwingFetch});
    await expect(promise).rejects.toThrow('sync fetch failure');

    const badBasePromise = loadRuntime({
      defaultBaseUrl: 'http://[invalid',
      documentBase: 'http://localhost/',
    });
    await expect(badBasePromise).rejects.toThrow();
  });

  it('evicts failed loads from the cache so subsequent calls retry', async () => {
    configureEmbeddedWebApp({inlineDataUrls: false});
    let attempt = 0;
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      attempt++;
      if (attempt === 1) {
        return new Response('missing', {status: 404});
      }
      return new Response(JSON.stringify(MANIFEST));
    });

    await expect(loadRuntime({fetch: fetchImpl})).rejects.toThrow(
      'Loading the embedded web app runtime manifest failed: HTTP 404',
    );
    const recovered = await loadRuntime({fetch: fetchImpl});
    expect(recovered.manifest).toEqual(MANIFEST);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['missing required fields', {version: '0.1.0'}],
    ['array importMap', {...MANIFEST, importMap: []}],
    ['non-string import target', {...MANIFEST, importMap: {imports: {'a2ui-runtime': 123}}}],
    ['empty version', {...MANIFEST, version: '   '}],
    ['empty entry', {...MANIFEST, entry: ''}],
    ['entry absent from importMap.imports', {...MANIFEST, entry: 'missing-entry'}],
    ['non-string chunks item', {...MANIFEST, chunks: [42]}],
  ])('rejects malformed manifest.json (%s)', async (_label, payload) => {
    configureEmbeddedWebApp({inlineDataUrls: false});
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(JSON.stringify(payload)));

    await expect(loadRuntime({fetch: fetchImpl})).rejects.toThrow(
      'Invalid embedded web app runtime manifest',
    );
  });

  it('inlines runtime modules, chunks, and stylesheet as data: URLs by default for relative URLs', async () => {
    const base = 'http://localhost/a2ui-sandbox/embedded-web-app/v1/';
    const files: Record<string, string> = {
      [`${base}manifest.json`]: JSON.stringify({
        ...MANIFEST,
        chunks: ['./chunks/lazy-DDDD4444.js'],
      }),
      [`${base}a2ui-AAAA1111.js`]:
        'import {shared} from "./chunks/shared-EEEE5555.js"; export {shared} from "./chunks/shared-EEEE5555.js"; export default shared;\n',
      [`${base}a2ui-runtime-BBBB2222.js`]:
        'import api from "a2ui"; export async function start() { return import("./chunks/lazy-DDDD4444.js", {with: {type: "javascript"}}); }\n',
      [`${base}chunks/shared-EEEE5555.js`]: 'export const shared = "runtime-v1 — ✓";\n',
      [`${base}chunks/lazy-DDDD4444.js`]:
        'import {shared} from "./shared-EEEE5555.js"; import api from "../a2ui-AAAA1111.js"; export const lazy = [shared, api];\n',
      [`${base}a2ui-lite-CCCC3333.css`]: 'body { margin: 0; /* café */ }\n',
    };
    const requested: string[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async input => {
      const url = String(input);
      requested.push(url);
      const body = files[url];
      if (body === undefined) {
        return new Response('not found', {status: 404});
      }
      return new Response(body);
    });

    const runtime = await loadRuntime({fetch: fetchImpl});

    expect(runtime.inlineDataUrls).toBe(true);
    expect(runtime.manifest.preload).toEqual([]);
    expect(runtime.manifest.chunks).toEqual([]);
    expect(runtime.manifest.stylesheet).toMatch(/^data:text\/css;charset=utf-8;base64,/);
    expect(decodeDataUrl(runtime.manifest.stylesheet)).toBe('body { margin: 0; /* café */ }\n');

    const imports = runtime.manifest.importMap.imports;
    expect(imports['a2ui']).toMatch(/^data:text\/javascript;charset=utf-8;base64,/);
    expect(imports['a2ui-runtime']).toMatch(/^data:text\/javascript;charset=utf-8;base64,/);
    expect(imports['a2ui-chunk/chunks/shared-EEEE5555.js']).toMatch(
      /^data:text\/javascript;charset=utf-8;base64,/,
    );
    expect(imports['a2ui-chunk/chunks/lazy-DDDD4444.js']).toMatch(
      /^data:text\/javascript;charset=utf-8;base64,/,
    );
    // Relative imports targeting an entry reuse the entry's bare specifier rather than creating a
    // second module instance.
    expect(imports['a2ui-chunk/a2ui-AAAA1111.js']).toBeUndefined();

    expect(decodeDataUrl(imports['a2ui'])).toContain('from "a2ui-chunk/chunks/shared-EEEE5555.js"');
    expect(decodeDataUrl(imports['a2ui-runtime'])).toContain(
      'import("a2ui-chunk/chunks/lazy-DDDD4444.js"',
    );
    expect(decodeDataUrl(imports['a2ui-chunk/chunks/lazy-DDDD4444.js'])).toContain(
      'from "a2ui-chunk/chunks/shared-EEEE5555.js"',
    );
    expect(decodeDataUrl(imports['a2ui-chunk/chunks/lazy-DDDD4444.js'])).toContain('from "a2ui"');
    expect(decodeDataUrl(imports['a2ui-chunk/chunks/shared-EEEE5555.js'])).toContain(
      'runtime-v1 — ✓',
    );
    // Every asset is fetched strictly once.
    expect(new Set(requested).size).toBe(requested.length);

    // Calling inlineRuntimeAsDataUrls again on an already-inlined manifest is an idempotent no-op.
    const noFetch = vi.fn<typeof fetch>(() => Promise.reject(new Error('unexpected fetch')));
    const reinlined = await inlineRuntimeAsDataUrls(runtime.manifest, runtime.baseUrl, {
      fetch: noFetch,
    });
    expect(noFetch).not.toHaveBeenCalled();
    expect(reinlined).toEqual(runtime.manifest);
  });

  it('ignores comments, strings, template text, and member .import() calls when scanning specifiers', async () => {
    const baseUrl = new URL('http://localhost/rt/');
    const manifest: EmbeddedWebAppRuntimeManifest = {
      version: '0.1.0',
      protocolVersion: '1',
      importMap: {imports: {'entry': './entry.js'}},
      entry: 'entry',
      stylesheet: '',
      preload: [],
    };
    const entrySource = [
      '// import "./comment-line.js";',
      '/* export * from "./comment-block.js"; */',
      'export * from "./real-reexport.js";',
      'const s1 = "Cannot import \\"./string-double.js\\"";',
      'const s2 = \'Failed from "./string-single.js"\';',
      'const tpl = `template text import "./tpl-text.js" ${import("./real-tpl.js")}`;',
      'export function start(loader) { return loader.import("./member-call.js"); }',
    ].join('\n');
    const files: Record<string, string> = {
      'http://localhost/rt/entry.js': entrySource,
      'http://localhost/rt/real-reexport.js': 'export const ok = 1;',
      'http://localhost/rt/real-tpl.js': 'export const tpl = 2;',
    };
    const requested: string[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async input => {
      const url = String(input);
      requested.push(url);
      const body = files[url];
      return body === undefined ? new Response('not found', {status: 404}) : new Response(body);
    });

    const inlined = await inlineRuntimeAsDataUrls(manifest, baseUrl, {fetch: fetchImpl});

    expect(requested.sort()).toEqual([
      'http://localhost/rt/entry.js',
      'http://localhost/rt/real-reexport.js',
      'http://localhost/rt/real-tpl.js',
    ]);
    const rewrittenEntry = decodeDataUrl(inlined.importMap.imports['entry']);
    expect(rewrittenEntry).toContain('export * from "a2ui-chunk/real-reexport.js"');
    expect(rewrittenEntry).toContain('${import("a2ui-chunk/real-tpl.js")}');
    expect(rewrittenEntry).toContain('loader.import("./member-call.js")');
    expect(rewrittenEntry).toContain('// import "./comment-line.js";');
    expect(rewrittenEntry).toContain('template text import "./tpl-text.js"');
  });

  it('skips JS regex literals without dropping subsequent imports in minified bundles', async () => {
    const baseUrl = new URL('http://localhost/rt/');
    const manifest: EmbeddedWebAppRuntimeManifest = {
      version: '0.1.0',
      protocolVersion: '1',
      importMap: {imports: {'entry': './entry.js'}},
      entry: 'entry',
      stylesheet: '',
      preload: [],
    };
    const entrySource = [
      'const u=/https?:\\/\\//;export const oneLine=import("./one-line.js");',
      'const q=/"/g;const c=/[/\'"]/g;const fake=/import "\\.\\/fake\\.js"/;',
      'const div=a/b/c;const num=10/b;const post=a++/b;function ret(){return /https?:\\/\\//;}',
      'const b=/`/g;',
      'const tpl=`${/}/g.test("}")} ${import("./after-tpl-regex.js")}`;',
      'export function start(){return import("./lazy.js");}',
    ].join('\n');
    const files: Record<string, string> = {
      'http://localhost/rt/entry.js': entrySource,
      'http://localhost/rt/one-line.js': 'export const o = 0;',
      'http://localhost/rt/after-tpl-regex.js': 'export const a = 1;',
      'http://localhost/rt/lazy.js': 'export const b = 2;',
    };
    const requested: string[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async input => {
      const url = String(input);
      requested.push(url);
      const body = files[url];
      return body === undefined ? new Response('not found', {status: 404}) : new Response(body);
    });

    const inlined = await inlineRuntimeAsDataUrls(manifest, baseUrl, {fetch: fetchImpl});

    expect(requested.sort()).toEqual([
      'http://localhost/rt/after-tpl-regex.js',
      'http://localhost/rt/entry.js',
      'http://localhost/rt/lazy.js',
      'http://localhost/rt/one-line.js',
    ]);
    const rewrittenEntry = decodeDataUrl(inlined.importMap.imports['entry']);
    expect(rewrittenEntry).toContain('import("a2ui-chunk/one-line.js")');
    expect(rewrittenEntry).toContain('import("a2ui-chunk/after-tpl-regex.js")');
    expect(rewrittenEntry).toContain('import("a2ui-chunk/lazy.js")');
    expect(rewrittenEntry).toContain('const fake=/import "\\.\\/fake\\.js"/;');
  });

  it('skips regex literals after statement-header parentheses and export default', async () => {
    const baseUrl = new URL('http://localhost/rt/');
    const manifest: EmbeddedWebAppRuntimeManifest = {
      version: '0.1.0',
      protocolVersion: '1',
      importMap: {
        imports: {
          'entry': './entry.js',
          'default-regex': './default-regex.js',
        },
      },
      entry: 'entry',
      stylesheet: '',
      preload: [],
    };
    const entrySource = [
      'if(a)/"/.test(b);export const afterIf=import("./after-if.js");',
      'while(a)/\'/g.test(b);for(const x of y)/`/.test(x);for await(const x of y)/"/.test(x);with(a)/"/.test(b);export const afterLoops=import("./after-loops.js");',
      'if(import("./inside-if.js"))/"/.test(b);export const afterNested=import("./after-nested.js");',
      'const d1=obj.if(a)/2;const s1="/";export const afterIfDiv=import("./after-if-div.js");',
      'const d2=obj.default/2;const s2="/";export const afterDefaultDiv=import("./after-default-div.js");',
      'export default /"/.test(b);export const afterDefaultCall=import("./after-default-call.js");',
    ].join('\n');
    const files: Record<string, string> = {
      'http://localhost/rt/entry.js': entrySource,
      'http://localhost/rt/default-regex.js':
        'export default /"/;export const afterDefault=import("./after-default.js");',
      'http://localhost/rt/after-if.js': 'export const a = 1;',
      'http://localhost/rt/after-loops.js': 'export const b = 2;',
      'http://localhost/rt/inside-if.js': 'export const c = 3;',
      'http://localhost/rt/after-nested.js': 'export const d = 4;',
      'http://localhost/rt/after-if-div.js': 'export const e = 5;',
      'http://localhost/rt/after-default-div.js': 'export const f = 6;',
      'http://localhost/rt/after-default-call.js': 'export const g = 7;',
      'http://localhost/rt/after-default.js': 'export const h = 8;',
    };
    const requested: string[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async input => {
      const url = String(input);
      requested.push(url);
      const body = files[url];
      return body === undefined ? new Response('not found', {status: 404}) : new Response(body);
    });

    const inlined = await inlineRuntimeAsDataUrls(manifest, baseUrl, {fetch: fetchImpl});

    expect(requested.sort()).toEqual(Object.keys(files).sort());
    const rewrittenEntry = decodeDataUrl(inlined.importMap.imports['entry']);
    expect(rewrittenEntry).toContain('import("a2ui-chunk/after-if.js")');
    expect(rewrittenEntry).toContain('import("a2ui-chunk/after-loops.js")');
    expect(rewrittenEntry).toContain('import("a2ui-chunk/inside-if.js")');
    expect(rewrittenEntry).toContain('import("a2ui-chunk/after-nested.js")');
    expect(rewrittenEntry).toContain('import("a2ui-chunk/after-if-div.js")');
    expect(rewrittenEntry).toContain('import("a2ui-chunk/after-default-div.js")');
    expect(rewrittenEntry).toContain('import("a2ui-chunk/after-default-call.js")');
    expect(decodeDataUrl(inlined.importMap.imports['default-regex'])).toContain(
      'import("a2ui-chunk/after-default.js")',
    );
  });

  it('treats `of` as division outside for-of headers, allows regex after `of` in for-of, and handles CRLF line continuations', async () => {
    const baseUrl = new URL('http://localhost/rt/');
    const manifest: EmbeddedWebAppRuntimeManifest = {
      version: '0.1.0',
      protocolVersion: '1',
      importMap: {imports: {'entry': './entry.js'}},
      entry: 'entry',
      stylesheet: '',
      preload: [],
    };
    const entrySource = [
      'const of=10;const r=of/2;const s="/";export const afterOfDiv=import("./after-of-div.js");',
      'for(let of=1;of/2<5;of++){const s="/";}export const afterForVar=import("./after-for-var.js");',
      'for(const x of /"/.exec(s)??[]){}export const afterForOfRegex=import("./after-for-of-regex.js");',
      'for await(const [x] of /"/.exec(s)??[]){}export const afterForAwaitOfRegex=import("./after-for-await-of-regex.js");',
      'const crlf="hello \\\r\nimport \'./fake-crlf.js\'";export const afterCrlf=import("./after-crlf.js");',
      "const lf='line1 \\\nimport \"./fake-lf.js\"';export const afterLf=import('./after-lf.js');",
    ].join('\n');
    const files: Record<string, string> = {
      'http://localhost/rt/entry.js': entrySource,
      'http://localhost/rt/after-of-div.js': 'export const a = 1;',
      'http://localhost/rt/after-for-var.js': 'export const b = 2;',
      'http://localhost/rt/after-for-of-regex.js': 'export const c = 3;',
      'http://localhost/rt/after-for-await-of-regex.js': 'export const d = 4;',
      'http://localhost/rt/after-crlf.js': 'export const e = 5;',
      'http://localhost/rt/after-lf.js': 'export const f = 6;',
    };
    const requested: string[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async input => {
      const url = String(input);
      requested.push(url);
      const body = files[url];
      return body === undefined ? new Response('not found', {status: 404}) : new Response(body);
    });

    const inlined = await inlineRuntimeAsDataUrls(manifest, baseUrl, {fetch: fetchImpl});

    expect(requested.sort()).toEqual(Object.keys(files).sort());
    const rewrittenEntry = decodeDataUrl(inlined.importMap.imports['entry']);
    expect(rewrittenEntry).toContain('import("a2ui-chunk/after-of-div.js")');
    expect(rewrittenEntry).toContain('import("a2ui-chunk/after-for-var.js")');
    expect(rewrittenEntry).toContain('import("a2ui-chunk/after-for-of-regex.js")');
    expect(rewrittenEntry).toContain('import("a2ui-chunk/after-for-await-of-regex.js")');
    expect(rewrittenEntry).toContain('import("a2ui-chunk/after-crlf.js")');
    expect(rewrittenEntry).toContain('import("a2ui-chunk/after-lf.js")');
  });

  it('JSON-escapes rewritten specifiers containing quotes or backslashes', async () => {
    const baseUrl = new URL('http://localhost/rt/');
    const quotedKey = 'pkg"\\quoted';
    const manifest: EmbeddedWebAppRuntimeManifest = {
      version: '0.1.0',
      protocolVersion: '1',
      importMap: {
        imports: {
          'entry': './entry.js',
          [quotedKey]: './dep.js',
        },
      },
      entry: 'entry',
      stylesheet: '',
      preload: [],
    };
    const files: Record<string, string> = {
      'http://localhost/rt/entry.js':
        "import './dep.js';\nimport './o\\'brien.js';\nexport const ok = 1;\n",
      'http://localhost/rt/dep.js': 'export const dep = 1;',
      "http://localhost/rt/o'brien.js": 'export const quoted = 2;',
    };
    const fetchImpl = vi.fn<typeof fetch>(async input => {
      const body = files[String(input)];
      return body === undefined ? new Response('not found', {status: 404}) : new Response(body);
    });

    const inlined = await inlineRuntimeAsDataUrls(manifest, baseUrl, {fetch: fetchImpl});
    const rewrittenEntry = decodeDataUrl(inlined.importMap.imports['entry']);
    expect(rewrittenEntry).toContain(`import ${JSON.stringify(quotedKey)};`);
    expect(rewrittenEntry).toContain(`import ${JSON.stringify("a2ui-chunk/o'brien.js")};`);
  });

  it('rejects post-redirect responses outside baseUrl and allows same-directory redirects during inlining', async () => {
    const baseUrl = new URL('http://localhost/a2ui-sandbox/rt/v1/');
    const makeRedirectedResponse = (body: string, finalUrl: string): Response => {
      const response = new Response(body, {status: 200});
      Object.defineProperty(response, 'url', {value: finalUrl});
      return response;
    };

    // Auth-proxy redirect of a JS module to /login must be rejected.
    const loginRedirectFetch = vi.fn<typeof fetch>(async () =>
      makeRedirectedResponse('<html>login</html>', 'http://localhost/login'),
    );
    await expect(
      inlineRuntimeAsDataUrls(
        {
          ...MANIFEST,
          importMap: {imports: {'a2ui-runtime': './entry.js'}},
          preload: [],
          stylesheet: '',
        },
        baseUrl,
        {fetch: loginRedirectFetch},
      ),
    ).rejects.toThrow('resolves outside the runtime base URL');

    // Cross-origin redirect of a stylesheet must be rejected.
    const cssRedirectFetch = vi.fn<typeof fetch>(async input => {
      const url = String(input);
      if (url.endsWith('.css')) {
        return makeRedirectedResponse('body {}', 'https://evil.example/steal.css');
      }
      return makeRedirectedResponse('export const x = 1;', url);
    });
    await expect(
      inlineRuntimeAsDataUrls(
        {
          ...MANIFEST,
          importMap: {imports: {'a2ui-runtime': './entry.js'}},
          preload: [],
          stylesheet: './style.css',
        },
        baseUrl,
        {fetch: cssRedirectFetch},
      ),
    ).rejects.toThrow('resolves outside the runtime base URL');

    // Same-directory redirect within baseUrl succeeds.
    const sameDirFetch = vi.fn<typeof fetch>(async () =>
      makeRedirectedResponse(
        'export const ok = 1;',
        'http://localhost/a2ui-sandbox/rt/v1/entry-v2.js',
      ),
    );
    const inlined = await inlineRuntimeAsDataUrls(
      {
        ...MANIFEST,
        importMap: {imports: {'a2ui-runtime': './entry.js'}},
        preload: [],
        stylesheet: '',
      },
      baseUrl,
      {fetch: sameDirFetch},
    );
    expect(decodeDataUrl(inlined.importMap.imports['a2ui-runtime'])).toBe('export const ok = 1;');
  });

  it('throws a descriptive Error instead of ReferenceError when document is undefined', async () => {
    vi.stubGlobal('document', undefined);

    expect(() => resolveRuntimeBaseUrl()).toThrow(
      'options.documentBase is required outside a browser document.',
    );
    await expect(loadRuntime()).rejects.toThrow(
      'options.documentBase is required outside a browser document.',
    );

    // Explicit documentBase and absolute runtimeBaseUrl both work without global document.
    expect(resolveRuntimeBaseUrl({documentBase: 'https://host.example/app/'}).href).toBe(
      'https://host.example/a2ui-sandbox/embedded-web-app/v1/',
    );
    configureEmbeddedWebApp({runtimeBaseUrl: 'https://cdn.example/rt/v1'});
    expect(resolveRuntimeBaseUrl().href).toBe('https://cdn.example/rt/v1/');
  });

  it('fetches mutually importing chunks once and preserves case-insensitive data: URLs', async () => {
    const baseUrl = new URL('http://localhost/rt/');
    const existingDataUrl = 'DATA:text/javascript;base64,ZXhwb3J0IGNvbnN0IHggPSAxOw==';
    const manifest: EmbeddedWebAppRuntimeManifest = {
      version: '0.1.0',
      protocolVersion: '1',
      importMap: {
        imports: {
          'preinlined': existingDataUrl,
          'entry': './entry.mjs',
        },
      },
      entry: 'entry',
      stylesheet: '',
      preload: [],
      chunks: ['./a.mjs', './b.mjs'],
    };
    const files: Record<string, string> = {
      'http://localhost/rt/entry.mjs': 'import "./a.mjs"; export function start() {}',
      'http://localhost/rt/a.mjs': 'import {b} from "./b.mjs"; export const a = b;',
      'http://localhost/rt/b.mjs': 'import {a} from "./a.mjs"; export const b = a;',
    };
    const counts = new Map<string, number>();
    const fetchImpl = vi.fn<typeof fetch>(async input => {
      const url = String(input);
      counts.set(url, (counts.get(url) ?? 0) + 1);
      return new Response(files[url]!);
    });

    const inlined = await inlineRuntimeAsDataUrls(manifest, baseUrl, {fetch: fetchImpl});

    expect(inlined.importMap.imports['preinlined']).toBe(existingDataUrl);
    expect(inlined.stylesheet).toBe('');
    expect(counts.get('http://localhost/rt/entry.mjs')).toBe(1);
    expect(counts.get('http://localhost/rt/a.mjs')).toBe(1);
    expect(counts.get('http://localhost/rt/b.mjs')).toBe(1);
    expect(decodeDataUrl(inlined.importMap.imports['entry'])).toContain(
      'import "a2ui-chunk/a.mjs"',
    );
  });

  it('rejects path traversal, off-origin URLs, prefix confusion, and non-HTTP protocols during inlining', async () => {
    const fetchMock = vi.fn<typeof fetch>(() => Promise.reject(new Error('must not fetch')));

    // Traversal in importMap.
    await expect(
      inlineRuntimeAsDataUrls(
        {...MANIFEST, importMap: {imports: {'a2ui-runtime': '../../api/secret.js'}}, preload: []},
        new URL('http://localhost/a2ui-sandbox/rt/v1/'),
        {fetch: fetchMock},
      ),
    ).rejects.toThrow('resolves outside the runtime base URL');

    // Traversal in stylesheet.
    await expect(
      inlineRuntimeAsDataUrls(
        {...MANIFEST, stylesheet: '../secret.css', preload: []},
        new URL('http://localhost/a2ui-sandbox/rt/v1/'),
        {fetch: fetchMock},
      ),
    ).rejects.toThrow('resolves outside the runtime base URL');

    // Off-origin URL in chunks.
    await expect(
      inlineRuntimeAsDataUrls(
        {...MANIFEST, chunks: ['https://evil.example/payload.js'], preload: []},
        new URL('http://localhost/a2ui-sandbox/rt/v1/'),
        {fetch: fetchMock},
      ),
    ).rejects.toThrow('resolves outside the runtime base URL');

    // Prefix confusion when caller omits trailing slash on baseUrl.
    await expect(
      inlineRuntimeAsDataUrls(
        {
          ...MANIFEST,
          importMap: {imports: {'a2ui-runtime': 'http://localhost/rt-secret/x.js'}},
          preload: [],
          stylesheet: '',
        },
        new URL('http://localhost/rt'),
        {fetch: fetchMock},
      ),
    ).rejects.toThrow('resolves outside the runtime base URL');

    // Unsupported protocol.
    await expect(
      inlineRuntimeAsDataUrls(
        {
          ...MANIFEST,
          importMap: {imports: {'a2ui-runtime': 'file:///etc/passwd'}},
          preload: [],
          stylesheet: '',
        },
        new URL('http://localhost/rt/'),
        {fetch: fetchMock},
      ),
    ).rejects.toThrow('unsupported protocol');

    expect(fetchMock).not.toHaveBeenCalled();

    // Traversal inside a fetched JS module's relative import.
    const jsFetch = vi.fn<typeof fetch>(async input => {
      if (String(input) === 'http://localhost/rt/entry.js') {
        return new Response('import "../secret.js";');
      }
      return new Response('must not fetch secret', {status: 500});
    });
    await expect(
      inlineRuntimeAsDataUrls(
        {
          ...MANIFEST,
          importMap: {imports: {'a2ui-runtime': './entry.js'}},
          preload: [],
          stylesheet: '',
        },
        new URL('http://localhost/rt/'),
        {fetch: jsFetch},
      ),
    ).rejects.toThrow('resolves outside the runtime base URL');
    expect(jsFetch).toHaveBeenCalledTimes(1);
  });

  it('throws when a runtime asset fetch fails during inlining', async () => {
    const baseUrl = new URL('http://localhost/rt/');
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response('boom', {status: 500}));

    await expect(inlineRuntimeAsDataUrls(MANIFEST, baseUrl, {fetch: fetchImpl})).rejects.toThrow(
      'Loading the embedded web app runtime asset',
    );
  });
});
