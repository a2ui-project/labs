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
import {
  applyHostWeight,
  normalizeStatusTone,
  syncRowItemMarker,
  type StatusTone,
} from './a2ui-badge.js';

/** A single entry rendered by `A2uiLogViewerElement`. */
export interface LogEntry {
  timestamp?: string;
  level?: string;
  tone?: StatusTone | string;
  message: string;
  detail?: string;
}

/** Resolved runtime properties passed to `A2uiLogViewerElement` by `GenericBinder`. */
export interface LogViewerResolvedProps {
  entries?: LogEntry[];
  filterQuery?: string;
  filterTones?: string[];
  searchable?: boolean;
  maxHeight?: number;
  emptyText?: string;
  weight?: number;
  accessibility?: {label?: string; description?: string};
}

const MAX_RENDERED_ENTRIES = 500;

/** Filters log entries by substring query and optional tone set. */
export function filterLogEntries(entries: LogEntry[], query: string, tones: string[]): LogEntry[] {
  const q = query.trim().toLowerCase();
  const toneSet = tones.length > 0 ? new Set(tones.map(normalizeStatusTone)) : undefined;
  return entries.filter(entry => {
    if (!entry || typeof entry !== 'object') return false;
    if (toneSet && !toneSet.has(normalizeStatusTone(entry.tone))) {
      return false;
    }
    if (!q) return true;
    const hay =
      `${entry.timestamp ?? ''} ${entry.level ?? ''} ${entry.message ?? ''} ${entry.detail ?? ''}`.toLowerCase();
    return hay.includes(q);
  });
}

/**
 * Scrollable structured log viewer Web Component (`<a2ui-log-viewer>`).
 */
export class A2uiLogViewerElement extends A2uiLitElement<any, LogViewerResolvedProps> {
  static tagName = 'a2ui-log-viewer';

  private localQuery = '';
  private expandedIdx = new Set<number>();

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

    .log-box {
      border: 1px solid var(--a2ui-tone-neutral-border, rgba(128, 128, 128, 0.25));
      border-radius: 8px;
      overflow: hidden;
      font-size: 12px;
    }

    .search-row {
      padding: 6px 8px;
      border-bottom: 1px solid var(--a2ui-tone-neutral-border, rgba(128, 128, 128, 0.2));
      background: var(--a2ui-tone-neutral-bg, rgba(128, 128, 128, 0.06));
    }

    .search-input {
      width: 100%;
      box-sizing: border-box;
      padding: 4px 8px;
      border-radius: 6px;
      border: 1px solid var(--a2ui-tone-neutral-border, rgba(128, 128, 128, 0.3));
      background: transparent;
      color: inherit;
      font-size: 12px;
    }

