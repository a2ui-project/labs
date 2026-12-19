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
import path from 'node:path';

/** Target rendering surface declared by a template's `@sideshow surface=...` header. */
export type TemplateSurface = 'inline' | 'pane' | 'either';

/** Parsed metadata and file location for a registered `.a2ui` template or `.block.a2ui` block. */
export interface TemplateEntry {
  id: string;
  path: string;
  source: 'user' | 'plugin';
  kind: 'template' | 'block';
  exportVar?: string;
  surface: TemplateSurface;
  summary: string;
  /** Data keys declared by the `// @data` header line, as written. */
  dataKeys: string[];
  /** Parsed form of `dataKeys`: top-level names, list markers, and list-row shapes. */
  declaredData: DeclaredDataKey[];
  /** Action event name declared by the `// @action` header line. */
  action?: string;
  /** Component variable names declared by the `// @customize` header line. */
  customize: string[];
}

/** Templates transitioning to composable blocks (remain callable with a deprecation note). */
export const DEPRECATED_TEMPLATE_BLOCKS: Readonly<Record<string, string>> = {
  status_matrix: 'status_grid',
  state_walkthrough: 'transition_tabs',
  wave_sequencer: 'wave_dag',
};

const TEMPLATE_ID_RE = /^[a-z][a-z0-9_]*$/;
const HEADER_LINE_RE = /^\s*\/\/\s*@(\w+)\s*(.*)$/;
/** Matches a `surface(...)` or `deleteSurface(...)` statement at the start of a line. */
const SURFACE_STATEMENT_RE = /^\s*(?:surface|deleteSurface)\s*\(/m;

/**
 * Parses the `// @sideshow ...` comment block at the top of a template file.
 * Unknown keys are ignored; missing keys get neutral defaults.
 */
export function parseTemplateHeader(source: string): {
  id?: string;
  kind?: 'template' | 'block';
  exportVar?: string;
  surface: TemplateSurface;
  summary: string;
  dataKeys: string[];
  action?: string;
  customize: string[];
} {
  const result = {
    surface: 'either' as TemplateSurface,
    summary: '',
    dataKeys: [] as string[],
    customize: [] as string[],
  } as {
    id?: string;
    kind?: 'template' | 'block';
    exportVar?: string;
    surface: TemplateSurface;
    summary: string;
    dataKeys: string[];
    action?: string;
    customize: string[];
  };
  for (const line of source.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = HEADER_LINE_RE.exec(line);
    if (!match) break;
    const [, key, rest] = match;
    switch (key) {
      case 'sideshow':
        for (const token of rest.split(/\s+/)) {
          const [k, v] = token.split('=');
          if (k === 'id' && v) result.id = v;
          if (k === 'kind' && (v === 'template' || v === 'block')) result.kind = v;
          if (k === 'export' && v) result.exportVar = v;
          if (k === 'surface' && (v === 'inline' || v === 'pane' || v === 'either')) {
            result.surface = v;
          }
        }
        break;
      case 'summary':
        result.summary = rest.trim();
        break;
      case 'data':
        result.dataKeys = rest.trim().split(/\s+/).filter(Boolean);
        break;
      case 'action':
        result.action = rest.trim();
        break;
      case 'customize':
        result.customize = rest.trim().split(/\s+/).filter(Boolean);
        break;
      default:
        break;
    }
  }
  return result;
}

/** A top-level data key declared by a template's `// @data` line, with its list-row shape if any. */
export interface DeclaredDataKey {
  /** Key name without the leading `/` or trailing `[]` (for example `rows`). */
  name: string;
  /** True when the header wrote the key as `/name[]`. */
  isList: boolean;
  /** Field names from a `{a,b,c}` shape hint that follows a list key; empty when none or nested. */
  rowFields: string[];
}

/**
 * Parses the raw `@data` tokens (`/title`, `/rows[]`, `{label,score}`) into declared keys.
 * A `{...}` token describes the key that precedes it. Nested shapes (containing `:` or inner
 * braces) are kept as opaque and contribute no row fields.
 */
export function parseDeclaredDataKeys(tokens: string[]): DeclaredDataKey[] {
  const keys: DeclaredDataKey[] = [];
  for (const token of tokens) {
    if (token.startsWith('/')) {
      const isList = token.endsWith('[]');
      const name = token.slice(1, isList ? -2 : undefined);
      if (name) keys.push({name, isList, rowFields: []});
    } else if (token.startsWith('{') && token.endsWith('}') && keys.length > 0) {
      const inner = token.slice(1, -1);
      if (!/[{}:]/.test(inner)) {
        keys[keys.length - 1].rowFields = inner.split(',').filter(Boolean);
      }
    }
  }
  return keys;
}

/** Strips the `$/` or `/` prefix a caller may write on a data key and keeps the first path segment. */
function topLevelDataKey(key: string): string {
  const clean = key.startsWith('$/') ? key.slice(2) : key.startsWith('/') ? key.slice(1) : key;
  return clean.split('/')[0];
}

/**
 * Checks caller `data` against a template's declared `@data` keys.
 * Returns an error message when the data contains keys the template never reads, or when a
 * declared list key holds objects that share no field with the declared row shape; both cases
 * compile cleanly and then render an empty or stale surface, so they must fail loudly here.
 * Returns undefined when the data is consistent or the template declares no keys.
 */
export function checkTemplateData(
  templateId: string,
  declared: DeclaredDataKey[],
  data: Record<string, unknown>,
): string | undefined {
  if (declared.length === 0) return undefined;
  const byName = new Map(declared.map(k => [k.name, k]));
  const declaredList = formatDeclaredDataList(declared);
  const unknown: string[] = [];
  const problems: string[] = [];
  for (const [rawKey, value] of Object.entries(data)) {
    const name = topLevelDataKey(rawKey);
    const decl = byName.get(name);
    if (!decl) {
      unknown.push(name);
      continue;
    }
    if (decl.isList && decl.rowFields.length > 0 && Array.isArray(value)) {
      const first = value.find(v => v !== null && typeof v === 'object' && !Array.isArray(v));
      if (first) {
        const fields = Object.keys(first as Record<string, unknown>);
        if (fields.length > 0 && !fields.some(f => decl.rowFields.includes(f))) {
          problems.push(
            `\`${name}[]\` rows have fields {${fields.join(',')}} but the template reads {${decl.rowFields.join(',')}}`,
          );
        }
      }
    }
  }
  if (unknown.length > 0) {
    problems.unshift(
      `unknown data key${unknown.length > 1 ? 's' : ''} ${unknown.map(k => `\`${k}\``).join(', ')}`,
    );
  }
  if (problems.length === 0) return undefined;
  return (
    `Template '${templateId}' does not read the data you passed: ${problems.join('; ')}. ` +
    `Declared data keys: ${declaredList}. ` +
    `Rename the keys to match (the surface would otherwise render empty), or author the surface with \`dsl\` instead.`
  );
}

