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
 * The `a2ui:bindings` module: typed wrappers over `callFunction`, one per catalog function.
 *
 * The agent generates the module's declarations from its catalogs and puts them in the prompt.
 * The implementation is the same for every function, so the frame builds it here from the names
 * the app imports, and nothing extra travels with the app.
 */

import reservedWords from './reserved_words.json' with {type: 'json'};

/** The module name apps import typed functions from. */
export const BINDINGS_MODULE = 'a2ui:bindings';

const RESERVED: ReadonlySet<string> = new Set(reservedWords.words);
const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const IDENT_TOKEN = /[\p{ID_Start}$_][\p{ID_Continue}$]*/uy;
const NUMBER_TOKEN = /[0-9]+(?:\.[0-9]+)?/y;
const REGEX_PREFIX_KEYWORDS: ReadonlySet<string> = new Set([
  'return',
  'case',
  'throw',
  'typeof',
  'void',
  'delete',
  'in',
  'instanceof',
  'new',
  'of',
  'yield',
  'await',
  'else',
  'do',
]);
const CLAUSE_PUNCT: ReadonlySet<string> = new Set([',', '*', '{', '}']);
const CONTROL_HEADER_KEYWORDS: ReadonlySet<string> = new Set(['if', 'while', 'for', 'with']);

type TokenKind = 'ident' | 'string' | 'punct' | 'other';

interface Token {
  readonly kind: TokenKind;
  readonly text: string;
  readonly start: number;
  readonly end: number;
  readonly controlClose?: boolean;
}

interface BindingsStatement {
  readonly keyword: 'import' | 'export';
  readonly clauseTokens: readonly Token[];
  readonly specifier: Token;
  readonly nextIndex: number;
}

function quoteSpecifier(url: string, quote: string): string {
  const json = JSON.stringify(url);
  if (quote === "'") {
    return `'${json.slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'")}'`;
  }
  return json;
}

/** Whether `name` can be exported by the bindings module: an ASCII identifier, not reserved. */
export function isBindingName(name: string): boolean {
  return IDENTIFIER.test(name) && !RESERVED.has(name);
}

function skipWhitespaceAndComments(code: string, start: number): number {
  let pos = start;
  while (pos < code.length) {
    const ch = code[pos];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v') {
      pos++;
    } else if (ch === '/' && code[pos + 1] === '/') {
      const nl = code.indexOf('\n', pos + 2);
      pos = nl === -1 ? code.length : nl + 1;
    } else if (ch === '/' && code[pos + 1] === '*') {
      const end = code.indexOf('*/', pos + 2);
      pos = end === -1 ? code.length : end + 2;
    } else {
      break;
    }
  }
  return pos;
}

function scanQuotedEnd(code: string, start: number, quote: string): number {
  let pos = start + 1;
  while (pos < code.length) {
    const ch = code[pos];
    if (ch === '\\') {
      pos += 2;
    } else if (ch === quote) {
      return pos + 1;
    } else if (ch === '\n' || ch === '\r') {
      return pos;
    } else {
      pos++;
    }
  }
  return code.length;
}

function scanTemplateChunk(code: string, start: number): {end: number; interpolated: boolean} {
  let pos = start;
  while (pos < code.length) {
    const ch = code[pos];
    if (ch === '\\') {
      pos += 2;
    } else if (ch === '`') {
      return {end: pos + 1, interpolated: false};
    } else if (ch === '$' && code[pos + 1] === '{') {
      return {end: pos + 2, interpolated: true};
    } else {
      pos++;
    }
  }
  return {end: code.length, interpolated: false};
}

function scanRegexEnd(code: string, start: number): number {
  let pos = start + 1;
  let inClass = false;
  while (pos < code.length) {
    const ch = code[pos];
    if (ch === '\\') {
      pos += 2;
    } else if (ch === '\n' || ch === '\r') {
      return -1;
    } else if (ch === '[') {
      inClass = true;
      pos++;
    } else if (ch === ']') {
      inClass = false;
      pos++;
    } else if (ch === '/' && !inClass) {
      pos++;
      while (pos < code.length && /[a-z]/i.test(code[pos])) {
        pos++;
      }
      return pos;
    } else {
      pos++;
    }
  }
  return -1;
}

function canStartRegex(prev: Token | undefined, prevPrev: Token | undefined): boolean {
  if (!prev) {
    return true;
  }
  if (prev.kind === 'punct') {
    if (prev.text === ')') {
      return prev.controlClose === true;
    }
    return prev.text !== ']' && prev.text !== '++' && prev.text !== '--';
  }
  return (
    prev.kind === 'ident' && !isPropertyAccess(prevPrev) && REGEX_PREFIX_KEYWORDS.has(prev.text)
  );
}

