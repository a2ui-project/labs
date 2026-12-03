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
 * Module-level configuration and asset loader for embedded web app runtimes: where the host serves
 * the runtime manifest and modules, and where the sandbox proxy lives. Set once at startup with
 * {@link configureEmbeddedWebApp}.
 */

import type {ThemeFontFace} from '@a2ui-labs/app-bridge/host';
import {configureSandbox, resetSandboxConfig, type SandboxConfig} from '@a2ui/sandbox';

/** The runtime's `manifest.json` describing its import map, entry module, and assets. */
export interface EmbeddedWebAppRuntimeManifest {
  readonly version: string;
  readonly protocolVersion: string;
  readonly importMap: {readonly imports: Readonly<Record<string, string>>};
  readonly entry: string;
  readonly stylesheet: string;
  readonly preload: readonly string[];
  readonly chunks?: readonly string[];
}

/** A runtime manifest paired with the base URL its relative asset paths resolve against. */
export interface LoadedRuntime {
  readonly manifest: EmbeddedWebAppRuntimeManifest;
  readonly baseUrl: URL;
  /** Whether the manifest's modules and stylesheet were inlined as `data:` URLs. */
  readonly inlineDataUrls?: boolean;
}

/** Default directory of the embedded web app runtime, next to the sandbox proxy. */
export const DEFAULT_RUNTIME_BASE_URL = '/a2ui-sandbox/embedded-web-app/v1/';

/** Host settings for embedded web app components. */
export interface EmbeddedWebAppConfig {
  /**
   * Directory the runtime files and `manifest.json` are served from, resolved against the document
   * base URL. It may be on another origin; cross-origin files must be served with
   * `Access-Control-Allow-Origin: *`.
   */
  readonly runtimeBaseUrl?: string;
  /** Pre-supplied manifest, for hosts that bundle it instead of fetching `manifest.json`. */
  readonly manifest?: EmbeddedWebAppRuntimeManifest;
  /**
   * Whether `loadRuntime` fetches the runtime's JS modules and stylesheet on the host page and
   * turns them into `data:` URLs in the import map (with `preload` cleared). The inner sandboxed
   * frame has an opaque `"null"` origin, so its module fetches omit cookies and fail behind
   * authenticating reverse proxies.
   *
   * Defaults to `true` when `manifest` is not pre-supplied and `runtimeBaseUrl` is omitted or
   * relative, and `false` otherwise.
   */
  readonly inlineDataUrls?: boolean;
  /** CSS custom properties to send to the app besides the `--a2ui-*` ones. */
  readonly themeVariables?: readonly string[];
  /**
   * Font faces sent to the app with the theme. The frame cannot see the page's `@font-face` rules,
   * so list the faces referenced by `--a2ui-font-family*`. Each `src` must be a `data:` URL or a
   * URL on the runtime's origin, which are the only sources the frame's CSP permits for fonts.
   */
  readonly fontFaces?: readonly ThemeFontFace[];
  /** Where the host serves the sandbox proxy pages; forwarded to `configureSandbox`. */
  readonly sandbox?: Partial<SandboxConfig>;
}

/** Inputs of {@link resolveRuntimeBaseUrl} that default to the current configuration and document. */
export interface ResolveRuntimeBaseUrlOptions {
  /** Fallback runtime base URL used when {@link configureEmbeddedWebApp} has not set `runtimeBaseUrl`. */
  readonly defaultBaseUrl?: string;
  /** URL the runtime base URL resolves against; defaults to `document.baseURI`. */
  readonly documentBase?: string;
}

/** Options for {@link inlineRuntimeAsDataUrls}. */
export interface InlineRuntimeOptions {
  /** Fetch implementation for downloading runtime assets; defaults to `fetch`. */
  readonly fetch?: typeof fetch;
}

/** Inputs of {@link loadRuntime} that default to the current configuration and global `fetch`. */
export interface LoadRuntimeOptions {
  /** Fallback runtime base URL used when {@link configureEmbeddedWebApp} has not set `runtimeBaseUrl`. */
  readonly defaultBaseUrl?: string;
  /** Fallback manifest used when {@link configureEmbeddedWebApp} has not set `manifest`. */
  readonly manifest?: EmbeddedWebAppRuntimeManifest;
  /** Fallback `inlineDataUrls` setting used when {@link configureEmbeddedWebApp} has not set it. */
  readonly inlineDataUrls?: boolean;
  /** Fetch implementation for downloading `manifest.json` and runtime assets; defaults to `fetch`. */
  readonly fetch?: typeof fetch;
  /** URL relative runtime paths resolve against; defaults to `document.baseURI`. */
  readonly documentBase?: string;
}