function consumeTripleString(dsl: string, start: number, raw: boolean, out: string[]): number {
  let i = start;
  while (i < dsl.length && !dsl.startsWith('"""', i)) {
    if (!raw && dsl[i] === '\\' && i + 1 < dsl.length) {
      if (dsl[i + 1] === '\n') out.push('\n');
      i += 2;
      continue;
    }
    out.push(dsl[i] === '\n' ? '\n' : ' ');
    i += 1;
  }
  return dsl.startsWith('"""', i) ? i + 3 : i;
}

function consumeQuotedString(
  dsl: string,
  start: number,
  quote: string,
  raw: boolean,
  out: string[],
): number {
  let i = start;
  while (i < dsl.length && dsl[i] !== quote && dsl[i] !== '\n') {
    i += !raw && dsl[i] === '\\' && i + 1 < dsl.length ? 2 : 1;
  }
  out.push(' ');
  return i < dsl.length && dsl[i] === quote ? i + 1 : i;
}

function consumeBlockComment(dsl: string, start: number, out: string[]): number {
  let i = start;
  while (i < dsl.length && !dsl.startsWith('*/', i)) {
    if (dsl[i] === '\n') out.push('\n');
    i += 1;
  }
  return dsl.startsWith('*/', i) ? i + 2 : i;
}

