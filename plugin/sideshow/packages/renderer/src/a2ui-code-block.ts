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

/** Resolved runtime properties passed to `A2uiCodeBlockElement` by `GenericBinder`. */
export interface CodeBlockResolvedProps {
  code?: string;
  language?: string;
  title?: string;
  showLineNumbers?: boolean;
  copyable?: boolean;
  maxHeight?: number;
  weight?: number;
  accessibility?: {label?: string; description?: string};
}

const MAX_RENDERED_LINES = 500;

/** Copies text to clipboard, falling back to a hidden textarea when Clipboard API is blocked. */
export async function copyTextWithFallback(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand below.
  }
  if (typeof document === 'undefined') return false;
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = typeof document.execCommand === 'function' && document.execCommand('copy');
  } catch {
    ok = false;
  } finally {
    document.body.removeChild(ta);
  }
  return ok;
}

/**
 * Copyable code snippet Web Component (`<a2ui-code-block>`).
 */
export class A2uiCodeBlockElement extends A2uiLitElement<any, CodeBlockResolvedProps> {
  static tagName = 'a2ui-code-block';

  private copied = false;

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

    .code-box {
      border: 1px solid var(--a2ui-tone-neutral-border, rgba(128, 128, 128, 0.25));
      border-radius: 8px;
      overflow: hidden;
      font-family: var(--a2ui-font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
      font-size: 12px;
      background: var(--a2ui-color-surface, transparent);
    }

    .code-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 5px 10px;
      border-bottom: 1px solid var(--a2ui-tone-neutral-border, rgba(128, 128, 128, 0.25));
      background: var(--a2ui-tone-neutral-bg, rgba(128, 128, 128, 0.08));
      font-family: var(--a2ui-font-family, system-ui, sans-serif);
      font-size: 12px;
    }

    .title {
      font-weight: 600;
    }

    .meta {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .copy-btn {
      border: 1px solid var(--a2ui-tone-neutral-border, rgba(128, 128, 128, 0.3));
      background: transparent;
      color: inherit;
      border-radius: 5px;
      padding: 2px 8px;
      font-size: 11px;
      cursor: pointer;
    }

    .code-scroll {
      overflow: auto;
      padding: 6px 0;
    }

    .code-line {
      display: flex;
      padding: 0 10px;
      line-height: 1.45;
      white-space: pre;
    }

    .ln {
      min-width: 32px;
      text-align: right;
      padding-right: 10px;
      opacity: 0.5;
      user-select: none;
    }

    .truncation {
      padding: 6px 10px;
      font-family: var(--a2ui-font-family, system-ui, sans-serif);
      font-size: 12px;
      background: var(--a2ui-tone-warning-bg, rgba(234, 179, 8, 0.12));
    }
  `;

  override willUpdate(changedProperties: PropertyValues): void {
    super.willUpdate(changedProperties);
    applyHostWeight(this, this.controller?.props?.weight);
    syncRowItemMarker(this);
  }

  private async handleCopy(): Promise<void> {
    const code =
      typeof this.controller?.props?.code === 'string' ? this.controller?.props.code : '';
    const ok = await copyTextWithFallback(code);
    if (ok) {
      this.copied = true;
      this.requestUpdate();
      setTimeout(() => {
        this.copied = false;
        this.requestUpdate();
      }, 1500);
    }
  }

  override render() {
    const props = this.controller?.props ?? {};
    const code = typeof props.code === 'string' ? props.code : '';
    const lines = code.split(/\r?\n/);
    const visible = lines.slice(0, MAX_RENDERED_LINES);
    const truncated = lines.length - visible.length;
    const showLineNumbers = props.showLineNumbers !== false;
    const copyable = props.copyable !== false;
    const maxHeight =
      typeof props.maxHeight === 'number' && props.maxHeight > 0 ? props.maxHeight : 280;
    const showHeader = Boolean(props.title || props.language || copyable);

    return html`
      <div
        class="code-box"
        role="region"
        aria-label=${props.accessibility?.label || props.title || 'Code block'}
      >
        ${showHeader
          ? html`
              <div class="code-header">
                <span class="title">${props.title || props.language || ''}</span>
                <div class="meta">
                  ${props.title && props.language ? html`<span>${props.language}</span>` : nothing}
                  ${copyable
                    ? html`<button
                        type="button"
                        class="copy-btn"
                        @click=${() => void this.handleCopy()}
                      >
                        ${this.copied ? 'Copied' : 'Copy'}
                      </button>`
                    : nothing}
                </div>
              </div>
            `
          : nothing}
        <div class="code-scroll" style="max-height: ${maxHeight}px">
          ${visible.map(
            (line, idx) => html`
              <div class="code-line">
                ${showLineNumbers ? html`<span class="ln">${idx + 1}</span>` : nothing}
                <span>${line}</span>
              </div>
            `,
          )}
          ${truncated > 0
            ? html`<div class="truncation">
                Truncated ${truncated} additional line(s) (cap ${MAX_RENDERED_LINES}).
              </div>`
            : nothing}
        </div>
      </div>
    `;
  }
}
