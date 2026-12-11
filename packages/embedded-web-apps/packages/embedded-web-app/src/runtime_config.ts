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
  readonly specifier: string;
}

interface FetchedModule {
  readonly text: string;
  readonly spans: readonly SpecifierSpan[];
}

type ParenKind = 'for' | 'header' | 'other';

interface SpecifierScannerState {
  readonly source: string;
  readonly spans: SpecifierSpan[];
  readonly templateBraceStack: number[];
  readonly parenStack: ParenKind[];
  index: number;
  prevSignificant: string;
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
  'await',
  'yield',
  'else',
  'do',
  'default',
]);

const STATEMENT_HEADER_KEYWORDS: ReadonlySet<string> = new Set(['if', 'while', 'with']);

let currentConfig: Omit<EmbeddedWebAppConfig, 'sandbox'> = {};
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

/** Returns the current embedded web app configuration (excluding `sandbox`, managed via `@a2ui/sandbox`). */
export function getEmbeddedWebAppConfig(): Omit<EmbeddedWebAppConfig, 'sandbox'> {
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
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const documentBase =
    options.documentBase ?? (typeof document !== 'undefined' ? document.baseURI : undefined);
  if (documentBase !== undefined) {
    return new URL(normalizedBase, documentBase);
  }
  if (!isRelativeUrl(normalizedBase) && !normalizedBase.startsWith('//')) {
    return new URL(normalizedBase);
  }
  throw new Error('options.documentBase is required outside a browser document.');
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

function isWhitespace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\f' || ch === '\v';
}

function isLineTerminator(ch: string): boolean {
  return ch === '\n' || ch === '\r';
}

function skipLineComment(source: string, start: number): number {
  let index = start + 2;
  while (index < source.length && !isLineTerminator(source[index])) {
    index++;
  }
  return index;
}

function skipBlockComment(source: string, start: number): number {
  const close = source.indexOf('*/', start + 2);
  return close === -1 ? source.length : close + 2;
}

