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
 * Finds the data paths an app reads on its first render, with a lightweight lexical scan, which is
 * enough for the single, model-written TSX file an `EmbeddedWebApp` holds.
 */

const PATH_CALL_NAME = /(?<![\w$.])(?:useData|getData|subscribe)(?![\w$])/g;

function skipWhitespace(source: string, index: number): number {
  let i = index;
  while (i < source.length && /\s/.test(source[i])) {
    i++;
  }
  return i;
}

/**
 * Skips a balanced `<...>` TypeScript type argument list starting at `index`.
 * Returns the index immediately after the closing `>`, or `-1` if unbalanced.
 */
function skipTypeArguments(source: string, index: number): number {
  let angleDepth = 0;
  let braceDepth = 0;
  for (let i = index; i < source.length; i++) {
    const ch = source[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      const end = skipStringLiteral(source, i);
      if (end === -1) {
        return -1;
      }
      i = end - 1;
      continue;
    }
    if (ch === '{') {
      braceDepth++;
    } else if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
    } else if (ch === '<') {
      angleDepth++;
    } else if (ch === '>' && source[i - 1] !== '=') {
      angleDepth--;
      if (angleDepth === 0) {
        return i + 1;
      }
    } else if (ch === ';' && braceDepth === 0) {
      return -1;
    }
  }
  return -1;
}

function skipStringLiteral(source: string, index: number): number {
  const quote = source[index];
  for (let i = index + 1; i < source.length; i++) {
    const ch = source[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (ch === quote) {
      return i + 1;
    }
  }
  return -1;
}

/**
 * Reads a static string literal starting at `index`, returning its text or `null` when it is not
 * a static literal (for example, a template literal containing `${...}` or a non-string).
 */
function readStaticString(source: string, index: number): string | null {
  const quote = source[index];
  if (quote !== "'" && quote !== '"' && quote !== '`') {
    return null;
  }
  let value = '';
  for (let i = index + 1; i < source.length; i++) {
    const ch = source[i];
    if (ch === '\\') {
      if (i + 1 >= source.length) {
        return null;
      }
      value += source[i + 1];
      i++;
      continue;
    }
    if (quote === '`' && ch === '$' && source[i + 1] === '{') {
      return null;
    }
    if (ch === quote) {
      return value;
    }
    if (ch === '\n' && quote !== '`') {
      return null;
    }
    value += ch;
  }
  return null;
}

/**
 * The data paths passed as string literals to `useData`, `getData` and `subscribe`, which the
 * runtime asks for in `app/initialize` so they are known before the first render.
 * Paths built at runtime (template literals with `${}`, variables) are skipped.
 */
export function findDataPaths(source: string): string[] {
  const found = new Set<string>();
  for (const match of source.matchAll(PATH_CALL_NAME)) {
    let i = skipWhitespace(source, (match.index ?? 0) + match[0].length);
    if (source[i] === '<') {
      i = skipTypeArguments(source, i);
      if (i === -1) {
        continue;
      }
      i = skipWhitespace(source, i);
    }
    if (source[i] !== '(') {
      continue;
    }
    i = skipWhitespace(source, i + 1);
    const path = readStaticString(source, i);
    if (path !== null) {
      found.add(path);
    }
  }
  return [...found];
}
