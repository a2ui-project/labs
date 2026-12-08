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

import fs from 'node:fs';
import {checkTemplateData, type TemplateRegistry} from './template-registry.js';

/** A single composable block section passed to `render_sideshow({ sections })`. */
export interface RenderSection {
  id?: string;
  block: string;
  data?: Record<string, unknown> | string;
}

/** Optional shared footer emitted when `sections[]` uses automatic layout assembly. */
export interface RenderFooter {
  noteLabel?: string;
  submitLabel?: string;
  actionName?: string;
}

/** Optional top-level layout controls for `composeSections`. */
export interface ComposeSectionsOptions {
  title?: string;
  subtitle?: string;
  footer?: RenderFooter;
  callerDsl?: string;
  sendDataModel?: boolean;
}

const SECTION_ID_RE = /^[a-z][a-z0-9_]{0,31}$/;
const IDENT_START_RE = /[A-Za-z_]/;
const IDENT_CHAR_RE = /[A-Za-z0-9_]/;
const RESERVED_TOKENS = new Set(['true', 'false', 'null', '_']);
const SURFACE_STMT_RE = /^\s*(?:surface|deleteSurface)\s*\(/m;

function peekNonWhitespace(src: string, start: number): string {
  let i = start;
  while (
    i < src.length &&
    (src[i] === ' ' || src[i] === '\t' || src[i] === '\n' || src[i] === '\r')
  )
    i++;
  return i < src.length ? src[i] : '';
}

function scanStringLiteral(
  src: string,
  start: number,
  prefix: string,
  inFormatString: boolean,
): {
  text: string;
  end: number;
} {
  let i = start;
  const isRaw = (src[i] === 'r' || src[i] === 'R') && (src[i + 1] === '"' || src[i + 1] === "'");
  if (isRaw) i++;
  const quote = src[i];
  const isTriple = src.slice(i, i + 3) === quote.repeat(3);
  const delim = isTriple ? quote.repeat(3) : quote;
  i += delim.length;

  while (i < src.length) {
    if (!isRaw && src[i] === '\\') {
      i += 2;
      continue;
    }
    if (src.startsWith(delim, i)) {
      i += delim.length;
      break;
    }
    i++;
  }

  let text = src.slice(start, i);
  if (inFormatString) {
    text = text.replace(/\$\{\/([^}]+)\}/g, `\${/${prefix}/$1}`);
  }
  return {text, end: i};
}

function scanComment(src: string, start: number): number {
  if (src[start] === '#' || src.startsWith('//', start)) {
    const nl = src.indexOf('\n', start);
    return nl === -1 ? src.length : nl;
  }
  const end = src.indexOf('*/', start + 2);
  return end === -1 ? src.length : end + 2;
}

/**
 * Rewrites a `.block.a2ui` Express body so its local variable names and root `$/...`
 * data paths are isolated under `prefix`, while preserving `Express.g4` literals,
 * map keys, named arguments, function/component calls, relative `$field` bindings,
 * and literal `${/...}` text outside `formatString(...)`.
 */