function skipWhitespaceAndComments(source: string, start: number): number {
  let index = start;
  while (index < source.length) {
    const ch = source[index];
    if (isWhitespace(ch)) {
      index++;
    } else if (ch === '/' && source[index + 1] === '/') {
      index = skipLineComment(source, index);
    } else if (ch === '/' && source[index + 1] === '*') {
      index = skipBlockComment(source, index);
    } else {
      break;
    }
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
      if (source[index + 1] === '\r' && source[index + 2] === '\n') {
        index += 3;
      } else if (isLineTerminator(source[index + 1])) {
        index += 2;
      } else if (index + 1 < source.length) {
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
    if (isLineTerminator(ch)) {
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
    if (isLineTerminator(ch)) {
      return null;
    }
    if (ch === '\\') {
      if (index + 1 >= source.length || isLineTerminator(source[index + 1])) {
        return null;
      }
      index += 2;
      continue;
    }
    if (ch === '[' || ch === ']') {
      inCharClass = ch === '[';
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

function scanTemplateSegment(state: SpecifierScannerState): void {
  const {source} = state;
  while (state.index < source.length) {
    const ch = source[state.index];
    if (ch === '\\') {
      state.index += source[state.index + 1] === '\r' && source[state.index + 2] === '\n' ? 3 : 2;
      continue;
    }
    if (ch === '`') {
      state.index++;
      state.prevSignificant = '`';
      return;
    }
    if (ch === '$' && source[state.index + 1] === '{') {
      state.index += 2;
      state.templateBraceStack.push(0);
      state.prevSignificant = '{';
      return;
    }
    state.index++;
  }
}

function scanSlashOrIncrement(state: SpecifierScannerState): boolean {
  const {source, index} = state;
  const ch = source[index];
  if (ch === '/' && (source[index + 1] === '/' || source[index + 1] === '*')) {
    state.index = skipWhitespaceAndComments(source, index);
    return true;
  }
  if (ch === '/' && REGEX_PREFIX_TOKENS.has(state.prevSignificant)) {
    const regexEnd = readRegexLiteral(source, index);
    if (regexEnd !== null) {
      state.index = regexEnd;
      state.prevSignificant = 'regex';
      return true;
    }
  }
  if ((ch === '+' || ch === '-') && source[index + 1] === ch) {
    state.prevSignificant = ch + ch;
    state.index += 2;
    return true;
  }
  return false;
}

function scanQuotedOrTemplate(state: SpecifierScannerState): boolean {
  const ch = state.source[state.index];
  if (ch === "'" || ch === '"') {
    const str = readQuotedString(state.source, state.index);
    state.index = str ? str.end : state.index + 1;
    state.prevSignificant = ch;
    return true;
  }
  if (ch === '`') {
    state.index++;
    scanTemplateSegment(state);
    return true;
  }
  return false;
}

function scanDelimiter(state: SpecifierScannerState): boolean {
  const ch = state.source[state.index];
  if (ch === '{' && state.templateBraceStack.length > 0) {
    state.templateBraceStack[state.templateBraceStack.length - 1]++;
    state.prevSignificant = ch;
    state.index++;
    return true;
  }
  if (ch === '}' && state.templateBraceStack.length > 0) {
    const depth = state.templateBraceStack[state.templateBraceStack.length - 1];
    state.index++;
    if (depth === 0) {
      state.templateBraceStack.pop();
      scanTemplateSegment(state);
    } else {
      state.templateBraceStack[state.templateBraceStack.length - 1] = depth - 1;
      state.prevSignificant = ch;
    }
    return true;
  }
  if (ch === '(') {
    const kind: ParenKind =
      state.prevSignificant === 'for' || state.prevSignificant === 'for-await'
        ? 'for'
        : state.prevSignificant === 'header-kw'
          ? 'header'
          : 'other';
    state.parenStack.push(kind);
    state.prevSignificant = ch;
    state.index++;
    return true;
  }
  if (ch === ')') {
    const kind = state.parenStack.pop() ?? 'other';
    state.prevSignificant = kind === 'other' ? ch : 'kw';
    state.index++;
    return true;
  }
  return false;
}

function classifyIdentifierToken(
  word: string,
  state: SpecifierScannerState,
  isMemberAccess: boolean,
): string {
  if (isMemberAccess) {
    return 'id';
  }
  if (word === 'await' && state.prevSignificant === 'for') {
    return 'for-await';
  }
  if (word === 'for') {
    return 'for';
  }
  if (STATEMENT_HEADER_KEYWORDS.has(word)) {
    return 'header-kw';
  }
  if (
    word === 'of' &&
    state.parenStack[state.parenStack.length - 1] === 'for' &&
    (state.prevSignificant === 'id' ||
      state.prevSignificant === '}' ||
      state.prevSignificant === ']')
  ) {
    return 'kw';
  }
  return REGEX_PREFIX_KEYWORDS.has(word) ? 'kw' : 'id';
}

function recordQuotedSpecifier(state: SpecifierScannerState, start: number): void {
  const str = readQuotedString(state.source, start);
  if (!str) {
    return;
  }
  if (RELATIVE_JS_PATH.test(str.value)) {
    state.spans.push({start, end: str.end, specifier: str.value});
  }
  state.index = str.end;
  state.prevSignificant = str.quote;
}

function scanDynamicImportSpecifier(state: SpecifierScannerState, openParenIndex: number): void {
  const afterParen = skipWhitespaceAndComments(state.source, openParenIndex + 1);
  const str = readQuotedString(state.source, afterParen);
  if (!str) {
    return;
  }
  const afterStr = skipWhitespaceAndComments(state.source, str.end);
  const nextCh = state.source[afterStr];
  if ((nextCh === ')' || nextCh === ',') && RELATIVE_JS_PATH.test(str.value)) {
    state.spans.push({start: afterParen, end: str.end, specifier: str.value});
    state.parenStack.push('other');
    state.index = str.end;
    state.prevSignificant = str.quote;
  }
}

function scanIdentifierAndImports(state: SpecifierScannerState): void {
  const {source} = state;
  const start = state.index;
  state.index++;
  while (state.index < source.length && isIdentPart(source.charCodeAt(state.index))) {
    state.index++;
  }
  const word = source.slice(start, state.index);
  const isMemberAccess = state.prevSignificant === '.';
  state.prevSignificant = classifyIdentifierToken(word, state, isMemberAccess);
  if (isMemberAccess || (word !== 'from' && word !== 'import')) {
    return;
  }
  const afterWord = skipWhitespaceAndComments(source, state.index);
  if (word === 'from') {
    recordQuotedSpecifier(state, afterWord);
  } else if (source[afterWord] === "'" || source[afterWord] === '"') {
    recordQuotedSpecifier(state, afterWord);
  } else if (source[afterWord] === '(') {
    scanDynamicImportSpecifier(state, afterWord);
  }
}

/**
 * Finds relative `.js`/`.mjs` module specifiers in `import ... from`, `export ... from`,
 * side-effect `import "..."`, and dynamic `import("...")` expressions while skipping comments,
 * regex literals, string literals, template text, and member accesses such as `loader.import(...)`.
 */
function findRelativeModuleSpecifiers(source: string): SpecifierSpan[] {
  const state: SpecifierScannerState = {
    source,
    spans: [],
    templateBraceStack: [],
    parenStack: [],
    index: 0,
    prevSignificant: '',
  };

  while (state.index < source.length) {
    const ch = source[state.index];
    if (isWhitespace(ch)) {
      state.index++;
      continue;
    }
    if (scanSlashOrIncrement(state) || scanQuotedOrTemplate(state) || scanDelimiter(state)) {
      continue;
    }
    if (isIdentStart(source.charCodeAt(state.index))) {
      scanIdentifierAndImports(state);
      continue;
    }
    state.prevSignificant = ch;
    state.index++;
  }

  return state.spans;
}

async function fetchText(url: string, baseUrl: URL, fetchImpl: typeof fetch): Promise<string> {
  const response = await fetchImpl(url);
  if (!response.ok) {
    throw new Error(
      `Loading the embedded web app runtime asset ${url} failed: HTTP ${response.status}`,
    );
  }
  if (response.url) {
    resolveRuntimeAsset(response.url, baseUrl, baseUrl);
  }
  return response.text();
}

async function fetchRuntimeModules(
  initialRels: readonly string[],
  baseUrl: URL,
  fetchImpl: typeof fetch,
): Promise<Map<string, FetchedModule>> {
  const modules = new Map<string, FetchedModule>();
  const pending = new Set<string>(initialRels);
  const enqueue = (path: string, parentUrl: URL) => {
    if (!path || isDataUrl(path)) {
      return;
    }
    const {rel} = resolveRuntimeAsset(path, parentUrl, baseUrl);
    if (!modules.has(rel)) {
      pending.add(rel);
    }
  };

  while (pending.size > 0) {
    const batch = [...pending];
    pending.clear();
    const texts = await Promise.all(
      batch.map(rel =>
        fetchText(resolveRuntimeAsset(rel, baseUrl, baseUrl).url.href, baseUrl, fetchImpl),
      ),
    );
    const scannedSpans = texts.map(text => findRelativeModuleSpecifiers(text));
    // Record all fetched files before scanning imports so mutual imports in the same batch are not
    // re-fetched.
    for (let i = 0; i < batch.length; i++) {
      modules.set(batch[i], {text: texts[i], spans: scannedSpans[i]});
    }
    for (let i = 0; i < batch.length; i++) {
      const fileUrl = resolveRuntimeAsset(batch[i], baseUrl, baseUrl).url;
      for (const span of scannedSpans[i]) {
        enqueue(span.specifier, fileUrl);
      }
    }
  }

  return modules;
}

function collectInitialRuntimeAssets(
  manifest: EmbeddedWebAppRuntimeManifest,
  normalizedBase: URL,
): {
  entrySpecifierByRel: Map<string, string>;
  initialRels: string[];
  stylesheetUrl: string | null;
} {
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
  return {entrySpecifierByRel, initialRels: [...initialRels], stylesheetUrl};
}

function rewriteModuleSpecifiers(
  text: string,
  spans: readonly SpecifierSpan[],
  fileUrl: URL,
  normalizedBase: URL,
  entrySpecifierByRel: ReadonlyMap<string, string>,
): string {
  let rewritten = '';
  let cursor = 0;
  for (const span of spans) {
    const targetRel = resolveRuntimeAsset(span.specifier, fileUrl, normalizedBase).rel;
    const specifier = entrySpecifierByRel.get(targetRel) ?? chunkSpecifier(targetRel);
    rewritten += `${text.slice(cursor, span.start)}${JSON.stringify(specifier)}`;
    cursor = span.end;
  }
  return rewritten + text.slice(cursor);
}

function buildInlinedImportMap(
  manifest: EmbeddedWebAppRuntimeManifest,
  normalizedBase: URL,
  entrySpecifierByRel: ReadonlyMap<string, string>,
  dataUrlByRel: ReadonlyMap<string, string>,
): Record<string, string> {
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
  return imports;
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
  const {entrySpecifierByRel, initialRels, stylesheetUrl} = collectInitialRuntimeAssets(
    manifest,
    normalizedBase,
  );

  const [fetchedModules, cssText] = await Promise.all([
    fetchRuntimeModules(initialRels, normalizedBase, fetchImpl),
    stylesheetUrl !== null
      ? fetchText(stylesheetUrl, normalizedBase, fetchImpl)
      : Promise.resolve(null),
  ]);

  const dataUrlByRel = new Map<string, string>();
  for (const [rel, {text, spans}] of fetchedModules) {
    const fileUrl = resolveRuntimeAsset(rel, normalizedBase, normalizedBase).url;
    const rewritten = rewriteModuleSpecifiers(
      text,
      spans,
      fileUrl,
      normalizedBase,
      entrySpecifierByRel,
    );
    dataUrlByRel.set(rel, toBase64DataUrl(rewritten, 'text/javascript'));
  }

  const imports = buildInlinedImportMap(
    manifest,
    normalizedBase,
    entrySpecifierByRel,
    dataUrlByRel,
  );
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