interface SpecifierSpan {
  readonly start: number;
  readonly end: number;
  readonly quote: string;
  readonly specifier: string;
}

interface CachedLoad {
  readonly manifestRef: EmbeddedWebAppRuntimeManifest | undefined;
  readonly promise: Promise<LoadedRuntime>;
}

const RELATIVE_JS_PATH = /^\.\.?\/[^\r\n]+\.m?js$/;

const REGEX_PREFIX_TOKENS: ReadonlySet<string> = new Set([
  '',
  'kw',
  '(',
  '[',
  '{',
  '}',
  ',',
  ';',
  ':',
  '?',
  '=',
  '!',
  '&',
  '|',
  '^',
  '~',
  '+',
  '-',
  '*',
  '/',
  '%',
  '<',
  '>',
]);

const REGEX_PREFIX_KEYWORDS: ReadonlySet<string> = new Set([
  'return',
  'throw',
  'case',
  'delete',
  'void',
  'typeof',
  'in',
  'instanceof',
  'new',
  'of',
  'await',
  'yield',
  'else',
  'do',
  'default',
]);

const STATEMENT_HEADER_KEYWORDS: ReadonlySet<string> = new Set(['if', 'while', 'for', 'with']);

let currentConfig: EmbeddedWebAppConfig = {};
const loadingCache = new Map<string, CachedLoad>();

/**
 * Configures embedded web app hosting. Unspecified fields keep their current values. `sandbox` is
 * forwarded to `@a2ui/sandbox`.
 */
export function configureEmbeddedWebApp(config: EmbeddedWebAppConfig): void {
  const {sandbox, ...rest} = config;
  currentConfig = {...currentConfig, ...rest};
  loadingCache.clear();
  if (sandbox) {
    configureSandbox(sandbox);
  }
}

/** Returns the current embedded web app configuration. */
export function getEmbeddedWebAppConfig(): EmbeddedWebAppConfig {
  return currentConfig;
}

/** Clears the configuration and cached runtime loads; tests call this in teardown. */
export function resetEmbeddedWebAppConfig(): void {
  currentConfig = {};
  loadingCache.clear();
  resetSandboxConfig();
}

/** Resolves the runtime directory URL from the current configuration and optional defaults. */
export function resolveRuntimeBaseUrl(options: ResolveRuntimeBaseUrlOptions = {}): URL {
  const base = currentConfig.runtimeBaseUrl ?? options.defaultBaseUrl ?? DEFAULT_RUNTIME_BASE_URL;
  const documentBase = options.documentBase ?? document.baseURI;
  return new URL(base.endsWith('/') ? base : `${base}/`, documentBase);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !Array.isArray(value) && typeof value === 'object' && value !== null;
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string');
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

function isRuntimeManifest(value: unknown): value is EmbeddedWebAppRuntimeManifest {
  if (!isRecord(value)) {
    return false;
  }
  const importMap = value['importMap'];
  if (!isRecord(importMap) || !isRecord(importMap['imports'])) {
    return false;
  }
  const imports = importMap['imports'];
  for (const target of Object.values(imports)) {
    if (typeof target !== 'string') {
      return false;
    }
  }
  const entry = value['entry'];
  const chunks = value['chunks'];
  return (
    isNonEmptyString(value['version']) &&
    isNonEmptyString(value['protocolVersion']) &&
    isNonEmptyString(entry) &&
    Object.hasOwn(imports, entry) &&
    typeof value['stylesheet'] === 'string' &&
    isStringArray(value['preload']) &&
    (chunks === undefined || isStringArray(chunks))
  );
}

function isRelativeUrl(url: string | undefined): boolean {
  return url === undefined || (!url.startsWith('//') && !/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(url));
}

function isDataUrl(path: string): boolean {
  return path.trimStart().toLowerCase().startsWith('data:');
}

function normalizeBaseUrl(baseUrl: URL): URL {
  const normalized = new URL(baseUrl.href);
  if (!normalized.pathname.endsWith('/')) {
    normalized.pathname = `${normalized.pathname}/`;
  }
  normalized.search = '';
  normalized.hash = '';
  return normalized;
}

/**
 * Resolves a runtime asset path against `parentUrl` and enforces that it stays within `baseUrl`
 * (same HTTP(S) origin and directory prefix). Prevents path traversal or off-origin fetches with
 * host credentials when inlining assets as `data:` URLs.
 */
function resolveRuntimeAsset(path: string, parentUrl: URL, baseUrl: URL): {url: URL; rel: string} {
  const targetUrl = new URL(path, parentUrl);
  if (targetUrl.protocol !== 'http:' && targetUrl.protocol !== 'https:') {
    throw new Error(
      `Embedded web app runtime asset "${path}" uses unsupported protocol "${targetUrl.protocol}".`,
    );
  }
  if (targetUrl.origin !== baseUrl.origin || !targetUrl.pathname.startsWith(baseUrl.pathname)) {
    throw new Error(
      `Embedded web app runtime asset "${path}" resolves outside the runtime base URL "${baseUrl.href}".`,
    );
  }
  const rel = `./${targetUrl.pathname.slice(baseUrl.pathname.length)}${targetUrl.search}`;
  return {url: targetUrl, rel};
}

function toBase64DataUrl(text: string, mimeType: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }
  return `data:${mimeType};charset=utf-8;base64,${btoa(binary)}`;
}