function isRawStringStart(dsl: string, i: number): boolean {
  const ch = dsl[i];
  if (ch !== 'r' && ch !== 'R') return false;
  if (i > 0 && /[A-Za-z0-9_]/.test(dsl[i - 1])) return false;
  return dsl[i + 1] === '"';
}

const INTERPOLATED_KEY_RE = /\$\{\/([A-Za-z0-9_-]+)(?:\/[^}]*)?\}/g;

function collectInterpolatedKeys(text: string, into: Set<string>): void {
  for (const match of text.matchAll(INTERPOLATED_KEY_RE)) {
    into.add(match[1]);
  }
}

/**
 * Replaces Express string literals (`"""..."""`, `"..."`, `'...'`, and raw `r"..."`/`r"""..."""`)
 * and comments (`//`, `#`, `--`, `/* ... *\/`) with spaces while preserving line breaks, and
 * collects top-level `${/<key>}` interpolation keys found inside string literals.
 */
function stripDslStringsAndComments(dsl: string): {
  stripped: string;
  interpolatedKeys: Set<string>;
} {
  const out: string[] = [];
  const interpolatedKeys = new Set<string>();
  let i = 0;
  while (i < dsl.length) {
    const raw = isRawStringStart(dsl, i);
    const strPos = raw ? i + 1 : i;
    if (dsl.startsWith('"""', strPos)) {
      const end = consumeTripleString(dsl, strPos + 3, raw, out);
      collectInterpolatedKeys(dsl.slice(strPos + 3, end), interpolatedKeys);
      i = end;
    } else if (raw || dsl[i] === '"' || dsl[i] === "'") {
      const end = consumeQuotedString(dsl, strPos + 1, dsl[strPos], raw, out);
      collectInterpolatedKeys(dsl.slice(strPos + 1, end), interpolatedKeys);
      i = end;
    } else if (dsl.startsWith('//', i) || dsl.startsWith('--', i) || dsl[i] === '#') {
      const nl = dsl.indexOf('\n', i);
      i = nl === -1 ? dsl.length : nl;
    } else if (dsl.startsWith('/*', i)) {
      i = consumeBlockComment(dsl, i + 2, out);
    } else {
      out.push(dsl[i]);
      i += 1;
    }
  }
  return {stripped: out.join(''), interpolatedKeys};
}

const DSL_DATA_ASSIGN_RE = /^\s*\$\/([A-Za-z0-9_-]+)(?:\/[^\s=]*)?\s*=(?!=)(.*)$/;

function formatDeclaredDataList(declared: DeclaredDataKey[]): string {
  return declared
    .map(
      k =>
        `${k.name}${k.isList ? '[]' : ''}${k.rowFields.length ? ` {${k.rowFields.join(',')}}` : ''}`,
    )
    .join(', ');
}

/**
 * Checks top-level `$/<key> = ...` assignments in caller `dsl` against a template's `@data` keys.
 * Undeclared keys are rejected unless referenced elsewhere in the caller's own `dsl` (such as
 * inside a custom component override), catching typos and dead assignments that would otherwise
 * compile silently and render template defaults.
 */
