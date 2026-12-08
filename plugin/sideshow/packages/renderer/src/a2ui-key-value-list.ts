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
import {resolveIconSvgPath} from './icon-paths.js';

/** A single metadata or KPI item rendered by `A2uiKeyValueListElement`. */
export interface KeyValueItem {
  label: string;
  value: string;
  delta?: string;
  tone?: StatusTone | string;
  icon?: string;
}

/** Resolved runtime properties passed to `A2uiKeyValueListElement` by `GenericBinder`. */
export interface KeyValueListResolvedProps {
  items?: KeyValueItem[];
  layout?: 'grid' | 'strip' | 'stacked';
  columns?: number;
  weight?: number;
  accessibility?: {label?: string; description?: string};
}

/** Clamps grid column count to `[1, 4]` with a default of `2`. */
export function clampKeyValueColumns(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 2;
  return Math.max(1, Math.min(4, Math.round(value)));
}

/**
 * Compact metadata grid or KPI strip Web Component (`<a2ui-key-value-list>`).
 */
export class A2uiKeyValueListElement extends A2uiLitElement<any, KeyValueListResolvedProps> {
  static tagName = 'a2ui-key-value-list';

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

    .kv-container {
      display: grid;
      gap: 8px;
    }

    .kv-container[data-layout='strip'] {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }

    .kv-container[data-layout='stacked'] {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .kv-card {
      flex: 1 1 110px;
      padding: 8px 10px;
      border-radius: 8px;
      border: 1px solid var(--a2ui-tone-neutral-border, rgba(128, 128, 128, 0.22));
      background: var(--a2ui-tone-neutral-bg, rgba(128, 128, 128, 0.05));
      min-width: 0;
    }

    .kv-label {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-size: 11px;
      opacity: 0.7;
      margin-bottom: 2px;
    }

    .kv-icon {
      width: 13px;
      height: 13px;
      flex: 0 0 auto;
      fill: currentColor;
      opacity: 0.8;
    }

    .kv-val-row {
      display: flex;
      align-items: baseline;
      gap: 6px;
      flex-wrap: wrap;
    }

    .kv-value {
      font-size: 14px;
      font-weight: 600;
      word-break: break-word;
    }

    .kv-delta {
      font-size: 11px;
      font-weight: 600;
      padding: 1px 6px;
      border-radius: 999px;
      background: var(--a2ui-tone-neutral-bg, rgba(128, 128, 128, 0.12));
    }

    .kv-delta[data-tone='success'] {
      background: var(--a2ui-tone-success-bg, rgba(34, 197, 94, 0.14));
      color: var(--a2ui-tone-success-fg, #15803d);
    }

    .kv-delta[data-tone='warning'] {
      background: var(--a2ui-tone-warning-bg, rgba(234, 179, 8, 0.14));
      color: var(--a2ui-tone-warning-fg, #b45309);
    }

    .kv-delta[data-tone='danger'] {
      background: var(--a2ui-tone-danger-bg, rgba(239, 68, 68, 0.14));
      color: var(--a2ui-tone-danger-fg, #dc2626);
    }

    .kv-delta[data-tone='info'],
    .kv-delta[data-tone='active'] {
      background: var(--a2ui-tone-info-bg, rgba(59, 130, 246, 0.14));
      color: var(--a2ui-tone-info-fg, #1d4ed8);
    }

    .kv-value[data-tone='success'] {
      color: var(--a2ui-tone-success-fg, #15803d);
    }

    .kv-value[data-tone='warning'] {
      color: var(--a2ui-tone-warning-fg, #b45309);
    }

    .kv-value[data-tone='danger'] {
      color: var(--a2ui-tone-danger-fg, #dc2626);
    }

    .kv-value[data-tone='info'],
    .kv-value[data-tone='active'] {
      color: var(--a2ui-tone-info-fg, #1d4ed8);
    }
  `;

  override willUpdate(changedProperties: PropertyValues): void {
    super.willUpdate(changedProperties);
    applyHostWeight(this, this.controller?.props?.weight);
    syncRowItemMarker(this);
  }

  override render() {
    const props = this.controller?.props ?? {};
    const items = Array.isArray(props.items) ? props.items : [];
    const layout = props.layout === 'strip' || props.layout === 'stacked' ? props.layout : 'grid';
    const cols = clampKeyValueColumns(props.columns);
    const gridStyle =
      layout === 'grid' ? `grid-template-columns: repeat(${cols}, minmax(0, 1fr));` : '';

    return html`
      <div
        class="kv-container"
        data-layout=${layout}
        style=${gridStyle}
        role="list"
        aria-label=${props.accessibility?.label || 'Key-value metadata'}
      >
        ${items.map(item => {
          if (!item || typeof item !== 'object') return nothing;
          const iconPath =
            typeof item.icon === 'string' ? resolveIconSvgPath(item.icon) : undefined;
          return html`
            <div class="kv-card" role="listitem">
              <div class="kv-label">
                ${iconPath
                  ? html`<svg
                      class="kv-icon"
                      data-icon=${item.icon}
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                    >
                      <path d=${iconPath}></path>
                    </svg>`
                  : nothing}
                <span>${item.label}</span>
              </div>
              <div class="kv-val-row">
                <span
                  class="kv-value"
                  data-tone=${!item.delta && item.tone ? normalizeStatusTone(item.tone) : nothing}
                  >${item.value}</span
                >
                ${item.delta
                  ? html`<span class="kv-delta" data-tone=${normalizeStatusTone(item.tone)}
                      >${item.delta}</span
                    >`
                  : nothing}
              </div>
            </div>
          `;
        })}
      </div>
    `;
  }
}