export function rewriteBlockSource(body: string, prefix: string): string {
  const out: string[] = [];
  let i = 0;
  let parenDepth = 0;
  let braceDepth = 0;
  const formatStringDepths: number[] = [];

  while (i < body.length) {
    const ch = body[i];

    // Comments: #, //, /* ... */
    if (ch === '#' || body.startsWith('//', i) || body.startsWith('/*', i)) {
      const end = scanComment(body, i);
      out.push(body.slice(i, end));
      i = end;
      continue;
    }

    // String literals: r"""...""", """...""", r"...", R"...", "..." (and single-quoted)
    if (
      ch === '"' ||
      ch === "'" ||
      ((ch === 'r' || ch === 'R') && (body[i + 1] === '"' || body[i + 1] === "'"))
    ) {
      const {text, end} = scanStringLiteral(body, i, prefix, formatStringDepths.length > 0);
      out.push(text);
      i = end;
      continue;
    }

    // Atomic ?check and @system tokens
    if ((ch === '?' || ch === '@') && i + 1 < body.length && IDENT_START_RE.test(body[i + 1])) {
      let j = i + 2;
      while (j < body.length && IDENT_CHAR_RE.test(body[j])) j++;
      out.push(body.slice(i, j));
      i = j;
      continue;
    }

    // Data paths: $/abs -> $/<prefix>/abs; relative $field untouched
    if (ch === '$') {
      if (body[i + 1] === '/') {
        let j = i + 2;
        while (j < body.length && (IDENT_CHAR_RE.test(body[j]) || body[j] === '/')) j++;
        const sub = body.slice(i + 2, j);
        out.push(sub ? `$/${prefix}/${sub}` : `$/${prefix}`);
        i = j;
      } else {
        let j = i + 1;
        while (j < body.length && (IDENT_CHAR_RE.test(body[j]) || body[j] === '/')) j++;
        out.push(body.slice(i, j));
        i = j;
      }
      continue;
    }

    // Nesting tracking
    if (ch === '(') {
      parenDepth++;
      out.push(ch);
      i++;
      continue;
    }
    if (ch === ')') {
      if (
        formatStringDepths.length > 0 &&
        formatStringDepths[formatStringDepths.length - 1] === parenDepth
      ) {
        formatStringDepths.pop();
      }
      parenDepth = Math.max(0, parenDepth - 1);
      out.push(ch);
      i++;
      continue;
    }
    if (ch === '{') {
      braceDepth++;
      out.push(ch);
      i++;
      continue;
    }
    if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
      out.push(ch);
      i++;
      continue;
    }

    // Numeric literals (prevent rewriting exponent `e`/`E` as an identifier)
    if (ch >= '0' && ch <= '9') {
      let j = i + 1;
      while (j < body.length && /[0-9._eE+-]/.test(body[j])) {
        if ((body[j] === '+' || body[j] === '-') && body[j - 1] !== 'e' && body[j - 1] !== 'E') {
          break;
        }
        j++;
      }
      out.push(body.slice(i, j));
      i = j;
      continue;
    }

    // Identifiers
    if (IDENT_START_RE.test(ch)) {
      let j = i + 1;
      while (j < body.length && IDENT_CHAR_RE.test(body[j])) j++;
      const ident = body.slice(i, j);
      const next = peekNonWhitespace(body, j);

      if (next === '(') {
        if (ident === 'formatString') {
          formatStringDepths.push(parenDepth + 1);
        }
        out.push(ident);
      } else if (
        RESERVED_TOKENS.has(ident) ||
        next === ':' ||
        (next === '=' && (parenDepth > 0 || braceDepth > 0))
      ) {
        out.push(ident);
      } else {
        out.push(`${prefix}_${ident}`);
      }
      i = j;
      continue;
    }

    out.push(ch);
    i++;
  }

  return out.join('');
}

