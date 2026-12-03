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
 * Static facts about a ReactApp source, read with regular expressions.
 *
 * The checks, the transformer (which fills in missing allowlists) and evals all
 * read sources through {@link reactAppSourceFacts}, so they agree on what an
 * app reads, writes, calls and imports.
 */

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

// Strings are matched so that comment markers inside them are kept; comments
// are matched so that code inside them is ignored.
const STRING_OR_COMMENT_RE =
  /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\/[^\n]*|\/\*[\s\S]*?\*\//g;
const TYPE_ARGS = String.raw`(?:<[^()]*?>)?`;
const FIRST_ARG = String.raw`\s*${TYPE_ARGS}\s*\(\s*(?:(?<q>['"\x60])(?<text>(?:\\.|(?!\k<q>)[^\\\n])*)\k<q>\s*[,)])?`;
const PATH_CALL_RE = new RegExp(
  String.raw`(?<![\w$.])(useData|getData|setData|subscribe)${FIRST_ARG}`,
  'g',
);
const FUNCTION_CALL_RE = new RegExp(
  String.raw`(?<![\w$.])(callFunction|useFunction)${FIRST_ARG}`,
  'g',
);
const ACTION_CALL_RE = new RegExp(String.raw`(?<![\w$.])(dispatchAction)${FIRST_ARG}`, 'g');
const SETTER_RE = new RegExp(
  String.raw`\[\s*[\w$]*\s*,\s*([\w$]+)\s*\]\s*=\s*useData${FIRST_ARG}`,
  'g',
);
const NAMED_IMPORT_RE =
  /(?<![\w$.])import\s+(?:type\s+)?(?:[\w$]+\s*,\s*)?\{([^}]*)\}\s*from\s*(['"])([^'"\n]+)\2/g;
const NAMESPACE_IMPORT_RE =
  /(?<![\w$.])import\s+(?:[\w$]+\s*,\s*)?\*\s*as\s+([\w$]+)\s*from\s*(['"])([^'"\n]+)\2/g;
const HEX_COLOR_RE = /['"`]\s*#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g;
const RGB_COLOR_RE = /['"`]\s*(?:rgb|rgba|hsl|hsla)\(/g;
const HOOK_CALL_RE_SOURCE = String.raw`(?<![\w$.])(use[A-Z][\w$]*)\s*${TYPE_ARGS}\s*\(`;
const CALLBACK_HOOK_RE = new RegExp(
  String.raw`(?<![\w$.])(useEffect|useLayoutEffect|useInsertionEffect|useMemo|useCallback)\s*${TYPE_ARGS}\s*\(`,
  'g',
);
const HANDLER_RE = /(?<![\w$.-])(on[A-Z][\w$]*)\s*=\s*\{/g;
const LOOP_CALLBACK_RE = /\.(map|forEach|filter|reduce|some|every|find|flatMap)\s*\(/g;
const THEME_USE_RE = /(?<![\w$])(?:theme\s*\.|useTheme\s*\()/;

const FORBIDDEN_APIS: ReadonlyArray<readonly [name: string, pattern: RegExp]> = [
  ['fetch', /(?<![\w$.])fetch\s*\(|\bwindow\s*\.\s*fetch\b/],
  ['XMLHttpRequest', /(?<![\w$])XMLHttpRequest\b/],
  ['WebSocket', /(?<![\w$])WebSocket\b/],
  ['EventSource', /(?<![\w$])EventSource\b/],
  ['navigator.sendBeacon', /\bnavigator\s*\.\s*sendBeacon\b/],
  [
    'location navigation',
    /(?:(?<![\w$.])(?:window|self|globalThis|document)\s*\.\s*location\s*(?:\.\s*href\s*)?=(?!=)|(?<![\w$.])location\s*\.\s*href\s*=(?!=)|(?<![\w$.])(?:(?:window|self|globalThis|document)\s*\.\s*)?location\s*\.\s*(?:assign|replace|reload)\s*\()/,
  ],
  ['window.open', /\bwindow\s*\.\s*open\s*\(/],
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
  /** Names imported from `a2ui:bindings`, or used on a namespace import of it. */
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

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Replaces the comments in TypeScript source with spaces, keeping strings. */
export function stripComments(source: string): string {
  return source.replace(STRING_OR_COMMENT_RE, (_match, literal: string | undefined) =>
    literal !== undefined ? literal : ' ',
  );
}

function findQuotedStringEnd(code: string, start: number): number {
  const quote = code[start];
  for (let i = start + 1; i < code.length; i++) {
    const ch = code[i];
    if (ch === '\\') {
      if (i + 1 >= code.length || code[i + 1] === '\n' || code[i + 1] === '\r') {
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

/**
 * Blanks the contents of string and template literals while preserving
 * character offsets, line breaks, and `${...}` template expressions.
 */
export function maskStrings(code: string): string {
  let out = '';
  const templateBraceStack: number[] = [];
  let i = 0;

  const maskTemplateSegment = () => {
    while (i < code.length) {
      const ch = code[i];
      if (ch === '\\') {
        if (i + 1 < code.length) {
          out += code[i + 1] === '\n' || code[i + 1] === '\r' ? ` ${code[i + 1]}` : '  ';
          i += 2;
        } else {
          out += ' ';
          i++;
        }
        continue;
      }
      if (ch === '`') {
        out += '`';
        i++;
        return;
      }
      if (ch === '$' && code[i + 1] === '{') {
        out += '${';
        i += 2;
        templateBraceStack.push(0);
        return;
      }
      out += ch === '\n' || ch === '\r' ? ch : ' ';
      i++;
    }
  };

  while (i < code.length) {
    const ch = code[i];
    if (ch === "'" || ch === '"') {
      const end = findQuotedStringEnd(code, i);
      if (end !== -1) {
        out += `${ch}${' '.repeat(end - i - 2)}${ch}`;
        i = end;
        continue;
      }
      out += ch;
      i++;
      continue;
    }
    if (ch === '`') {
      out += '`';
      i++;
      maskTemplateSegment();
      continue;
    }
    if (ch === '{' && templateBraceStack.length > 0) {
      templateBraceStack[templateBraceStack.length - 1]++;
      out += ch;
      i++;
      continue;
    }
    if (ch === '}' && templateBraceStack.length > 0) {
      const depth = templateBraceStack[templateBraceStack.length - 1];
      if (depth === 0) {
        templateBraceStack.pop();
        out += '}';
        i++;
        maskTemplateSegment();
      } else {
        templateBraceStack[templateBraceStack.length - 1] = depth - 1;
        out += ch;
        i++;
      }
      continue;
    }
    out += ch;
    i++;
  }
  return out;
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

/** The first argument of a matched call, when it is a plain string literal. */
function extractLiteral(match: RegExpMatchArray): string | null {
  const quote = match.groups?.['q'];
  const text = match.groups?.['text'];
  if (quote === undefined || text === undefined || (quote === '`' && text.includes('${'))) {
    return null;
  }
  return text;
}

function* iterLiterals(
  pattern: RegExp,
  code: string,
  masked: string,
): Generator<readonly [string, string | null]> {
  for (const match of matchOutsideStrings(pattern, code, masked)) {
    yield [match[1], extractLiteral(match)];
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

function findMisplacedHooks(masked: string): Array<readonly [string, string]> {
  const scopes: Array<readonly [start: number, end: number, where: string]> = [];
  for (const match of masked.matchAll(CALLBACK_HOOK_RE)) {
    const start = match.index + match[0].length;
    scopes.push([start, spanEnd(masked, start - 1), `a \`${match[1]}\` callback`]);
  }
  for (const match of masked.matchAll(HANDLER_RE)) {
    const start = match.index + match[0].length;
    scopes.push([start, spanEnd(masked, start - 1), `the \`${match[1]}\` handler`]);
  }
  for (const match of masked.matchAll(LOOP_CALLBACK_RE)) {
    const start = match.index + match[0].length;
    scopes.push([start, spanEnd(masked, start - 1), `a \`.${match[1]}\` callback`]);
  }
  const found: Array<readonly [string, string]> = [];
  const seen = new Set<string>();
  const hookRe = new RegExp(HOOK_CALL_RE_SOURCE, 'g');
  for (const [start, end, where] of scopes) {
    hookRe.lastIndex = start;
    let hookMatch = hookRe.exec(masked);
    while (hookMatch !== null) {
      if (hookMatch.index + hookMatch[0].length > end) {
        break;
      }
      const key = `${hookMatch[1]}\0${where}`;
      if (!seen.has(key)) {
        seen.add(key);
        found.push(Object.freeze([hookMatch[1], where] as const));
      }
      hookMatch = hookRe.exec(masked);
    }
  }
  return found;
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
 * Reads the {@link ReactAppSourceFacts} of one ReactApp source.
 *
 * A source that is not a string gives empty facts.
 */
export function reactAppSourceFacts(source: unknown): ReactAppSourceFacts {
  if (typeof source !== 'string') {
    return emptyFacts();
  }
  const code = stripComments(source);
  const masked = maskStrings(code);
  const read = new Set<string>();
  const written = new Set<string>();
  let dynamicPaths = false;
  for (const [kind, path] of iterLiterals(PATH_CALL_RE, code, masked)) {
    if (path === null) {
      dynamicPaths = true;
    } else if (kind === 'setData') {
      written.add(path);
    } else {
      read.add(path);
    }
  }
  // `const [x, setX] = useData("/p", ...)` followed by a call of `setX(...)`.
  for (const match of matchOutsideStrings(SETTER_RE, code, masked)) {
    const path = extractLiteral(match);
    const setter = match[1];
    const afterMatch = masked.slice(match.index + match[0].length);
    if (
      path !== null &&
      new RegExp(String.raw`(?<![\w$.])${escapeRegExp(setter)}\s*\(`).test(afterMatch)
    ) {
      written.add(path);
    }
  }
  const fnNames = [...iterLiterals(FUNCTION_CALL_RE, code, masked)].map(([, name]) => name);
  const actionNames = [...iterLiterals(ACTION_CALL_RE, code, masked)].map(([, name]) => name);
  const a2uiImports = new Set<string>();
  const bound = new Set<string>();
  const calledBound = new Set<string>();
  for (const match of matchOutsideStrings(NAMED_IMPORT_RE, code, masked)) {
    const mod = match[3];
    if (mod !== 'a2ui' && mod !== 'a2ui:bindings') {
      continue;
    }
    const afterImport = masked.slice(match.index + match[0].length);
    for (const part of match[1].split(',')) {
      const raw = part.trim().replace(/^type\s+/, '');
      const [imported = '', alias = ''] = raw.split(/\s+as\s+/);
      const name = imported.trim();
      const local = (alias || imported).trim();
      if (!name) {
        continue;
      }
      if (mod === 'a2ui') {
        a2uiImports.add(name);
      } else {
        bound.add(name);
        if (new RegExp(String.raw`(?<![\w$.])${escapeRegExp(local)}\s*\(`).test(afterImport)) {
          calledBound.add(name);
        }
      }
    }
  }
  for (const match of matchOutsideStrings(NAMESPACE_IMPORT_RE, code, masked)) {
    if (match[3] !== 'a2ui:bindings') {
      continue;
    }
    const memberRe = new RegExp(
      String.raw`(?<![\w$.])${escapeRegExp(match[1])}\s*\??\.\s*([\w$]+)`,
      'g',
    );
    for (const memberMatch of masked.matchAll(memberRe)) {
      bound.add(memberMatch[1]);
      calledBound.add(memberMatch[1]);
    }
  }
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

  return Object.freeze({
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
}
