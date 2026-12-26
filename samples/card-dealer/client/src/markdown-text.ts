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

import {renderMarkdown} from '@a2ui/markdown-it';
import {LitElement, css, html, type PropertyValues} from 'lit';
import {customElement, property, state} from 'lit/decorators.js';

function hardenExternalLinks(root: ParentNode): void {
  for (const anchor of root.querySelectorAll('a[href]')) {
    const href = anchor.getAttribute('href') ?? '';
    if (href.startsWith('http://') || href.startsWith('https://')) {
      anchor.setAttribute('target', '_blank');
      anchor.setAttribute('rel', 'noopener noreferrer');
    }
  }
}

function parseSanitizedNodes(sanitizedHtml: string): Node[] {
  const parsed = new DOMParser().parseFromString(sanitizedHtml, 'text/html');
  hardenExternalLinks(parsed.body);
  return Array.from(parsed.body.childNodes).map(node => document.importNode(node, true));
}

/**
 * Renders Markdown safely using `@a2ui/markdown-it` (markdown-it + DOMPurify)
 * and `DOMParser` without `innerHTML` or `unsafeHTML`.
 */
@customElement('markdown-text')
export class MarkdownText extends LitElement {
  static override styles = css`
    :host {
      display: block;
      color: inherit;
      line-height: 1.55;
      overflow-wrap: anywhere;
    }

    p {
      margin: 0 0 0.65em;
    }

    p:last-child,
    ul:last-child,
    ol:last-child,
    pre:last-child,
    blockquote:last-child,
    table:last-child {
      margin-bottom: 0;
    }

    h1,
    h2,
    h3,
    h4 {
      margin: 0.75em 0 0.35em;
      font-weight: 700;
      line-height: 1.3;
    }

    h1:first-child,
    h2:first-child,
    h3:first-child,
    h4:first-child {
      margin-top: 0;
    }

    h1 {
      font-size: 1.2em;
    }

    h2 {
      font-size: 1.1em;
    }

    h3,
    h4 {
      font-size: 1em;
    }

    ul,
    ol {
      margin: 0.35em 0 0.65em;
      padding-left: 1.4em;
    }

    li + li {
      margin-top: 0.25em;
    }

    code {
      font-family: var(--mono, 'IBM Plex Mono', ui-monospace, Menlo, monospace);
      font-size: 0.88em;
      background: color-mix(in srgb, var(--line, #d9dee8) 45%, transparent);
      padding: 0.1em 0.35em;
      border-radius: 5px;
    }

    pre {
      margin: 0.5em 0 0.65em;
      padding: 10px 12px;
      border: 1px solid var(--line, #d9dee8);
      border-radius: 8px;
      background: var(--bg, #f4f6fa);
      overflow-x: auto;
    }

    pre code {
      background: transparent;
      padding: 0;
      font-size: 0.85em;
    }

    blockquote {
      margin: 0.5em 0 0.65em;
      padding-left: 10px;
      border-left: 3px solid var(--line, #d9dee8);
      color: var(--mute, #5a6478);
    }

    a {
      color: var(--accent, #1f4fd8);
    }

    hr {
      border: 0;
      border-top: 1px solid var(--line, #d9dee8);
      margin: 0.75em 0;
    }

    table {
      border-collapse: collapse;
      width: 100%;
      margin: 0.5em 0 0.65em;
      font-size: 0.92em;
    }

    th,
    td {
      border: 1px solid var(--line, #d9dee8);
      padding: 5px 8px;
      text-align: left;
    }

    th {
      background: var(--bg, #f4f6fa);
      font-weight: 700;
    }
  `;

  @property({type: String})
  content = '';

  @state()
  private _nodes: Node[] = [];

  private _renderSeq = 0;

  protected override updated(changedProperties: PropertyValues): void {
    if (changedProperties.has('content')) {
      void this.updateRenderedMarkdown(this.content);
    }
  }

  private async updateRenderedMarkdown(markdown: string): Promise<void> {
    const seq = ++this._renderSeq;
    if (!markdown.trim()) {
      this._nodes = [];
      return;
    }
    const sanitizedHtml = await renderMarkdown(markdown);
    if (seq !== this._renderSeq || !this.isConnected) {
      return;
    }
    this._nodes = parseSanitizedNodes(sanitizedHtml);
  }

  override render() {
    return html`${this._nodes}`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'markdown-text': MarkdownText;
  }
}