function scanWordOrPunct(
  code: string,
  pos: number,
  prev: Token | undefined,
  prevPrev: Token | undefined,
): Token {
  const ch = code[pos];
  if (ch === '"' || ch === "'") {
    const end = scanQuotedEnd(code, pos, ch);
    return {kind: 'string', text: code.slice(pos, end), start: pos, end};
  }
  if (ch === '/' && canStartRegex(prev, prevPrev)) {
    const end = scanRegexEnd(code, pos);
    if (end !== -1) {
      return {kind: 'other', text: '', start: pos, end};
    }
  }
  if ((ch === '+' || ch === '-') && code[pos + 1] === ch) {
    return {kind: 'punct', text: ch + ch, start: pos, end: pos + 2};
  }
  if (ch === '?' && code[pos + 1] === '.' && !(code[pos + 2] >= '0' && code[pos + 2] <= '9')) {
    return {kind: 'punct', text: '?.', start: pos, end: pos + 2};
  }
  IDENT_TOKEN.lastIndex = pos;
  const ident = IDENT_TOKEN.exec(code);
  if (ident) {
    return {kind: 'ident', text: ident[0], start: pos, end: pos + ident[0].length};
  }
  NUMBER_TOKEN.lastIndex = pos;
  const num = NUMBER_TOKEN.exec(code);
  if (num) {
    return {kind: 'other', text: num[0], start: pos, end: pos + num[0].length};
  }
  return {kind: 'punct', text: ch, start: pos, end: pos + 1};
}

function consumeTemplateChunk(
  code: string,
  tokenStart: number,
  contentStart: number,
  tokens: Token[],
  templateBraceDepths: number[],
): number {
  const chunk = scanTemplateChunk(code, contentStart);
  tokens.push({kind: 'other', text: '', start: tokenStart, end: chunk.end});
  if (chunk.interpolated) {
    templateBraceDepths.push(0);
  }
  return chunk.end;
}

function tryConsumeTemplate(
  code: string,
  pos: number,
  tokens: Token[],
  templateBraceDepths: number[],
): number | null {
  const ch = code[pos];
  if (ch === '`') {
    return consumeTemplateChunk(code, pos, pos + 1, tokens, templateBraceDepths);
  }
  if (templateBraceDepths.length === 0) {
    return null;
  }
  if (ch === '{') {
    templateBraceDepths[templateBraceDepths.length - 1]++;
    return null;
  }
  if (ch !== '}') {
    return null;
  }
  const top = templateBraceDepths[templateBraceDepths.length - 1];
  if (top === 0) {
    templateBraceDepths.pop();
    return consumeTemplateChunk(code, pos, pos + 1, tokens, templateBraceDepths);
  }
  templateBraceDepths[templateBraceDepths.length - 1] = top - 1;
  return null;
}

function pushTokenWithParenState(
  tokens: Token[],
  parenControls: boolean[],
  token: Token,
  prev: Token | undefined,
  prevPrev: Token | undefined,
): void {
  if (token.kind === 'punct' && token.text === '(') {
    const isControlHeader =
      prev?.kind === 'ident' &&
      !isPropertyAccess(prevPrev) &&
      CONTROL_HEADER_KEYWORDS.has(prev.text);
    parenControls.push(isControlHeader);
    tokens.push(token);
    return;
  }
  if (token.kind === 'punct' && token.text === ')') {
    tokens.push(parenControls.pop() ? {...token, controlClose: true} : token);
    return;
  }
  tokens.push(token);
}

/**
 * Lightweight lexical pass over ES/TS source that skips comments, strings, template text and
 * regex literals while keeping code inside `${...}` template interpolations tokenized.
 */
function tokenize(code: string): Token[] {
  const tokens: Token[] = [];
  const templateBraceDepths: number[] = [];
  const parenControls: boolean[] = [];
  let pos = 0;
  while (pos < code.length) {
    pos = skipWhitespaceAndComments(code, pos);
    if (pos >= code.length) {
      break;
    }
    const nextPos = tryConsumeTemplate(code, pos, tokens, templateBraceDepths);
    if (nextPos !== null) {
      pos = nextPos;
      continue;
    }
    const prev = tokens[tokens.length - 1];
    const prevPrev = tokens[tokens.length - 2];
    const token = scanWordOrPunct(code, pos, prev, prevPrev);
    pushTokenWithParenState(tokens, parenControls, token, prev, prevPrev);
    pos = token.end;
  }
  return tokens;
}