function parseSectionData(
  data: Record<string, unknown> | string,
  sectionLabel: string,
): Record<string, unknown> {
  let parsed: unknown = data;
  if (typeof data === 'string') {
    try {
      parsed = JSON.parse(data);
    } catch (err: any) {
      throw new Error(
        `Malformed data JSON string in section '${sectionLabel}': ${err?.message || err}`,
      );
    }
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Invalid data in section '${sectionLabel}': must be a JSON object.`);
  }
  return parsed as Record<string, unknown>;
}

function formatNamespacedData(prefix: string, data: Record<string, unknown>): string {
  const lines: string[] = [];
  for (const [key, val] of Object.entries(data)) {
    const clean = key.startsWith('$/') ? key.slice(2) : key.startsWith('/') ? key.slice(1) : key;
    lines.push(`$/${prefix}/${clean} = ${JSON.stringify(val)}`);
  }
  return lines.join('\n');
}

/**
 * Inflates and namespaces an ordered list of composable blocks into a single Express surface.
 */
export function composeSections(
  surfaceId: string,
  sections: RenderSection[],
  registry: TemplateRegistry,
  options: ComposeSectionsOptions = {},
): string {
  if (!Array.isArray(sections) || sections.length === 0) {
    throw new Error('`sections` must be a non-empty array of block entries.');
  }

  const callerDsl = options.callerDsl?.trim();
  if (callerDsl && SURFACE_STMT_RE.test(callerDsl)) {
    throw new Error(
      'Section `dsl` must not contain surface(...) or deleteSurface(...): pass `surfaceId` instead.',
    );
  }

  const seenIds = new Set<string>();
  const prefixes: string[] = [];
  const sendDataModel = options.sendDataModel === false ? '' : ', sendDataModel=true';
  const parts: string[] = [`surface("${surfaceId}"${sendDataModel})`];

  const explicitIds = new Set<string>();
  for (const sec of sections) {
    if (sec.id !== undefined) {
      if (!SECTION_ID_RE.test(sec.id)) {
        throw new Error(`Invalid section id '${sec.id}'. ID must match ^[a-z][a-z0-9_]{0,31}$.`);
      }
      if (explicitIds.has(sec.id)) {
        throw new Error(`Duplicate section id '${sec.id}' in \`sections\`.`);
      }
      explicitIds.add(sec.id);
    }
  }

  let autoCounter = 0;
  for (let idx = 0; idx < sections.length; idx++) {
    const sec = sections[idx];
    let prefix: string;
    if (sec.id !== undefined) {
      prefix = sec.id;
    } else {
      while (explicitIds.has(`s${autoCounter}`) || seenIds.has(`s${autoCounter}`)) autoCounter++;
      prefix = `s${autoCounter++}`;
    }
    if (!SECTION_ID_RE.test(prefix)) {
      throw new Error(`Invalid section id '${prefix}'. ID must match ^[a-z][a-z0-9_]{0,31}$.`);
    }
    if (seenIds.has(prefix)) {
      throw new Error(`Duplicate section id '${prefix}' in \`sections\`.`);
    }
    seenIds.add(prefix);
    prefixes.push(prefix);

    const entry = registry.resolveBlock(sec.block);
    if (!entry) {
      const available = registry
        .listBlocks()
        .map(b => b.id)
        .join(', ');
      throw new Error(`Unknown block '${sec.block}'. Available blocks: ${available || '(none)'}`);
    }

    let parsedData: Record<string, unknown> | undefined;
    if (sec.data !== undefined && sec.data !== null && sec.data !== '') {
      parsedData = parseSectionData(sec.data, prefix);
      const problem = checkTemplateData(entry.id, entry.declaredData, parsedData);
      if (problem) {
        throw new Error(problem);
      }
    }

    const rawBody = fs.readFileSync(entry.path, 'utf-8');
    const rewritten = rewriteBlockSource(rawBody, prefix).trimEnd();
    parts.push(`// section ${prefix} (${entry.id})`, rewritten);

    const exportVar = entry.exportVar || 'root';
    if (exportVar !== 'root') {
      parts.push(`${prefix}_root = ${prefix}_${exportVar}`);
    }

    if (parsedData && Object.keys(parsedData).length > 0) {
      parts.push(formatNamespacedData(prefix, parsedData));
    }
  }

  if (callerDsl) {
    if (options.title || options.subtitle || options.footer) {
      throw new Error(
        'Do not combine `dsl` with `title`, `subtitle`, or `footer` when using `sections`; define headings and footer controls inside `dsl`.',
      );
    }
    parts.push('// caller layout', callerDsl);
    return parts.join('\n') + '\n';
  }

  const rootChildren: string[] = [];
  if (options.title) {
    parts.push(`$/_title = ${JSON.stringify(options.title)}`, `_title = Text($/_title)`);
    rootChildren.push('_title');
  }
  if (options.subtitle) {
    parts.push(
      `$/_subtitle = ${JSON.stringify(options.subtitle)}`,
      `_subtitle = Text($/_subtitle, "caption")`,
    );
    rootChildren.push('_subtitle');
  }

  for (let i = 0; i < prefixes.length; i++) {
    if (rootChildren.length > 0) {
      parts.push(`_div_${i} = Divider()`);
      rootChildren.push(`_div_${i}`);
    }
    rootChildren.push(`${prefixes[i]}_root`);
  }

  if (options.footer) {
    const actionName = options.footer.actionName || 'submit_composed';
    const submitLabel = options.footer.submitLabel || 'Submit';
    const payloadPairs = prefixes.map(p => `${p}: $/${p}`);
    parts.push(`_footer_div = Divider()`);
    rootChildren.push('_footer_div');
    if (options.footer.noteLabel) {
      if (seenIds.has('notes')) {
        throw new Error(
          "Section id 'notes' conflicts with `footer.noteLabel`; choose a different section id.",
        );
      }
      parts.push(
        `$/_notes = ""`,
        `_notes_field = TextField(${JSON.stringify(options.footer.noteLabel)}, $/_notes)`,
      );
      rootChildren.push('_notes_field');
      payloadPairs.push('notes: $/_notes');
    }
    parts.push(
      `_submit_btn = Button(Text(${JSON.stringify(submitLabel)}), "primary", Event(${JSON.stringify(actionName)}, {${payloadPairs.join(', ')}}))`,
      `_footer_row = Row([_submit_btn], "end", "center")`,
    );
    rootChildren.push('_footer_row');
  }

  parts.push(`_root_col = Column([${rootChildren.join(', ')}])`, `root = Card(_root_col)`);
  return parts.join('\n') + '\n';
}