export function checkTemplateDslData(
  templateId: string,
  declared: DeclaredDataKey[],
  dsl: string,
): string | undefined {
  if (declared.length === 0 || !dsl.trim()) return undefined;
  const declaredNames = new Set(declared.map(k => k.name));
  const {stripped, interpolatedKeys} = stripDslStringsAndComments(dsl);
  const assignedKeys: string[] = [];
  const seenAssigned = new Set<string>();
  const nonLhsParts: string[] = [];

  for (const stmt of stripped.split(/[\r\n;]+/)) {
    const match = DSL_DATA_ASSIGN_RE.exec(stmt);
    if (match) {
      const key = match[1];
      if (!seenAssigned.has(key)) {
        seenAssigned.add(key);
        assignedKeys.push(key);
      }
      nonLhsParts.push(match[2]);
    } else {
      nonLhsParts.push(stmt);
    }
  }

  const nonLhsText = nonLhsParts.join('\n');
  const unknown = assignedKeys.filter(key => {
    if (declaredNames.has(key) || interpolatedKeys.has(key)) return false;
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return !new RegExp(`\\$/?${escaped}(?![A-Za-z0-9_-])`).test(nonLhsText);
  });

  if (unknown.length === 0) return undefined;
  return (
    `Template '${templateId}' does not read the data you passed: ` +
    `unknown data key${unknown.length > 1 ? 's' : ''} ${unknown.map(k => `\`${k}\``).join(', ')}. ` +
    `Declared data keys: ${formatDeclaredDataList(declared)}. ` +
    `Rename the keys to match (the surface would otherwise render template defaults), or author the surface with \`dsl\` instead.`
  );
}

/**
 * Discovers `.a2ui` templates across an ordered list of directories.
 * Earlier directories shadow later ones, so a user directory listed first
 * can override a plugin template of the same id.
 */
export class TemplateRegistry {
  private entries = new Map<string, TemplateEntry>();
  private blocks = new Map<string, TemplateEntry>();
  private loaded = false;

  constructor(
    private readonly dirs: Array<{dir: string; source: 'user' | 'plugin'}>,
    private readonly log: (line: string) => void = line =>
      console.error(`[template-registry] ${line}`),
    private readonly blockDirs: Array<{dir: string; source: 'user' | 'plugin'}> = [],
  ) {}

  /** Re-reads the template and block directories on the next lookup. */
  invalidate(): void {
    this.loaded = false;
    this.entries = new Map();
    this.blocks = new Map();
  }

  list(): TemplateEntry[] {
    this.ensureLoaded();
    return Array.from(this.entries.values()).sort((a, b) => a.id.localeCompare(b.id));
  }

  listBlocks(): TemplateEntry[] {
    this.ensureLoaded();
    return Array.from(this.blocks.values()).sort((a, b) => a.id.localeCompare(b.id));
  }

  resolve(id: string): TemplateEntry | undefined {
    this.ensureLoaded();
    if (!this.entries.has(id)) {
      this.invalidate();
      this.ensureLoaded();
    }
    return this.entries.get(id);
  }

  resolveBlock(id: string): TemplateEntry | undefined {
    this.ensureLoaded();
    if (!this.blocks.has(id)) {
      this.invalidate();
      this.ensureLoaded();
    }
    return this.blocks.get(id);
  }

  /** Returns a deprecation warning if `id` is transitioning to a composable block. */
  deprecationNotice(id: string): string | undefined {
    const replacement = DEPRECATED_TEMPLATE_BLOCKS[id];
    if (!replacement) return undefined;
    return `Note: template '${id}' is deprecated; prefer composing with block '${replacement}' via \`sections: [{block: "${replacement}", data: {...}}]\`.`;
  }