function isBindingsSpecifier(token: Token | undefined): token is Token {
  return (
    token !== undefined &&
    token.kind === 'string' &&
    (token.text === `"${BINDINGS_MODULE}"` || token.text === `'${BINDINGS_MODULE}'`)
  );
}

function isPropertyAccess(token: Token | undefined): boolean {
  return (
    token !== undefined && token.kind === 'punct' && (token.text === '.' || token.text === '?.')
  );
}

function isClauseToken(token: Token, braceDepth: number): boolean {
  if (token.kind === 'ident') {
    return braceDepth > 0 || (token.text !== 'import' && token.text !== 'export');
  }
  if (token.kind === 'string') {
    return braceDepth > 0;
  }
  return token.kind === 'punct' && CLAUSE_PUNCT.has(token.text);
}

function nextClauseBraceDepth(token: Token, braceDepth: number): number {
  if (token.text === '{') {
    return braceDepth + 1;
  }
  return token.text === '}' ? braceDepth - 1 : braceDepth;
}

function matchBindingsStatement(
  tokens: readonly Token[],
  startIndex: number,
): BindingsStatement | null {
  const keyword = tokens[startIndex].text as 'import' | 'export';
  const next = tokens[startIndex + 1];
  if (keyword === 'import' && isBindingsSpecifier(next)) {
    return {keyword, clauseTokens: [], specifier: next, nextIndex: startIndex + 2};
  }
  let braceDepth = 0;
  for (let i = startIndex + 1; i < tokens.length; i++) {
    const token = tokens[i];
    if (braceDepth === 0 && token.kind === 'ident' && token.text === 'from') {
      const specifier = tokens[i + 1];
      return isBindingsSpecifier(specifier)
        ? {keyword, clauseTokens: tokens.slice(startIndex + 1, i), specifier, nextIndex: i + 2}
        : null;
    }
    if (!isClauseToken(token, braceDepth)) {
      return null;
    }
    braceDepth = nextClauseBraceDepth(token, braceDepth);
    if (braceDepth < 0) {
      return null;
    }
  }
  return null;
}

function findBindingsStatements(tokens: readonly Token[]): BindingsStatement[] {
  const statements: BindingsStatement[] = [];
  let braceDepth = 0;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (
      braceDepth === 0 &&
      token.kind === 'ident' &&
      (token.text === 'import' || token.text === 'export') &&
      !isPropertyAccess(tokens[i - 1])
    ) {
      const matched = matchBindingsStatement(tokens, i);
      if (matched) {
        statements.push(matched);
        i = matched.nextIndex - 1;
        continue;
      }
    }
    if (token.kind === 'punct' && token.text === '{') {
      braceDepth++;
    } else if (token.kind === 'punct' && token.text === '}' && braceDepth > 0) {
      braceDepth--;
    }
  }
  return statements;
}

function specifierName(token: Token | undefined): string | undefined {
  if (!token) {
    return undefined;
  }
  return token.kind === 'string' ? token.text.slice(1, -1) : token.text;
}

function addNamedSpecifier(
  keyword: 'import' | 'export',
  group: readonly Token[],
  names: string[],
  objects: string[],
): void {
  const items = group.filter(token => token.kind === 'ident' || token.kind === 'string');
  if (items.length === 0) {
    return;
  }
  const hasTypePrefix =
    items.length >= 2 &&
    items[0].kind === 'ident' &&
    items[0].text === 'type' &&
    items[1].text !== 'as';
  const start = hasTypePrefix ? 1 : 0;
  const imported = specifierName(items[start]);
  const hasAlias = items[start + 1]?.kind === 'ident' && items[start + 1].text === 'as';
  const local = hasAlias && items[start + 2]?.kind === 'ident' ? items[start + 2].text : undefined;
  if (imported === 'default') {
    if (keyword === 'import' && local) {
      objects.push(local);
    }
  } else if (imported) {
    names.push(imported);
  }
}

function readNamedSpecifiers(
  keyword: 'import' | 'export',
  namedTokens: readonly Token[],
  names: string[],
  objects: string[],
): void {
  let group: Token[] = [];
  for (const token of namedTokens) {
    if (token.kind === 'punct' && token.text === ',') {
      addNamedSpecifier(keyword, group, names, objects);
      group = [];
    } else {
      group.push(token);
    }
  }
  addNamedSpecifier(keyword, group, names, objects);
}

/**
 * Reads one import or export clause (the tokens between the keyword and `from`): the names it
 * imports, and the local names bound to the whole module (namespace and default imports).
 */