function chunkSpecifier(relPath: string): string {
  return `a2ui-chunk/${relPath.replace(/^\.\//, '')}`;
}

function isIdentStart(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95 || code === 36;
}

function isIdentPart(code: number): boolean {
  return isIdentStart(code) || (code >= 48 && code <= 57);
}

function skipWhitespaceAndComments(source: string, start: number): number {
  let index = start;
  while (index < source.length) {
    const ch = source[index];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\f' || ch === '\v') {
      index++;
      continue;
    }
    if (ch === '/' && source[index + 1] === '/') {
      index += 2;
      while (index < source.length && source[index] !== '\n' && source[index] !== '\r') {
        index++;
      }
      continue;
    }
    if (ch === '/' && source[index + 1] === '*') {
      index += 2;
      const close = source.indexOf('*/', index);
      index = close === -1 ? source.length : close + 2;
      continue;
    }
    break;
  }
  return index;
}

function readQuotedString(
  source: string,
  start: number,
): {end: number; quote: string; value: string} | null {
  const quote = source[start];
  if (quote !== "'" && quote !== '"') {
    return null;
  }
  let index = start + 1;
  let value = '';
  while (index < source.length) {
    const ch = source[index];
    if (ch === '\\') {
      if (index + 1 < source.length) {
        value += source[index + 1];
        index += 2;
      } else {
        index++;
      }
      continue;
    }
    if (ch === quote) {
      return {end: index + 1, quote, value};
    }
    if (ch === '\n' || ch === '\r') {
      return null;
    }
    value += ch;
    index++;
  }
  return null;
}

function isAsciiLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function readRegexLiteral(source: string, start: number): number | null {
  if (source[start] !== '/') {
    return null;
  }
  let index = start + 1;
  let inCharClass = false;
  while (index < source.length) {
    const ch = source[index];
    if (ch === '\n' || ch === '\r') {
      return null;
    }
    if (ch === '\\') {
      if (index + 1 >= source.length || source[index + 1] === '\n' || source[index + 1] === '\r') {
        return null;
      }
      index += 2;
      continue;
    }
    if (ch === '[' && !inCharClass) {
      inCharClass = true;
      index++;
      continue;
    }
    if (ch === ']' && inCharClass) {
      inCharClass = false;
      index++;
      continue;
    }
    if (ch === '/' && !inCharClass) {
      index++;
      while (index < source.length && isAsciiLetter(source.charCodeAt(index))) {
        index++;
      }
      return index;
    }
    index++;
  }
  return null;
}

/**
 * Finds relative `.js`/`.mjs` module specifiers in `import ... from`, `export ... from`,
 * side-effect `import "..."`, and dynamic `import("...")` expressions while skipping comments,
 * regex literals, string literals, template text, and member accesses such as `loader.import(...)`.
 */
