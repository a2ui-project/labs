/*
 * Copyright 2024 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *      https://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import {LitElement, css, html} from 'lit';
import {customElement, property} from 'lit/decorators.js';

/**
 * Accessible read-only disclosure showing the chat agent's unmodified plain-text
 * system prompt.
 */
@customElement('system-prompt-drawer')
export class SystemPromptDrawer extends LitElement {
  static override styles = css`
    :host {
      display: block;
    }

    details {
      border: 1px solid var(--line, #d9dee8);
      border-radius: 12px;
      padding: 10px 14px;
      background: var(--panel, #fff);
    }

    summary {
      cursor: pointer;
      font-size: 13.5px;
      font-weight: 700;
      color: var(--ink, #131a2a);
    }

    summary:focus-visible {
      outline: 2px solid var(--accent, #1f4fd8);
      outline-offset: 2px;
      border-radius: 4px;
    }

    pre {
      margin: 10px 0 0;
      padding: 10px 12px;
      border-radius: 8px;
      border: 1px solid var(--line, #d9dee8);
      background: var(--bg, #f4f6fa);
      color: var(--ink, #131a2a);
      font: 400 12.5px/1.5 var(--mono, monospace);
      white-space: pre-wrap;
      word-break: break-word;
    }
  `;

  /** Verbatim plain-text system prompt received from `/api/config`. */
  @property({type: String})
  systemPrompt = '';

  override render() {
    return html`
      <details data-testid="system-prompt-details">
        <summary>Agent system prompt (unmodified)</summary>
        <pre aria-label="Agent system prompt" data-testid="system-prompt-text">
${this.systemPrompt}</pre
        >
      </details>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'system-prompt-drawer': SystemPromptDrawer;
  }
}