  /**
   * Builds the Express source for a template: a surface header, the template body,
   * then the caller's statements so caller `$/path = ...` assignments override template defaults.
   */
  inflate(
    id: string,
    surfaceId: string,
    options: {sendDataModel?: boolean; callerDsl?: string} = {},
  ): string {
    const entry = this.resolve(id);
    if (!entry) {
      const available = this.list()
        .map(e => e.id)
        .join(', ');
      throw new Error(`Unknown template '${id}'. Available templates: ${available || '(none)'}`);
    }
    const body = fs.readFileSync(entry.path, 'utf-8');
    const sendDataModel = options.sendDataModel === false ? '' : ', sendDataModel=true';
    const parts = [`surface("${surfaceId}"${sendDataModel})`, body.trimEnd()];
    const caller = options.callerDsl?.trim();
    if (caller && SURFACE_STATEMENT_RE.test(caller)) {
      throw new Error(
        'Template `dsl` must not contain surface(...) or deleteSurface(...): the server emits the surface line, so pass `surfaceId` instead.',
      );
    }
    if (caller) {
      parts.push(`// caller overrides`, caller);
    }
    return parts.join('\n') + '\n';
  }

  /** Markdown index of active registered templates (hides deprecated ones), suitable for `sideshow_instructions`. */
  renderIndex(): string {
    const entries = this.list().filter(e => !(e.id in DEPRECATED_TEMPLATE_BLOCKS));
    if (entries.length === 0) return '';
    const lines = [
      '| Template id | Surface | Summary | Data keys | Action | Customize |',
      '| :--- | :--- | :--- | :--- | :--- | :--- |',
    ];
    for (const e of entries) {
      lines.push(
        `| \`${e.id}\` | ${e.surface} | ${e.summary || ''} | ${e.dataKeys.map(k => `\`${k}\``).join(' ')} | ${e.action ? `\`${e.action}\`` : ''} | ${e.customize.map(c => `\`${c}\``).join(' ')} |`,
      );
    }
    return lines.join('\n');
  }

  /** Compact 1-line-per-block Markdown index for `sideshow_instructions`. */
  renderBlockIndex(): string {
    const entries = this.listBlocks();
    if (entries.length === 0) return '';
    const lines = ['| Block id | Summary | Data keys |', '| :--- | :--- | :--- |'];
    for (const e of entries) {
      lines.push(
        `| \`${e.id}\` | ${e.summary || ''} | ${e.dataKeys.map(k => `\`${k}\``).join(' ')} |`,
      );
    }
    return lines.join('\n');
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    for (const {dir, source} of [...this.dirs].reverse()) {
      this.loadDir(dir, source, 'template');
    }
    for (const {dir, source} of [...this.blockDirs].reverse()) {
      this.loadDir(dir, source, 'block');
    }
  }

  private loadDir(
    dir: string,
    source: 'user' | 'plugin',
    expectedKind: 'template' | 'block',
  ): void {
    let names: string[];
    try {
      names = fs.readdirSync(dir);
    } catch {
      return; // missing directory is fine
    }
    const suffix = expectedKind === 'block' ? '.block.a2ui' : '.a2ui';
    const target = expectedKind === 'block' ? this.blocks : this.entries;
    for (const name of names) {
      if (!name.endsWith(suffix)) continue;
      if (expectedKind === 'template' && name.endsWith('.block.a2ui')) continue;
      const filePath = path.join(dir, name);
      let text: string;
      try {
        text = fs.readFileSync(filePath, 'utf-8');
      } catch (err: any) {
        this.log(`skipping unreadable ${expectedKind} ${filePath}: ${err?.message || err}`);
        continue;
      }
      const header = parseTemplateHeader(text);
      const id = header.id ?? name.slice(0, -suffix.length);
      if (!TEMPLATE_ID_RE.test(id)) {
        this.log(`skipping ${expectedKind} ${filePath}: invalid id '${id}'`);
        continue;
      }
      const previous = target.get(id);
      if (previous) {
        this.log(`${expectedKind} '${id}' from ${filePath} shadows ${previous.path}`);
      }
      target.set(id, {
        id,
        path: filePath,
        source,
        kind: expectedKind,
        exportVar: header.exportVar,
        surface: header.surface,
        summary: header.summary,
        dataKeys: header.dataKeys,
        declaredData: parseDeclaredDataKeys(header.dataKeys),
        action: header.action,
        customize: header.customize,
      });
    }
  }
}