    .log-scroll {
      overflow: auto;
      font-family: var(--a2ui-font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
    }

    .log-row {
      padding: 5px 10px;
      border-bottom: 1px solid var(--a2ui-tone-neutral-border, rgba(128, 128, 128, 0.14));
    }

    .log-main {
      display: flex;
      align-items: baseline;
      gap: 8px;
    }

    .ts {
      opacity: 0.55;
      font-size: 11px;
      white-space: nowrap;
    }

    .lvl {
      padding: 1px 6px;
      border-radius: 999px;
      font-size: 10.5px;
      font-weight: 600;
      text-transform: uppercase;
      background: var(--a2ui-tone-neutral-bg, rgba(128, 128, 128, 0.12));
    }

    .lvl[data-tone='danger'] {
      background: var(--a2ui-tone-danger-bg, rgba(239, 68, 68, 0.15));
      color: var(--a2ui-tone-danger-fg, #dc2626);
    }

    .lvl[data-tone='warning'] {
      background: var(--a2ui-tone-warning-bg, rgba(234, 179, 8, 0.15));
      color: var(--a2ui-tone-warning-fg, #b45309);
    }

    .lvl[data-tone='success'] {
      background: var(--a2ui-tone-success-bg, rgba(34, 197, 94, 0.15));
      color: var(--a2ui-tone-success-fg, #15803d);
    }

    .lvl[data-tone='info'],
    .lvl[data-tone='active'] {
      background: var(--a2ui-tone-info-bg, rgba(59, 130, 246, 0.15));
      color: var(--a2ui-tone-info-fg, #1d4ed8);
    }

    .msg {
      flex: 1 1 auto;
      word-break: break-word;
    }

    .toggle-btn {
      border: none;
      background: transparent;
      color: inherit;
      opacity: 0.7;
      cursor: pointer;
      font-size: 11px;
    }

    .detail {
      margin-top: 4px;
      padding: 6px 8px;
      border-radius: 6px;
      background: var(--a2ui-tone-neutral-bg, rgba(128, 128, 128, 0.08));
      white-space: pre-wrap;
      font-size: 11.5px;
    }

    .empty,
    .truncation {
      padding: 8px 10px;
      font-family: var(--a2ui-font-family, system-ui, sans-serif);
      opacity: 0.75;
    }
  `;

  override willUpdate(changedProperties: PropertyValues): void {
    super.willUpdate(changedProperties);
    applyHostWeight(this, this.controller?.props?.weight);
    syncRowItemMarker(this);
  }

  private toggleDetail(idx: number): void {
    if (this.expandedIdx.has(idx)) {
      this.expandedIdx.delete(idx);
    } else {
      this.expandedIdx.add(idx);
    }
    this.requestUpdate();
  }

  override render() {
    const props = this.controller?.props ?? {};
    const rawEntries = Array.isArray(props.entries) ? props.entries : [];
    const externalQuery = typeof props.filterQuery === 'string' ? props.filterQuery : '';
    const tones = Array.isArray(props.filterTones) ? props.filterTones : [];
    const indexedEntries = rawEntries.map((entry, index) => ({entry, index}));
    const externalMatches = new Set(filterLogEntries(rawEntries, externalQuery, tones));
    const localMatches = this.localQuery
      ? new Set(filterLogEntries(rawEntries, this.localQuery, []))
      : undefined;
    const filtered = indexedEntries.filter(
      ({entry}) => externalMatches.has(entry) && (!localMatches || localMatches.has(entry)),
    );
    const visible = filtered.slice(0, MAX_RENDERED_ENTRIES);
    const truncated = filtered.length - visible.length;
    const maxHeight =
      typeof props.maxHeight === 'number' && props.maxHeight > 0 ? props.maxHeight : 320;
    const searchable = props.searchable !== false;

    return html`
      <div class="log-box" role="log" aria-label=${props.accessibility?.label || 'Log viewer'}>
        ${searchable
          ? html`
              <div class="search-row">
                <input
                  class="search-input"
                  type="search"
                  placeholder="Filter logs..."
                  .value=${this.localQuery}
                  @input=${(e: Event) => {
                    this.localQuery = (e.target as HTMLInputElement).value;
                    this.requestUpdate();
                  }}
                />
              </div>
            `
          : nothing}
        <div class="log-scroll" style="max-height: ${maxHeight}px">
          ${visible.length === 0
            ? html`<div class="empty">${props.emptyText || 'No matching log entries.'}</div>`
            : visible.map(({entry, index}) => {
                const tone = normalizeStatusTone(entry.tone);
                const open = this.expandedIdx.has(index);
                return html`
                  <div class="log-row">
                    <div class="log-main">
                      ${entry.timestamp
                        ? html`<span class="ts">${entry.timestamp}</span>`
                        : nothing}
                      ${entry.level
                        ? html`<span class="lvl" data-tone=${tone}>${entry.level}</span>`
                        : nothing}
                      <span class="msg">${entry.message}</span>
                      ${entry.detail
                        ? html`<button
                            type="button"
                            class="toggle-btn"
                            @click=${() => this.toggleDetail(index)}
                          >
                            ${open ? 'Hide' : 'Details'}
                          </button>`
                        : nothing}
                    </div>
                    ${entry.detail && open
                      ? html`<div class="detail">${entry.detail}</div>`
                      : nothing}
                  </div>
                `;
              })}
          ${truncated > 0
            ? html`<div class="truncation">
                Truncated ${truncated} additional log entry(s) (cap ${MAX_RENDERED_ENTRIES}).
              </div>`
            : nothing}
        </div>
      </div>
    `;
  }
}