function findRelativeModuleSpecifiers(source: string): SpecifierSpan[] {
  const spans: SpecifierSpan[] = [];
  const templateBraceStack: number[] = [];
  const parenStack: boolean[] = [];
  let index = 0;
  let prevSignificant = '';

  const scanTemplateSegment = () => {
    while (index < source.length) {
      const ch = source[index];
      if (ch === '\\') {
        index += 2;
        continue;
      }
      if (ch === '`') {
        index++;
        prevSignificant = '`';
        return;
      }
      if (ch === '$' && source[index + 1] === '{') {
        index += 2;
        templateBraceStack.push(0);
        prevSignificant = '{';
        return;
      }
      index++;
    }
  };

  while (index < source.length) {
    const ch = source[index];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\f' || ch === '\v') {
      index++;
      continue;
    }
    if (ch === '/' && (source[index + 1] === '/' || source[index + 1] === '*')) {
      index = skipWhitespaceAndComments(source, index);
      continue;
    }
    if (ch === '/' && REGEX_PREFIX_TOKENS.has(prevSignificant)) {
      const regexEnd = readRegexLiteral(source, index);
      if (regexEnd !== null) {
        index = regexEnd;
        prevSignificant = 'regex';
        continue;
      }
    }
    if ((ch === '+' || ch === '-') && source[index + 1] === ch) {
      prevSignificant = ch + ch;
      index += 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const str = readQuotedString(source, index);
      index = str ? str.end : index + 1;
      prevSignificant = ch;
      continue;
    }
    if (ch === '`') {
      index++;
      scanTemplateSegment();
      continue;
    }
    if (ch === '{' && templateBraceStack.length > 0) {
      templateBraceStack[templateBraceStack.length - 1]++;
      prevSignificant = ch;
      index++;
      continue;
    }
    if (ch === '}' && templateBraceStack.length > 0) {
      const depth = templateBraceStack[templateBraceStack.length - 1];
      if (depth === 0) {
        templateBraceStack.pop();
        index++;
        scanTemplateSegment();
      } else {
        templateBraceStack[templateBraceStack.length - 1] = depth - 1;
        prevSignificant = ch;
        index++;
      }
      continue;
    }
    if (ch === '(') {
      parenStack.push(prevSignificant === 'header-kw' || prevSignificant === 'for');
      prevSignificant = ch;
      index++;
      continue;
    }
    if (ch === ')') {
      const isStatementHeader = parenStack.pop() ?? false;
      prevSignificant = isStatementHeader ? 'kw' : ch;
      index++;
      continue;
    }
    if (isIdentStart(source.charCodeAt(index))) {
      const start = index;
      index++;
      while (index < source.length && isIdentPart(source.charCodeAt(index))) {
        index++;
      }
      const word = source.slice(start, index);
      const isMemberAccess = prevSignificant === '.';
      if (!isMemberAccess && word === 'await' && prevSignificant === 'for') {
        prevSignificant = 'header-kw';
      } else if (!isMemberAccess && word === 'for') {
        prevSignificant = 'for';
      } else if (!isMemberAccess && STATEMENT_HEADER_KEYWORDS.has(word)) {
        prevSignificant = 'header-kw';
      } else {
        prevSignificant = !isMemberAccess && REGEX_PREFIX_KEYWORDS.has(word) ? 'kw' : 'id';
      }
      if (isMemberAccess || (word !== 'from' && word !== 'import')) {
        continue;
      }
      const afterWord = skipWhitespaceAndComments(source, index);
      if (word === 'from') {
        const str = readQuotedString(source, afterWord);
        if (str) {
          if (RELATIVE_JS_PATH.test(str.value)) {
            spans.push({start: afterWord, end: str.end, quote: str.quote, specifier: str.value});
          }
          index = str.end;
          prevSignificant = str.quote;
        }
        continue;
      }
      // `word === 'import'`: handle `import "..."` and `import("..."[, ...])`.
      if (source[afterWord] === "'" || source[afterWord] === '"') {
        const str = readQuotedString(source, afterWord);
        if (str) {
          if (RELATIVE_JS_PATH.test(str.value)) {
            spans.push({start: afterWord, end: str.end, quote: str.quote, specifier: str.value});
          }
          index = str.end;
          prevSignificant = str.quote;
        }
      } else if (source[afterWord] === '(') {
        const afterParen = skipWhitespaceAndComments(source, afterWord + 1);
        const str = readQuotedString(source, afterParen);
        if (str) {
          const afterStr = skipWhitespaceAndComments(source, str.end);
          if (
            (source[afterStr] === ')' || source[afterStr] === ',') &&
            RELATIVE_JS_PATH.test(str.value)
          ) {
            spans.push({start: afterParen, end: str.end, quote: str.quote, specifier: str.value});
            parenStack.push(false);
            index = str.end;
            prevSignificant = str.quote;
          }
        }
      }
      continue;
    }
    prevSignificant = ch;
    index++;
  }

  return spans;
}

