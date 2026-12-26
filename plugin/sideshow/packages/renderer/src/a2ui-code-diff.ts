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

import {html, css, nothing, type PropertyValues} from 'lit';
import {A2uiLitElement} from '@a2ui/web_core/universal';
import {createStyledShadowRoot} from './styled-shadow-root.js';
import {applyHostWeight, syncRowItemMarker} from './a2ui-badge.js';

/** A single line inside a `CodeDiff` hunk. */
export interface DiffLine {
  kind: 'context' | 'add' | 'del';
  oldLine?: number;
  newLine?: number;
  text: string;
}

/** A hunk inside a `CodeDiff`. */
export interface DiffHunk {
  header: string;
  lines: DiffLine[];
}

/** Resolved runtime properties passed to `A2uiCodeDiffElement` by `GenericBinder`. */
export interface CodeDiffResolvedProps {
  path?: string;
  hunks?: DiffHunk[];
  unified?: string;
  language?: string;
  view?: 'unified' | 'split';
  maxHeight?: number;
  selectedHunks?: string[];
  setSelectedHunks?: (value: string[]) => void;
  action?: () => Promise<void>;
  weight?: number;
  accessibility?: {label?: string; description?: string};
}

const MAX_RENDERED_LINES = 500;
const HUNK_HEADER_RE = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/;

/** Parses unified diff text into structured `DiffHunk` entries. */
export function parseUnifiedDiff(unified: string): DiffHunk[] {
  const hunks: DiffHunk[] = [];
  let current: DiffHunk | undefined;
  let oldNum = 1;
  let newNum = 1;

  for (const rawLine of unified.replace(/\r?\n$/, '').split(/\r?\n/)) {
    const match = HUNK_HEADER_RE.exec(rawLine);
    if (match) {
      oldNum = Number(match[1]);
      newNum = Number(match[2]);
      current = {header: rawLine, lines: []};
      hunks.push(current);
      continue;
    }
    if (!current) {
      if (
        !rawLine ||
        rawLine.startsWith('--- ') ||
        rawLine.startsWith('+++ ') ||
        rawLine.startsWith('diff ') ||
        rawLine.startsWith('index ') ||
        rawLine.startsWith('new file mode ') ||
        rawLine.startsWith('deleted file mode ') ||
        rawLine.startsWith('old mode ') ||
        rawLine.startsWith('new mode ') ||
        rawLine.startsWith('similarity index ') ||
        rawLine.startsWith('rename from ') ||
        rawLine.startsWith('rename to ')
      ) {
        continue;
      }
      current = {header: '@@ -1 +1 @@', lines: []};
      hunks.push(current);
    }
    if (rawLine.startsWith('\\ ')) {
      continue;
    }
    if (rawLine.startsWith('+')) {
      current.lines.push({kind: 'add', newLine: newNum++, text: rawLine.slice(1)});
    } else if (rawLine.startsWith('-')) {
      current.lines.push({kind: 'del', oldLine: oldNum++, text: rawLine.slice(1)});
    } else {
      const text = rawLine.startsWith(' ') ? rawLine.slice(1) : rawLine;
      current.lines.push({kind: 'context', oldLine: oldNum++, newLine: newNum++, text});
    }
  }
  return hunks;
}

/**
 * Unified/split code diff viewer Web Component (`<a2ui-code-diff>`).
 */
export class A2uiCodeDiffElement extends A2uiLitElement<any, CodeDiffResolvedProps> {
  static tagName = 'a2ui-code-diff';

  protected override createRenderRoot(): HTMLElement | DocumentFragment {
    return createStyledShadowRoot(this);
  }

