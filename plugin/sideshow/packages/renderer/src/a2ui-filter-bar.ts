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
import {applyHostWeight, STATUS_TONES, syncRowItemMarker, type StatusTone} from './a2ui-badge.js';

/** Resolved runtime properties passed to `A2uiFilterBarElement` by `GenericBinder`. */
export interface FilterBarResolvedProps {
  query?: string;
  setQuery?: (value: string) => void;
  activeTones?: string[];
  setActiveTones?: (value: string[]) => void;
  placeholder?: string;
  tones?: StatusTone[];
  weight?: number;
  accessibility?: {label?: string; description?: string};
}

/**
 * Client-side search and tone filter bar Web Component (`<a2ui-filter-bar>`).
 * Writes two-way to shared data paths (`setQuery`, `setActiveTones`) so bound `Table`
 * and `LogViewer` components filter locally without agent round trips.
 */
export class A2uiFilterBarElement extends A2uiLitElement<any, FilterBarResolvedProps> {
  static tagName = 'a2ui-filter-bar';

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

    .bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }

    .query-input {
      flex: 1 1 180px;
      padding: 5px 10px;
      border-radius: 6px;
      border: 1px solid var(--a2ui-tone-neutral-border, rgba(128, 128, 128, 0.3));
      background: transparent;
      color: inherit;
      font-size: 12.5px;
    }

    .chips {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
    }

    .chip {
      border: 1px solid var(--a2ui-tone-neutral-border, rgba(128, 128, 128, 0.28));
      border-radius: 999px;
      padding: 2px 9px;
      font-size: 11.5px;
      background: transparent;
      color: inherit;
      cursor: pointer;
    }

    .chip[aria-pressed='true'] {
      font-weight: 600;
      border-color: var(--a2ui-color-primary, #2563eb);
      background: var(--a2ui-tone-info-bg, rgba(59, 130, 246, 0.14));
      color: var(--a2ui-tone-info-fg, #1d4ed8);
    }
  `;

  override willUpdate(changedProperties: PropertyValues): void {
    super.willUpdate(changedProperties);
    applyHostWeight(this, this.controller?.props?.weight);
    syncRowItemMarker(this);
  }

  private onQueryInput(e: Event): void {
    const val = (e.target as HTMLInputElement).value;
    this.controller?.props?.setQuery?.(val);
  }

  private toggleTone(tone: StatusTone): void {
    const tones = this.controller?.props?.activeTones;
    const current = Array.isArray(tones) ? [...tones] : [];
    const idx = current.indexOf(tone);
    if (idx >= 0) {
      current.splice(idx, 1);
    } else {
      current.push(tone);
    }
    this.controller?.props?.setActiveTones?.(current);
  }

  override render() {
    const props = this.controller?.props ?? {};
    const query = typeof props.query === 'string' ? props.query : '';
    const tones: readonly StatusTone[] =
      Array.isArray(props.tones) && props.tones.length > 0 ? props.tones : STATUS_TONES;
    const active = new Set(Array.isArray(props.activeTones) ? props.activeTones : []);

    return html`
      <div class="bar" role="search" aria-label=${props.accessibility?.label || 'Filter bar'}>
        <input
          class="query-input"
          type="search"
          .value=${query}
          placeholder=${props.placeholder || 'Filter items...'}
          @input=${(e: Event) => this.onQueryInput(e)}
        />
        ${Array.isArray(props.activeTones)
          ? html`
              <div class="chips">
                ${tones.map(
                  tone => html`
                    <button
                      type="button"
                      class="chip"
                      data-tone=${tone}
                      aria-pressed=${String(active.has(tone))}
                      @click=${() => this.toggleTone(tone)}
                    >
                      ${tone}
                    </button>
                  `,
                )}
              </div>
            `
          : nothing}
      </div>
    `;
  }
}