function readClauseTokens(
  keyword: 'import' | 'export',
  clauseTokens: readonly Token[],
): {names: string[]; objects: string[]} {
  const names: string[] = [];
  const objects: string[] = [];
  const start =
    keyword === 'import' &&
    clauseTokens.length >= 2 &&
    clauseTokens[0].kind === 'ident' &&
    clauseTokens[0].text === 'type' &&
    clauseTokens[1].text !== ','
      ? 1
      : 0;
  const tokens = clauseTokens.slice(start);
  if (
    keyword === 'import' &&
    tokens[0]?.kind === 'ident' &&
    (tokens.length === 1 || tokens[1].text === ',')
  ) {
    objects.push(tokens[0].text);
  }
  const openBrace = tokens.findIndex(token => token.kind === 'punct' && token.text === '{');
  const closeBrace =
    openBrace === -1
      ? -1
      : tokens.findIndex(
          (token, index) => index > openBrace && token.kind === 'punct' && token.text === '}',
        );
  if (openBrace !== -1 && closeBrace !== -1) {
    readNamedSpecifiers(keyword, tokens.slice(openBrace + 1, closeBrace), names, objects);
  }
  if (keyword === 'import') {
    for (let i = 0; i + 2 < tokens.length; i++) {
      if (
        tokens[i].text === '*' &&
        tokens[i + 1].kind === 'ident' &&
        tokens[i + 1].text === 'as' &&
        tokens[i + 2].kind === 'ident'
      ) {
        objects.push(tokens[i + 2].text);
      }
    }
  }
  return {names, objects};
}

function bindingNamesFromTokens(
  tokens: readonly Token[],
  statements: readonly BindingsStatement[],
): string[] {
  const names = new Set<string>();
  const objects = new Set<string>();
  for (const statement of statements) {
    const clause = readClauseTokens(statement.keyword, statement.clauseTokens);
    clause.names.forEach(name => names.add(name));
    clause.objects.forEach(object => objects.add(object));
  }
  if (objects.size > 0) {
    for (let i = 0; i + 2 < tokens.length; i++) {
      const token = tokens[i];
      if (
        token.kind === 'ident' &&
        objects.has(token.text) &&
        !isPropertyAccess(tokens[i - 1]) &&
        isPropertyAccess(tokens[i + 1]) &&
        tokens[i + 2].kind === 'ident'
      ) {
        names.add(tokens[i + 2].text);
      }
    }
  }
  return [...names].filter(isBindingName).sort();
}

/**
 * The function names an ES module takes from `a2ui:bindings` via static `import` and `export ...
 * from` declarations (dynamic `import()` is not supported): named imports and re-exports
 * (`{a, b as c}` gives `a` and `b`), and the members used on a namespace or default import
 * (`fns.a(...)`). Names that the module cannot export are left out.
 */
export function bindingNames(code: string): string[] {
  const tokens = tokenize(code);
  return bindingNamesFromTokens(tokens, findBindingsStatements(tokens));
}

/**
 * The source of a bindings module exporting `names`, each as a named export and as a member of
 * the default export. Duplicate and non-exportable names are omitted, and the internal
 * `callFunction` import alias is chosen to avoid colliding with any exported function name.
 */
export function bindingsModuleSource(names: readonly string[]): string {
  const exported = [...new Set(names.filter(isBindingName))];
  const exportedSet = new Set(exported);
  let callFn = '__a2uiCallFunction';
  while (exportedSet.has(callFn)) {
    callFn = `${callFn}_`;
  }
  return [
    `import {callFunction as ${callFn}} from "a2ui";`,
    ...exported.map(
      name =>
        `export const ${name} = (args, options) => ${callFn}(${JSON.stringify(name)}, args ?? {}, options);`,
    ),
    `export default {${exported.join(', ')}};`,
  ].join('\n');
}

/**
 * Points the static `a2ui:bindings` `import` and `export ... from` declarations of `code` at a
 * bindings module made for it (dynamic `import()` is not rewritten). `toUrl` turns module source
 * into a URL the frame can import (a blob URL in the browser). Code without static bindings
 * declarations is returned unchanged.
 */
export function linkBindings(code: string, toUrl: (source: string) => string): string {
  const tokens = tokenize(code);
  const statements = findBindingsStatements(tokens);
  if (statements.length === 0) {
    return code;
  }
  const url = toUrl(bindingsModuleSource(bindingNamesFromTokens(tokens, statements)));
  const parts: string[] = [];
  let cursor = 0;
  for (const {specifier} of statements) {
    parts.push(code.slice(cursor, specifier.start), quoteSpecifier(url, specifier.text[0]));
    cursor = specifier.end;
  }
  parts.push(code.slice(cursor));
  return parts.join('');
}