  static override styles = css`
    :host {
      display: block;
      min-width: 0;
      align-self: stretch;
    }

    :host([data-a2ui-row-item]) {
      flex: 1 1 0%;
    }

    .diff-box {
      border: 1px solid var(--a2ui-tone-neutral-border, rgba(128, 128, 128, 0.25));
      border-radius: 8px;
      overflow: hidden;
      font-family: var(--a2ui-font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
      font-size: 12px;
      background: var(--a2ui-color-surface, transparent);
    }

    .diff-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 6px 10px;
      font-weight: 600;
      border-bottom: 1px solid var(--a2ui-tone-neutral-border, rgba(128, 128, 128, 0.25));
      background: var(--a2ui-tone-neutral-bg, rgba(128, 128, 128, 0.08));
    }

    .diff-lang {
      font-size: 11px;
      opacity: 0.7;
    }

    .diff-scroll {
      overflow: auto;
    }

    .hunk-header {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 4px 10px;
      font-size: 11px;
      color: var(--a2ui-tone-info-fg, #1d4ed8);
      background: var(--a2ui-tone-info-bg, rgba(59, 130, 246, 0.08));
      border-top: 1px solid var(--a2ui-tone-neutral-border, rgba(128, 128, 128, 0.2));
    }

    .diff-line {
      display: grid;
      grid-template-columns: 36px 36px 16px 1fr;
      padding: 1px 8px;
      white-space: pre;
      line-height: 1.45;
    }

    .diff-line[data-kind='add'] {
      background: var(--a2ui-tone-success-bg, rgba(34, 197, 94, 0.14));
      color: var(--a2ui-tone-success-fg, inherit);
    }

    .diff-line[data-kind='del'] {
      background: var(--a2ui-tone-danger-bg, rgba(239, 68, 68, 0.14));
      color: var(--a2ui-tone-danger-fg, inherit);
    }

    .ln {
      text-align: right;
      padding-right: 6px;
      opacity: 0.55;
      user-select: none;
    }

    .sigil {
      user-select: none;
      text-align: center;
    }

    .diff-split-row {
      display: grid;
      grid-template-columns: 38px minmax(0, 1fr) 38px minmax(0, 1fr);
      gap: 6px;
      padding: 0 8px;
      white-space: pre-wrap;
      word-break: break-word;
    }

    .split-cell[data-kind='add'] {
      background: var(--a2ui-tone-success-bg, rgba(34, 197, 94, 0.14));
      color: var(--a2ui-tone-success-fg, inherit);
    }

    .split-cell[data-kind='del'] {
      background: var(--a2ui-tone-danger-bg, rgba(239, 68, 68, 0.14));
      color: var(--a2ui-tone-danger-fg, inherit);
    }

    .empty,
    .truncation {
      padding: 8px 10px;
      font-family: var(--a2ui-font-family, system-ui, sans-serif);
      font-size: 12px;
      opacity: 0.75;
    }

    .truncation {
      background: var(--a2ui-tone-warning-bg, rgba(234, 179, 8, 0.12));
      color: var(--a2ui-tone-warning-fg, inherit);
    }
  `;

  override willUpdate(changedProperties: PropertyValues): void {
    super.willUpdate(changedProperties);
    applyHostWeight(this, this.controller?.props?.weight);
    syncRowItemMarker(this);
  }

  private resolveHunks(): DiffHunk[] {
    const props = this.controller?.props;
    if (Array.isArray(props?.hunks) && props.hunks.length > 0) {
      return props.hunks;
    }
    if (typeof props?.unified === 'string' && props.unified.trim().length > 0) {
      return parseUnifiedDiff(props.unified);
    }
    return [];
  }

  private toggleHunk(header: string): void {
    const sel = this.controller?.props?.selectedHunks;
    const current = Array.isArray(sel) ? [...sel] : [];
    const idx = current.indexOf(header);
    if (idx >= 0) {
      current.splice(idx, 1);
    } else {
      current.push(header);
    }
    this.controller?.props?.setSelectedHunks?.(current);
    void this.controller?.props?.action?.();
  }

