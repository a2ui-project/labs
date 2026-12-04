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
 * Static facts about a ReactApp source, read with a lightweight TSX lexical scan.
 *
 * The checks, the transformer (which fills in missing allowlists) and evals all
 * read sources through {@link reactAppSourceFacts}, so they agree on what an
 * app reads, writes, calls and imports.
 */

import {BINDINGS_MODULE, bindingNames} from '@a2ui-labs/app-bridge/client';

/** The styled components of the `a2ui` module. */
export const PRIMITIVES = ['Card', 'Button', 'Text', 'Slider', 'Stack', 'VegaChart'] as const;

/** The values the `a2ui` module exports. None of them is a catalog function. */
export const A2UI_MODULE_EXPORTS = [
  'useData',
  'getData',
  'setData',
  'subscribe',
  'callFunction',
  'useFunction',
  'dispatchAction',
  'theme',
  'useTheme',
  ...PRIMITIVES,
] as const;

const PRIMITIVE_SET: ReadonlySet<string> = new Set(PRIMITIVES);
export const A2UI_MODULE_EXPORT_SET: ReadonlySet<string> = new Set(A2UI_MODULE_EXPORTS);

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
  '=>',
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

const QUOTE_PREFIX_KEYWORDS: ReadonlySet<string> = new Set([
  ...REGEX_PREFIX_KEYWORDS,
  'from',
  'import',
  'export',
  'as',
  'extends',
]);