async function fetchText(url: string, fetchImpl: typeof fetch): Promise<string> {
  const response = await fetchImpl(url);
  if (!response.ok) {
    throw new Error(
      `Loading the embedded web app runtime asset ${url} failed: HTTP ${response.status}`,
    );
  }
  return response.text();
}

async function fetchRuntimeModules(
  initialRels: readonly string[],
  baseUrl: URL,
  fetchImpl: typeof fetch,
): Promise<Map<string, string>> {
  const rawSources = new Map<string, string>();
  const pending = new Set<string>(initialRels);
  const enqueue = (path: string, parentUrl: URL) => {
    if (!path || isDataUrl(path)) {
      return;
    }
    const {rel} = resolveRuntimeAsset(path, parentUrl, baseUrl);
    if (!rawSources.has(rel)) {
      pending.add(rel);
    }
  };

  while (pending.size > 0) {
    const batch = [...pending];
    pending.clear();
    const texts = await Promise.all(
      batch.map(rel => fetchText(resolveRuntimeAsset(rel, baseUrl, baseUrl).url.href, fetchImpl)),
    );
    // Record all fetched files before scanning imports so mutual imports in the same batch are not
    // re-fetched.
    for (let i = 0; i < batch.length; i++) {
      rawSources.set(batch[i], texts[i]);
    }
    for (let i = 0; i < batch.length; i++) {
      const fileUrl = resolveRuntimeAsset(batch[i], baseUrl, baseUrl).url;
      for (const span of findRelativeModuleSpecifiers(texts[i])) {
        enqueue(span.specifier, fileUrl);
      }
    }
  }

  return rawSources;
}

/**
 * Fetches the runtime's JS modules, shared/lazy chunks, and stylesheet via `options.fetch` and
 * returns a manifest whose `importMap.imports` and `stylesheet` are `data:` URLs and whose
 * `preload` and `chunks` are empty. Every non-`data:` asset must resolve within `baseUrl`.
 * Relative imports between runtime files are rewritten to bare specifiers in the import map so all
 * entries share one instance of every module in memory.
 */
export async function inlineRuntimeAsDataUrls(
  manifest: EmbeddedWebAppRuntimeManifest,
  baseUrl: URL,
  options: InlineRuntimeOptions = {},
): Promise<EmbeddedWebAppRuntimeManifest> {
  const fetchImpl = options.fetch ?? fetch;
  const normalizedBase = normalizeBaseUrl(baseUrl);

  // Validate all manifest asset paths before issuing any fetch, so an invalid chunk/preload/
  // stylesheet path cannot trigger partial host-credentialed requests.
  const entrySpecifierByRel = new Map<string, string>();
  const initialRels = new Set<string>();
  const registerInitial = (path: string): string | null => {
    if (!path || isDataUrl(path)) {
      return null;
    }
    const {rel} = resolveRuntimeAsset(path, normalizedBase, normalizedBase);
    initialRels.add(rel);
    return rel;
  };
  for (const [name, path] of Object.entries(manifest.importMap.imports)) {
    const rel = registerInitial(path);
    if (rel !== null && !entrySpecifierByRel.has(rel)) {
      entrySpecifierByRel.set(rel, name);
    }
  }
  for (const path of manifest.preload) {
    registerInitial(path);
  }
  for (const path of manifest.chunks ?? []) {
    registerInitial(path);
  }

  const stylesheetUrl =
    manifest.stylesheet && !isDataUrl(manifest.stylesheet)
      ? resolveRuntimeAsset(manifest.stylesheet, normalizedBase, normalizedBase).url.href
      : null;

  const [rawSources, cssText] = await Promise.all([
    fetchRuntimeModules([...initialRels], normalizedBase, fetchImpl),
    stylesheetUrl !== null ? fetchText(stylesheetUrl, fetchImpl) : Promise.resolve(null),
  ]);

  const dataUrlByRel = new Map<string, string>();
  for (const [rel, text] of rawSources) {
    const fileUrl = resolveRuntimeAsset(rel, normalizedBase, normalizedBase).url;
    const spans = findRelativeModuleSpecifiers(text);
    let rewritten = '';
    let cursor = 0;
    for (const span of spans) {
      const targetRel = resolveRuntimeAsset(span.specifier, fileUrl, normalizedBase).rel;
      const specifier = entrySpecifierByRel.get(targetRel) ?? chunkSpecifier(targetRel);
      rewritten += `${text.slice(cursor, span.start)}${span.quote}${specifier}${span.quote}`;
      cursor = span.end;
    }
    rewritten += text.slice(cursor);
    dataUrlByRel.set(rel, toBase64DataUrl(rewritten, 'text/javascript'));
  }

  const imports: Record<string, string> = {};
  for (const [name, path] of Object.entries(manifest.importMap.imports)) {
    if (!path || isDataUrl(path)) {
      imports[name] = path;
      continue;
    }
    const {rel} = resolveRuntimeAsset(path, normalizedBase, normalizedBase);
    imports[name] = dataUrlByRel.get(rel) ?? path;
  }
  for (const [rel, dataUrl] of dataUrlByRel) {
    if (!entrySpecifierByRel.has(rel)) {
      imports[chunkSpecifier(rel)] = dataUrl;
    }
  }

  const stylesheet = cssText !== null ? toBase64DataUrl(cssText, 'text/css') : manifest.stylesheet;

  return {
    ...manifest,
    importMap: {imports},
    stylesheet,
    preload: [],
    ...(manifest.chunks !== undefined ? {chunks: []} : {}),
  };
}