  private pairSplitLines(lines: DiffLine[]): Array<{left?: DiffLine; right?: DiffLine}> {
    const rows: Array<{left?: DiffLine; right?: DiffLine}> = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line || typeof line !== 'object') {
        i++;
        continue;
      }
      if (line.kind === 'context') {
        rows.push({left: line, right: line});
        i++;
        continue;
      }
      const dels: DiffLine[] = [];
      const adds: DiffLine[] = [];
      while (i < lines.length && lines[i]?.kind === 'del') {
        dels.push(lines[i]!);
        i++;
      }
      while (i < lines.length && lines[i]?.kind === 'add') {
        adds.push(lines[i]!);
        i++;
      }
      if (dels.length === 0 && adds.length === 0) {
        rows.push({left: line, right: line});
        i++;
        continue;
      }
      const count = Math.max(dels.length, adds.length);
      for (let k = 0; k < count; k++) {
        rows.push({left: dels[k], right: adds[k]});
      }
    }
    return rows;
  }

  override render() {
    const props = this.controller?.props ?? {};
    const hunks = this.resolveHunks();
    const maxHeight =
      typeof props.maxHeight === 'number' && props.maxHeight > 0 ? props.maxHeight : 360;
    const isSplit = props.view === 'split';
    const selectable = Array.isArray(props.selectedHunks);
    const selected = new Set(Array.isArray(props.selectedHunks) ? props.selectedHunks : []);

    let remaining = MAX_RENDERED_LINES;
    let truncated = 0;

    return html`
      <div
        class="diff-box"
        data-view=${isSplit ? 'split' : 'unified'}
        role="region"
        aria-label=${props.accessibility?.label || props.path || 'Code diff'}
      >
        <div class="diff-header">
          <span>${props.path || '(unnamed file)'}</span>
          ${props.language ? html`<span class="diff-lang">${props.language}</span>` : nothing}
        </div>
        ${hunks.length === 0
          ? html`<div class="empty">No diff changes to display.</div>`
          : html`
              <div class="diff-scroll" style="max-height: ${maxHeight}px">
                ${hunks.map(hunk => {
                  if (!hunk || typeof hunk !== 'object') return nothing;
                  const allLines = Array.isArray(hunk.lines)
                    ? hunk.lines.filter((l): l is DiffLine => Boolean(l && typeof l === 'object'))
                    : [];
                  const visibleLines = allLines.slice(0, Math.max(0, remaining));
                  truncated += allLines.length - visibleLines.length;
                  remaining = Math.max(0, remaining - visibleLines.length);
                  return html`
                    <div class="hunk-header">
                      ${selectable
                        ? html`<input
                            type="checkbox"
                            .checked=${selected.has(hunk.header)}
                            @change=${() => this.toggleHunk(hunk.header)}
                          />`
                        : nothing}
                      <span>${hunk.header}</span>
                    </div>
                    ${isSplit
                      ? this.pairSplitLines(visibleLines).map(
                          row => html`
                            <div class="diff-split-row">
                              <span class="ln">${row.left?.oldLine ?? ''}</span>
                              <span class="code split-cell" data-kind=${row.left?.kind ?? 'empty'}
                                >${row.left?.text ?? ''}</span
                              >
                              <span class="ln">${row.right?.newLine ?? ''}</span>
                              <span class="code split-cell" data-kind=${row.right?.kind ?? 'empty'}
                                >${row.right?.text ?? ''}</span
                              >
                            </div>
                          `,
                        )
                      : visibleLines.map(
                          line => html`
                            <div class="diff-line" data-kind=${line.kind}>
                              <span class="ln">${line.oldLine ?? ''}</span>
                              <span class="ln">${line.newLine ?? ''}</span>
                              <span class="sigil"
                                >${line.kind === 'add'
                                  ? '+'
                                  : line.kind === 'del'
                                    ? '-'
                                    : ' '}</span
                              >
                              <span class="code">${line.text}</span>
                            </div>
                          `,
                        )}
                  `;
                })}
                ${truncated > 0
                  ? html`<div class="truncation">
                      Truncated ${truncated} additional diff line(s) (cap ${MAX_RENDERED_LINES}).
                    </div>`
                  : nothing}
              </div>
            `}
      </div>
    `;
  }
}