const PATH_CALL_NAME_RE = /(?<![\w$.])(useData|getData|setData|subscribe)(?![\w$])/g;
const FUNCTION_CALL_NAME_RE = /(?<![\w$.])(callFunction|useFunction)(?![\w$])/g;
const ACTION_CALL_NAME_RE = /(?<![\w$.])(dispatchAction)(?![\w$])/g;
const SETTER_DECL_RE = /\[\s*[\w$]*\s*,\s*([\w$]+)\s*\]\s*=\s*useData(?![\w$])/g;
const FIRST_LITERAL_ARG_RE = /\s*(?<q>['"`])(?<text>(?:\\.|(?!\k<q>)[^\\\n])*)\k<q>\s*[,)]/y;

const NAMED_IMPORT_RE =
  /(?<![\w$.])import\s+(?:type\s+)?(?:([\w$]+)\s*,\s*)?\{([^}]*)\}\s*from\s*(['"])([^'"\n]+)\3/g;
const DEFAULT_IMPORT_RE = /(?<![\w$.])import\s+(?:type\s+)?([\w$]+)\s+from\s*(['"])([^'"\n]+)\2/g;
const NAMESPACE_IMPORT_RE =
  /(?<![\w$.])import\s+(?:([\w$]+)\s*,\s*)?\*\s*as\s+([\w$]+)\s*from\s*(['"])([^'"\n]+)\3/g;
const MODULE_SPECIFIER_RE =
  /(?<![\w$.])(?:import|export)\b(?:[^;'"`]*?\bfrom)?\s*(['"])([^'"\n]+)\1/g;

const HEX_COLOR_RE = /['"`]\s*#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g;
const RGB_COLOR_RE = /['"`]\s*(?:rgb|rgba|hsl|hsla)\(/g;
const HOOK_NAME_RE = /(?<![\w$.])(use[A-Z][\w$]*)(?![\w$])/g;
const CALLBACK_HOOK_NAME_RE =
  /(?<![\w$.])(useEffect|useLayoutEffect|useInsertionEffect|useMemo|useCallback)(?![\w$])/g;
const HANDLER_RE = /(?<![\w$.-])(on[A-Z][\w$]*)\s*=\s*\{/g;
const LOOP_CALLBACK_RE = /\.(map|forEach|filter|reduce|some|every|find|flatMap)\s*\(/g;
const THEME_USE_RE = /(?<![\w$])(?:theme\s*\.|useTheme\s*\()/;

const FORBIDDEN_APIS: ReadonlyArray<readonly [name: string, pattern: RegExp]> = [
  ['fetch', /(?<![\w$.])fetch\s*\(|(?<![\w$.])(?:window|self|globalThis)\s*\.\s*fetch\b/],
  ['XMLHttpRequest', /(?<![\w$])XMLHttpRequest\b/],
  ['WebSocket', /(?<![\w$])WebSocket\b/],
  ['EventSource', /(?<![\w$])EventSource\b/],
  ['navigator.sendBeacon', /\bnavigator\s*\.\s*sendBeacon\b/],
  [
    'location navigation',
    /(?:(?<![\w$.])(?:window|self|globalThis|document)\s*\.\s*location\s*(?:\.\s*href\s*)?=(?!=)|(?<![\w$.])location\s*\.\s*href\s*=(?!=)|(?<![\w$.])(?:(?:window|self|globalThis|document)\s*\.\s*)?location\s*\.\s*(?:assign|replace|reload)\s*\()/,
  ],
  ['window.open', /(?<![\w$.])(?:window|self|globalThis)\s*\.\s*open\s*\(/],
];

/**
 * What one ReactApp source reads, writes, calls and uses.
 *
 * Comments are ignored. Only string literals count as paths and names; a call
 * whose first argument is built at runtime sets the matching `dynamic*` flag
 * instead.
 */
export interface ReactAppSourceFacts {
  /** Paths passed to `useData`, `getData` or `subscribe`. */
  readonly readPaths: ReadonlySet<string>;
  /** Paths passed to `setData`, plus `useData` paths whose setter the app calls. */
  readonly writtenPaths: ReadonlySet<string>;
  /** Whether a data call takes a path built at runtime. */
  readonly dynamicPaths: boolean;
  /** Names passed to `callFunction` or `useFunction`, plus called `a2ui:bindings` imports. */
  readonly functions: ReadonlySet<string>;
  /** Names imported from `a2ui:bindings`, or used on a namespace or default import of it. */
  readonly boundFunctions: ReadonlySet<string>;
  /** Whether a function call takes a computed name. */
  readonly dynamicFunctions: boolean;
  /** Names passed to `dispatchAction`. */
  readonly actions: ReadonlySet<string>;
  /** Whether `dispatchAction` takes a computed name. */
  readonly dynamicActions: boolean;
  /** Names imported from `a2ui`. */
  readonly a2uiImports: ReadonlySet<string>;
  /** Browser APIs the frame blocks that the app uses, such as `fetch`, in source order. */
  readonly forbiddenApis: readonly string[];
  /** `[hook, where]` for each hook called inside an effect/memo callback, handler, or loop callback. */
  readonly misplacedHooks: readonly (readonly [hook: string, where: string])[];
  /** Whether the source uses `var(--a2ui-*)`. */
  readonly usesCssVars: boolean;
  /** Whether the source reads `theme` or calls `useTheme`. */
  readonly usesTheme: boolean;
  /** Number of color literals (hex, `rgb()`, `hsl()`). */
  readonly hardCodedColors: number;
  /** Every path the app reads or writes. */
  readonly paths: ReadonlySet<string>;
  /** Every function the app calls, by name or through the bindings. */
  readonly calledFunctions: ReadonlySet<string>;
  /** The styled `a2ui` components the app imports. */
  readonly primitives: ReadonlySet<string>;
  /** Whether the app takes its look from the theme rather than literals. */
  readonly themed: boolean;
}

/** Single-pass lexical scan and static facts for one ReactApp source string. */
export interface ReactAppSourceAnalysis {
  readonly code: string;
  readonly masked: string;
  readonly facts: ReactAppSourceFacts;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isIdentStart(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95 || code === 36;
}

function isIdentPart(code: number): boolean {
  return isIdentStart(code) || (code >= 48 && code <= 57);
}

function isAsciiLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function blankPreservingNewlines(text: string): string {
  return text.replace(/[^\r\n]/g, ' ');
}

function readLineCommentEnd(source: string, start: number): number {
  let i = start + 2;
  while (i < source.length && source[i] !== '\n' && source[i] !== '\r') {
    i++;
  }
  return i;
}

function readBlockCommentEnd(source: string, start: number): number {
  const close = source.indexOf('*/', start + 2);
  return close === -1 ? source.length : close + 2;
}

function readQuotedStringEnd(source: string, start: number): number {
  const quote = source[start];
  for (let i = start + 1; i < source.length; i++) {
    const ch = source[i];
    if (ch === '\\') {
      if (i + 1 >= source.length || source[i + 1] === '\n' || source[i + 1] === '\r') {
        return -1;
      }
      i++;
      continue;
    }
    if (ch === quote) {
      return i + 1;
    }
    if (ch === '\n' || ch === '\r') {
      return -1;
    }
  }
  return -1;
}

function readRegexLiteral(source: string, start: number): {closeSlash: number; end: number} | null {
  if (source[start] !== '/') {
    return null;
  }
  let i = start + 1;
  let inCharClass = false;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '\n' || ch === '\r') {
      return null;
    }
    if (ch === '\\') {
      if (i + 1 >= source.length || source[i + 1] === '\n' || source[i + 1] === '\r') {
        return null;
      }
      i += 2;
      continue;
    }
    if (ch === '[' && !inCharClass) {
      inCharClass = true;
    } else if (ch === ']' && inCharClass) {
      inCharClass = false;
    } else if (ch === '/' && !inCharClass) {
      const closeSlash = i;
      i++;
      while (i < source.length && isAsciiLetter(source.charCodeAt(i))) {
        i++;
      }
      return {closeSlash, end: i};
    }
    i++;
  }
  return null;
}

function classifyIdentifier(word: string, prevSignificant: string): string {
  if (prevSignificant === '.') {
    return 'id';
  }
  if (word === 'await' && prevSignificant === 'for') {
    return 'header-kw';
  }
  if (word === 'for') {
    return 'for';
  }
  if (STATEMENT_HEADER_KEYWORDS.has(word)) {
    return 'header-kw';
  }
  return REGEX_PREFIX_KEYWORDS.has(word) ? 'kw' : 'id';
}

interface ScanState {
  readonly source: string;
  index: number;
  code: string;
  masked: string;
  prevSignificant: string;
  lastIdentWord: string;
  lastIdentEnd: number;
  readonly templateBraceStack: number[];
  readonly parenStack: boolean[];
}

function emitVerbatim(state: ScanState, text: string): void {
  state.code += text;
  state.masked += text;
}

function scanTemplateSegment(state: ScanState): void {
  const {source} = state;
  while (state.index < source.length) {
    const ch = source[state.index];
    if (ch === '\\') {
      const len = state.index + 1 < source.length ? 2 : 1;
      const chunk = source.slice(state.index, state.index + len);
      state.code += chunk;
      state.masked += blankPreservingNewlines(chunk);
      state.index += len;
      continue;
    }
    if (ch === '`') {
      emitVerbatim(state, '`');
      state.index++;
      state.prevSignificant = '`';
      return;
    }
    if (ch === '$' && source[state.index + 1] === '{') {
      emitVerbatim(state, '${');
      state.index += 2;
      state.templateBraceStack.push(0);
      state.prevSignificant = '{';
      return;
    }
    state.code += ch;
    state.masked += ch === '\n' || ch === '\r' ? ch : ' ';
    state.index++;
  }
}

function tryScanSlash(state: ScanState): boolean {
  const {source, index} = state;
  const next = source[index + 1];
  if (next === '/' || next === '*') {
    const end =
      next === '/' ? readLineCommentEnd(source, index) : readBlockCommentEnd(source, index);
    const blanked = blankPreservingNewlines(source.slice(index, end));
    emitVerbatim(state, blanked);
    state.index = end;
    return true;
  }
  if (REGEX_PREFIX_TOKENS.has(state.prevSignificant)) {
    const regex = readRegexLiteral(source, index);
    if (regex !== null) {
      const raw = source.slice(index, regex.end);
      const body = source.slice(index + 1, regex.closeSlash);
      const tail = source.slice(regex.closeSlash, regex.end);
      state.code += raw;
      state.masked += `/${blankPreservingNewlines(body)}${tail}`;
      state.index = regex.end;
      state.prevSignificant = 'regex';
      return true;
    }
  }
  return false;
}

function tryScanQuote(state: ScanState): boolean {
  const {source, index} = state;
  const ch = source[index];
  if (
    ch === "'" &&
    index > 0 &&
    isIdentPart(source.charCodeAt(index - 1)) &&
    !(state.lastIdentEnd === index && QUOTE_PREFIX_KEYWORDS.has(state.lastIdentWord))
  ) {
    return false;
  }
  const end = readQuotedStringEnd(source, index);
  if (end === -1) {
    return false;
  }
  const raw = source.slice(index, end);
  state.code += raw;
  state.masked += `${ch}${' '.repeat(end - index - 2)}${ch}`;
  state.index = end;
  state.prevSignificant = ch;
  return true;
}

function scanTemplateBrace(state: ScanState, ch: '{' | '}'): void {
  const stack = state.templateBraceStack;
  emitVerbatim(state, ch);
  state.index++;
  if (ch === '{') {
    stack[stack.length - 1]++;
    state.prevSignificant = ch;
    return;
  }
  const depth = stack[stack.length - 1];
  if (depth === 0) {
    stack.pop();
    scanTemplateSegment(state);
  } else {
    stack[stack.length - 1] = depth - 1;
    state.prevSignificant = ch;
  }
}

function scanPunctuator(state: ScanState, ch: string): void {
  const {source, index} = state;
  if (ch === '=' && source[index + 1] === '>') {
    emitVerbatim(state, '=>');
    state.index += 2;
    state.prevSignificant = '=>';
    return;
  }
  if ((ch === '+' || ch === '-') && source[index + 1] === ch) {
    emitVerbatim(state, ch + ch);
    state.index += 2;
    state.prevSignificant = ch + ch;
    return;
  }
  if (ch === '(') {
    state.parenStack.push(state.prevSignificant === 'header-kw' || state.prevSignificant === 'for');
    emitVerbatim(state, ch);
    state.index++;
    state.prevSignificant = ch;
    return;
  }
  if (ch === ')') {
    const isHeader = state.parenStack.pop() ?? false;
    emitVerbatim(state, ch);
    state.index++;
    state.prevSignificant = isHeader ? 'kw' : ch;
    return;
  }
  emitVerbatim(state, ch);
  state.index++;
  state.prevSignificant = ch;
}

/**
 * Single-pass offset-preserving lexical scan of TSX source.
 *
 * `code` has comments replaced with spaces while keeping strings, templates, and
 * RegExp literals intact. `masked` additionally blanks string, template-text,
 * and RegExp bodies while keeping `${...}` expressions intact.
 */
export function scanSource(source: string): {readonly code: string; readonly masked: string} {
  const state: ScanState = {
    source,
    index: 0,
    code: '',
    masked: '',
    prevSignificant: '',
    lastIdentWord: '',
    lastIdentEnd: -1,
    templateBraceStack: [],
    parenStack: [],
  };

  while (state.index < source.length) {
    const ch = source[state.index];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\f' || ch === '\v') {
      emitVerbatim(state, ch);
      state.index++;
      continue;
    }
    if (ch === '/' && tryScanSlash(state)) {
      continue;
    }
    if ((ch === "'" || ch === '"') && tryScanQuote(state)) {
      continue;
    }
    if (ch === '`') {
      emitVerbatim(state, '`');
      state.index++;
      scanTemplateSegment(state);
      continue;
    }
    if ((ch === '{' || ch === '}') && state.templateBraceStack.length > 0) {
      scanTemplateBrace(state, ch);
      continue;
    }
    if (isIdentStart(source.charCodeAt(state.index))) {
      const start = state.index;
      state.index++;
      while (state.index < source.length && isIdentPart(source.charCodeAt(state.index))) {
        state.index++;
      }
      const word = source.slice(start, state.index);
      emitVerbatim(state, word);
      state.prevSignificant = classifyIdentifier(word, state.prevSignificant);
      state.lastIdentWord = word;
      state.lastIdentEnd = state.index;
      continue;
    }
    scanPunctuator(state, ch);
  }

  return {code: state.code, masked: state.masked};
}

/** Replaces the comments in TypeScript source with spaces, keeping strings and RegExp literals. */
export function stripComments(source: string): string {
  return scanSource(source).code;
}

/**
 * Blanks the contents of string, template-text, and RegExp literals while
 * preserving character offsets, line breaks, and `${...}` template expressions.
 */
export function maskStrings(code: string): string {
  return scanSource(code).masked;
}

/**
 * Yields matches of `pattern` that start outside string literals.
 *
 * `masked` must be `maskStrings(code)` (which preserves character offsets).
 * Matching positions are found in `masked` and re-executed sticky against
 * `code` so captured string-literal arguments keep their original contents.
 */
export function* matchOutsideStrings(
  pattern: RegExp,
  code: string,
  masked: string,
): Generator<RegExpExecArray> {
  const sticky = new RegExp(pattern.source, `${pattern.flags.replace(/[gy]/g, '')}y`);
  for (const match of masked.matchAll(pattern)) {
    sticky.lastIndex = match.index;
    const raw = sticky.exec(code);
    if (raw !== null) {
      yield raw;
    }
  }
}

function skipWhitespace(text: string, index: number): number {
  let i = index;
  while (i < text.length && /\s/.test(text[i])) {
    i++;
  }
  return i;
}

/**
 * Skips a balanced `<...>` TypeScript type argument list starting at `index` in `masked`.
 * Returns the index immediately after the closing `>`, or `-1` if unbalanced.
 */
function skipTypeArguments(masked: string, index: number): number {
  if (masked[index] !== '<') {
    return index;
  }
  let angleDepth = 0;
  let braceDepth = 0;
  let parenDepth = 0;
  for (let i = index; i < masked.length; i++) {
    const ch = masked[i];
    if (ch === '{') {
      braceDepth++;
    } else if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
    } else if (ch === '(') {
      parenDepth++;
    } else if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
    } else if (ch === '<') {
      angleDepth++;
    } else if (ch === '>' && masked[i - 1] !== '=') {
      angleDepth--;
      if (angleDepth === 0) {
        return i + 1;
      }
    } else if (ch === ';' && braceDepth === 0 && parenDepth === 0) {
      return -1;
    }
  }
  return -1;
}

function findCallOpenParen(masked: string, start: number): number {
  let i = skipWhitespace(masked, start);
  if (masked[i] === '<') {
    i = skipTypeArguments(masked, i);
    if (i === -1) {
      return -1;
    }
    i = skipWhitespace(masked, i);
  }
  return masked[i] === '(' ? i : -1;
}

/** The first argument of a matched call, when it is a plain string literal. */
function extractLiteral(match: RegExpMatchArray): string | null {
  const quote = match.groups?.['q'];
  const text = match.groups?.['text'];
  if (quote === undefined || text === undefined || (quote === '`' && text.includes('${'))) {
    return null;
  }
  return text;
}

function readFirstLiteralArg(code: string, openParen: number): string | null {
  FIRST_LITERAL_ARG_RE.lastIndex = openParen + 1;
  const match = FIRST_LITERAL_ARG_RE.exec(code);
  return match === null ? null : extractLiteral(match);
}

function* iterCallFirstArgs(
  namePattern: RegExp,
  code: string,
  masked: string,
): Generator<readonly [name: string, arg: string | null]> {
  for (const match of masked.matchAll(namePattern)) {
    const openParen = findCallOpenParen(masked, match.index + match[0].length);
    if (openParen !== -1) {
      yield [match[1], readFirstLiteralArg(code, openParen)];
    }
  }
}

/** The index just past the bracket that closes the one at `openIndex`. */
function spanEnd(code: string, openIndex: number): number {
  const pairs: Readonly<Record<string, string>> = {'(': ')', '{': '}', '[': ']'};
  const stack: string[] = [];
  for (let index = openIndex; index < code.length; index++) {
    const char = code[index];
    if (Object.hasOwn(pairs, char)) {
      stack.push(pairs[char]);
    } else if (stack.length > 0 && char === stack[stack.length - 1]) {
      stack.pop();
      if (stack.length === 0) {
        return index + 1;
      }
    }
  }
  return code.length;
}

function collectHookScopes(
  masked: string,
): Array<readonly [start: number, end: number, where: string]> {
  const scopes: Array<readonly [start: number, end: number, where: string]> = [];
  for (const match of masked.matchAll(CALLBACK_HOOK_NAME_RE)) {
    const openParen = findCallOpenParen(masked, match.index + match[0].length);
    if (openParen !== -1) {
      scopes.push([openParen + 1, spanEnd(masked, openParen), `a \`${match[1]}\` callback`]);
    }
  }
  for (const match of masked.matchAll(HANDLER_RE)) {
    const start = match.index + match[0].length;
    scopes.push([start, spanEnd(masked, start - 1), `the \`${match[1]}\` handler`]);
  }
  for (const match of masked.matchAll(LOOP_CALLBACK_RE)) {
    const start = match.index + match[0].length;
    scopes.push([start, spanEnd(masked, start - 1), `a \`.${match[1]}\` callback`]);
  }
  return scopes;
}

function findMisplacedHooks(masked: string): Array<readonly [string, string]> {
  const found: Array<readonly [string, string]> = [];
  const seen = new Set<string>();
  const hookRe = new RegExp(HOOK_NAME_RE.source, 'g');
  for (const [start, end, where] of collectHookScopes(masked)) {
    hookRe.lastIndex = start;
    let hookMatch = hookRe.exec(masked);
    while (hookMatch !== null) {
      if (hookMatch.index >= end) {
        break;
      }
      const openParen = findCallOpenParen(masked, hookMatch.index + hookMatch[0].length);
      if (openParen !== -1 && openParen < end) {
        const key = `${hookMatch[1]}\0${where}`;
        if (!seen.has(key)) {
          seen.add(key);
          found.push(Object.freeze([hookMatch[1], where] as const));
        }
      }
      hookMatch = hookRe.exec(masked);
    }
  }
  return found;
}

function restoreBindingsSpecifiers(code: string, masked: string): string {
  const parts: string[] = [];
  let cursor = 0;
  for (const match of matchOutsideStrings(MODULE_SPECIFIER_RE, code, masked)) {
    if (match[2] !== BINDINGS_MODULE) {
      continue;
    }
    const start = match.index;
    const end = start + match[0].length;
    parts.push(masked.slice(cursor, start), code.slice(start, end));
    cursor = end;
  }
  if (cursor === 0) {
    return masked;
  }
  parts.push(masked.slice(cursor));
  return parts.join('');
}

function extractPaths(
  code: string,
  masked: string,
): {read: Set<string>; written: Set<string>; dynamicPaths: boolean} {
  const read = new Set<string>();
  const written = new Set<string>();
  let dynamicPaths = false;
  for (const [kind, path] of iterCallFirstArgs(PATH_CALL_NAME_RE, code, masked)) {
    if (path === null) {
      dynamicPaths = true;
    } else if (kind === 'setData') {
      written.add(path);
    } else {
      read.add(path);
    }
  }
  // `const [x, setX] = useData("/p", ...)` followed by a call of `setX(...)`.
  for (const match of masked.matchAll(SETTER_DECL_RE)) {
    const openParen = findCallOpenParen(masked, match.index + match[0].length);
    if (openParen === -1) {
      continue;
    }
    const path = readFirstLiteralArg(code, openParen);
    const setter = match[1];
    const afterMatch = masked.slice(openParen + 1);
    if (
      path !== null &&
      new RegExp(String.raw`(?<![\w$.])${escapeRegExp(setter)}\s*\(`).test(afterMatch)
    ) {
      written.add(path);
    }
  }
  return {read, written, dynamicPaths};
}

function extractImports(
  code: string,
  masked: string,
): {a2uiImports: Set<string>; bound: Set<string>; calledBound: Set<string>} {
  const a2uiImports = new Set<string>();
  const bound = new Set<string>(bindingNames(restoreBindingsSpecifiers(code, masked)));
  const calledBound = new Set<string>();
  const bindingObjects = new Set<string>();

  for (const match of matchOutsideStrings(NAMED_IMPORT_RE, code, masked)) {
    const defaultLocal = match[1];
    const mod = match[4];
    if (mod !== 'a2ui' && mod !== BINDINGS_MODULE) {
      continue;
    }
    if (mod === BINDINGS_MODULE && defaultLocal) {
      bindingObjects.add(defaultLocal);
    }
    const afterImport = masked.slice(match.index + match[0].length);
    for (const part of match[2].split(',')) {
      const raw = part.trim().replace(/^type\s+/, '');
      const [imported = '', alias = ''] = raw.split(/\s+as\s+/);
      const name = imported.trim();
      const local = (alias || imported).trim();
      if (!name) {
        continue;
      }
      if (mod === 'a2ui') {
        a2uiImports.add(name);
      } else if (name === 'default') {
        if (alias.trim()) {
          bindingObjects.add(alias.trim());
        }
      } else if (
        bound.has(name) &&
        new RegExp(String.raw`(?<![\w$.])${escapeRegExp(local)}\s*\(`).test(afterImport)
      ) {
        calledBound.add(name);
      }
    }
  }

  for (const match of matchOutsideStrings(DEFAULT_IMPORT_RE, code, masked)) {
    if (match[3] === BINDINGS_MODULE) {
      bindingObjects.add(match[1]);
    }
  }

  for (const match of matchOutsideStrings(NAMESPACE_IMPORT_RE, code, masked)) {
    if (match[4] !== BINDINGS_MODULE) {
      continue;
    }
    if (match[1]) {
      bindingObjects.add(match[1]);
    }
    bindingObjects.add(match[2]);
  }

  for (const object of bindingObjects) {
    const memberRe = new RegExp(
      String.raw`(?<![\w$.])${escapeRegExp(object)}\s*\??\.\s*([\w$]+)`,
      'g',
    );
    for (const memberMatch of masked.matchAll(memberRe)) {
      if (bound.has(memberMatch[1])) {
        calledBound.add(memberMatch[1]);
      }
    }
  }

  return {a2uiImports, bound, calledBound};
}

function emptyFacts(): ReactAppSourceFacts {
  return Object.freeze({
    readPaths: new Set<string>(),
    writtenPaths: new Set<string>(),
    dynamicPaths: false,
    functions: new Set<string>(),
    boundFunctions: new Set<string>(),
    dynamicFunctions: false,
    actions: new Set<string>(),
    dynamicActions: false,
    a2uiImports: new Set<string>(),
    forbiddenApis: Object.freeze([]),
    misplacedHooks: Object.freeze([]),
    usesCssVars: false,
    usesTheme: false,
    hardCodedColors: 0,
    paths: new Set<string>(),
    calledFunctions: new Set<string>(),
    primitives: new Set<string>(),
    themed: false,
  });
}

/**
 * Runs a single lexical scan and extracts {@link ReactAppSourceFacts} from TSX source.
 *
 * Internal callers such as {@link checkReactApp} and {@link ReactAppTransformer}
 * share this to avoid re-scanning comments and strings multiple times per component.
 */
export function analyzeReactAppSource(source: string): ReactAppSourceAnalysis {
  const {code, masked} = scanSource(source);
  const {read, written, dynamicPaths} = extractPaths(code, masked);
  const fnNames = [...iterCallFirstArgs(FUNCTION_CALL_NAME_RE, code, masked)].map(
    ([, name]) => name,
  );
  const actionNames = [...iterCallFirstArgs(ACTION_CALL_NAME_RE, code, masked)].map(
    ([, name]) => name,
  );
  const {a2uiImports, bound, calledBound} = extractImports(code, masked);
  const functions = new Set<string>([
    ...fnNames.filter((name): name is string => name !== null),
    ...calledBound,
  ]);
  const actions = new Set<string>(actionNames.filter((name): name is string => name !== null));
  const paths = new Set<string>([...read, ...written]);
  const calledFunctions = new Set<string>([...functions, ...bound]);
  const primitives = new Set<string>([...a2uiImports].filter(name => PRIMITIVE_SET.has(name)));
  const usesCssVars = code.includes('var(--a2ui-');
  const usesTheme = THEME_USE_RE.test(masked);
  const hardCodedColors =
    (code.match(HEX_COLOR_RE)?.length ?? 0) + (code.match(RGB_COLOR_RE)?.length ?? 0);

  const facts: ReactAppSourceFacts = Object.freeze({
    readPaths: read,
    writtenPaths: written,
    dynamicPaths,
    functions,
    boundFunctions: bound,
    dynamicFunctions: fnNames.includes(null),
    actions,
    dynamicActions: actionNames.includes(null),
    a2uiImports,
    forbiddenApis: Object.freeze(
      FORBIDDEN_APIS.filter(([, pattern]) => pattern.test(masked)).map(([name]) => name),
    ),
    misplacedHooks: Object.freeze(findMisplacedHooks(masked)),
    usesCssVars,
    usesTheme,
    hardCodedColors,
    paths,
    calledFunctions,
    primitives,
    themed: primitives.size > 0 || usesCssVars || usesTheme,
  });
  return {code, masked, facts};
}

/**
 * Reads the {@link ReactAppSourceFacts} of one ReactApp source.
 *
 * A source that is not a string gives empty facts.
 */
export function reactAppSourceFacts(source: unknown): ReactAppSourceFacts {
  if (typeof source !== 'string') {
    return emptyFacts();
  }
  return analyzeReactAppSource(source).facts;
}