/**
 * Loads the runtime manifest once per resolved base URL and mode: either the configured manifest
 * or `manifest.json` fetched from the runtime directory. When `inlineDataUrls` is enabled (the
 * default for a relative `runtimeBaseUrl`), also fetches the runtime's modules and stylesheet on
 * the host page and converts them to `data:` URLs so the inner frame makes no cross-origin network
 * requests. Always returns a Promise (never throws synchronously).
 */
export function loadRuntime(options: LoadRuntimeOptions = {}): Promise<LoadedRuntime> {
  let baseUrl: URL;
  let configuredManifest: EmbeddedWebAppRuntimeManifest | undefined;
  let inlineDataUrls: boolean;
  let fetchImpl: typeof fetch;
  let key: string;
  try {
    fetchImpl = options.fetch ?? fetch;
    const configuredBaseUrl = currentConfig.runtimeBaseUrl ?? options.defaultBaseUrl;
    configuredManifest = currentConfig.manifest ?? options.manifest;
    baseUrl = resolveRuntimeBaseUrl({
      defaultBaseUrl: options.defaultBaseUrl,
      documentBase: options.documentBase,
    });
    inlineDataUrls =
      currentConfig.inlineDataUrls ??
      options.inlineDataUrls ??
      (configuredManifest === undefined && isRelativeUrl(configuredBaseUrl));
    key = `${baseUrl.href}|inline=${String(inlineDataUrls)}`;
  } catch (error) {
    return Promise.reject(error);
  }

  const cached = loadingCache.get(key);
  if (cached && cached.manifestRef === configuredManifest) {
    return cached.promise;
  }

  const manifestPromise = configuredManifest
    ? Promise.resolve(configuredManifest)
    : Promise.resolve()
        .then(() => fetchImpl(new URL('manifest.json', baseUrl).href))
        .then(async response => {
          if (!response.ok) {
            throw new Error(
              `Loading the embedded web app runtime manifest failed: HTTP ${response.status}`,
            );
          }
          const parsed: unknown = await response.json();
          if (!isRuntimeManifest(parsed)) {
            throw new Error(
              'Invalid embedded web app runtime manifest: missing or malformed fields.',
            );
          }
          return parsed;
        });

  const promise = manifestPromise.then(async manifest => {
    if (!inlineDataUrls) {
      return {manifest, baseUrl, inlineDataUrls: false};
    }
    const inlined = await inlineRuntimeAsDataUrls(manifest, baseUrl, {fetch: fetchImpl});
    return {manifest: inlined, baseUrl, inlineDataUrls: true};
  });

  const entry: CachedLoad = {manifestRef: configuredManifest, promise};
  loadingCache.set(key, entry);
  promise.catch(() => {
    if (loadingCache.get(key) === entry) {
      loadingCache.delete(key);
    }
  });
  return promise;
}
