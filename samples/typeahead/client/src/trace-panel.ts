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

import {LitElement, css, html, nothing, type TemplateResult} from 'lit';
import {customElement, property} from 'lit/decorators.js';

import {DEFAULT_THRESHOLD, type DecisionRow} from './types.js';

type RowState = 'good' | 'bad' | 'unsure' | 'plain';

const STATE_DESCRIPTIONS: Readonly<Record<RowState, string>> = {
  good: 'passed',
  bad: 'failed',
  unsure: 'below the confidence threshold',
  plain: '',
};

function rowState(row: DecisionRow): RowState {
  if (row.ok === true) return 'good';
  if (row.ok === false) return 'bad';
  if (typeof row.prob === 'number' && !row.confident) return 'unsure';
  return 'plain';
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

/**
 * Side panel listing the decision calls behind the current card.
 *
 * Each row shows the technique, the question the decision model answered, the
 * answer, and its probability. The panel only displays what it is given: the
 * rows, counts, and latency come from the server's measured trace.
 *
 * ```ts
 * html`<decision-trace-panel
 *   .rows=${trace.rows}
 *   .validationRow=${validation?.row ?? null}
 *   .questionCount=${trace.questionCount}
 *   .latencyMs=${trace.latencyMs}
 *   .routerSkipped=${trace.routerSkipped}
 *   .threshold=${trace.threshold}
 *   .extractorMs=${trace.extractorMs ?? 0}
 *   .extractorCached=${trace.extractorCached ?? false}
 *   .extractorLabel=${trace.extractor?.backend ?? ''}
 * ></decision-trace-panel>`;
 * ```
 *
 * All text is rendered through Lit template bindings, which escape it.
 */
@customElement('decision-trace-panel')
export class DecisionTracePanel extends LitElement {
  static override styles = css`
    :host {
      display: block;
      color: var(--ink, #131a2a);
      font-family: var(--display, system-ui, sans-serif);
    }

    .panel {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    header {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      justify-content: space-between;
      gap: 6px 12px;
    }

    h2 {
      margin: 0;
      font-size: 16px;
      line-height: 1.2;
    }

    .summary {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 6px 8px;
      color: var(--mute, #5a6478);
      font: 500 12px var(--mono, ui-monospace, monospace);
      font-variant-numeric: tabular-nums;
    }

    .badge {
      border: 1px solid var(--line, #d9dee8);
      border-radius: 999px;
      padding: 1px 8px;
      white-space: nowrap;
    }

    .badge.skipped {
      border-color: var(--slow, #a65d00);
      color: var(--slow, #a65d00);
    }

    .badge.extractor {
      border-color: var(--accent, #1f4fd8);
      color: var(--accent, #1f4fd8);
    }

    .rows {
      display: flex;
      flex-direction: column;
      gap: 8px;
      margin: 0;
      padding: 0;
      list-style: none;
    }

    .row {
      display: grid;
      grid-template-columns: 96px minmax(0, 1fr) auto;
      gap: 10px;
      align-items: baseline;
      font-size: 14px;
    }

    .technique {
      border: 1px solid var(--accent, #1f4fd8);
      border-radius: 999px;
      padding: 1px 8px;
      color: var(--accent, #1f4fd8);
      font-size: 10.5px;
      font-weight: 700;
      letter-spacing: 0.05em;
      text-align: center;
      text-transform: uppercase;
      white-space: nowrap;
    }

    .question {
      min-width: 0;
      overflow-wrap: anywhere;
    }

    .question-id {
      margin-left: 6px;
      border: 1px solid var(--line, #d9dee8);
      border-radius: 5px;
      padding: 0 5px;
      color: var(--mute, #5a6478);
      font: 500 11px var(--mono, ui-monospace, monospace);
    }

    .answer {
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      text-align: right;
      white-space: nowrap;
    }

    .prob {
      margin-left: 6px;
      font-family: var(--mono, ui-monospace, monospace);
      font-weight: 500;
    }

    .row.good .answer {
      color: var(--ok, #12805c);
    }

    .row.bad .answer {
      color: var(--bad, #b3261e);
    }

    .row.unsure .answer {
      color: var(--slow, #a65d00);
    }

    details {
      margin-top: 4px;
      color: var(--mute, #5a6478);
      font-size: 13px;
    }

    summary {
      cursor: pointer;
    }

    summary:focus-visible {
      outline: 2px solid var(--accent, #1f4fd8);
      outline-offset: 2px;
    }

    .kept {
      display: flex;
      flex-wrap: wrap;
      gap: 4px 6px;
      margin: 6px 0 0;
      padding: 0;
      list-style: none;
      font: 500 12px var(--mono, ui-monospace, monospace);
    }

    .kept li {
      border: 1px solid var(--line, #d9dee8);
      border-radius: 5px;
      padding: 0 6px;
    }

    .footer {
      margin: 0;
      color: var(--mute, #5a6478);
      font-size: 13px;
    }

    .visually-hidden {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }

    @media (max-width: 480px) {
      .row {
        grid-template-columns: minmax(0, 1fr) auto;
      }

      .technique {
        grid-column: 1 / -1;
        justify-self: start;
      }
    }
  `;

  /** The decision calls of the latest typeahead turn, in pipeline order. */
  @property({attribute: false})
  rows: DecisionRow[] = [];

  /** The latest agenda validation call, shown after {@link rows}. */
  @property({attribute: false})
  validationRow: DecisionRow | null = null;

  /** The number of questions the decision model answered in the turn. */
  @property({type: Number, attribute: 'question-count'})
  questionCount = 0;

  /** The measured duration of the turn's decision batch, in milliseconds. */
  @property({type: Number, attribute: 'latency-ms'})
  latencyMs = 0;

  /** Whether the turn reused the locked template instead of calling the router. */
  @property({type: Boolean, attribute: 'router-skipped'})
  routerSkipped = false;

  /** The confidence threshold the server applied, shown in the header. */
  @property({type: Number})
  threshold = DEFAULT_THRESHOLD;

  /** The measured duration of the turn's candidate extraction, in milliseconds. */
  @property({type: Number, attribute: 'extractor-ms'})
  extractorMs = 0;

  /** Whether the turn reused cached extraction candidates instead of running the extractor. */
  @property({type: Boolean, attribute: 'extractor-cached'})
  extractorCached = false;

  /**
   * The name of the candidate extractor that ran for the turn, such as `gliner2`.
   *
   * The extraction badge renders only when this is non-empty.
   */
  @property({attribute: 'extractor-label'})
  extractorLabel = '';

  /** The explanatory line under the rows. */
  @property({attribute: 'footer-text'})
  footerText = 'Every step is a decision call. No LLM in the loop.';

  override render(): TemplateResult {
    const rows = this.validationRow ? [...this.rows, this.validationRow] : this.rows;
    return html`
      <section class="panel" aria-labelledby="heading">
        ${this.renderHeader()}
        ${rows.length > 0
          ? html`<ul class="rows">
              ${rows.map(row => this.renderRow(row))}
            </ul>`
          : nothing}
        <p class="footer">${this.footerText}</p>
      </section>
    `;
  }

  private renderHeader(): TemplateResult {
    const count = Math.max(0, Math.round(finiteOr(this.questionCount, 0)));
    const noun = count === 1 ? 'question' : 'questions';
    const latency = Math.max(0, Math.round(finiteOr(this.latencyMs, 0)));
    const threshold = finiteOr(this.threshold, DEFAULT_THRESHOLD).toFixed(2);
    return html`
      <header>
        <h2 id="heading">Decision calls</h2>
        <div class="summary">
          <span class="count">${count} ${noun} · ${latency} ms</span>
          ${this.routerSkipped ? html`<span class="badge skipped">router skipped</span>` : nothing}
          ${this.renderExtractorBadge()}
          <span class="badge threshold">threshold ${threshold}</span>
        </div>
      </header>
    `;
  }

  private renderExtractorBadge(): TemplateResult | typeof nothing {
    if (!this.extractorLabel) return nothing;
    const ms = Math.max(0, Math.round(finiteOr(this.extractorMs, 0)));
    const detail = this.extractorCached ? 'cached' : `${ms} ms`;
    return html`<span class="badge extractor">${this.extractorLabel}: ${detail}</span>`;
  }

  private renderRow(row: DecisionRow): TemplateResult {
    const state = rowState(row);
    const description = STATE_DESCRIPTIONS[state];
    const prob =
      typeof row.prob === 'number'
        ? html`<span class="prob">${row.prob.toFixed(2)}</span>`
        : nothing;
    // Color alone marks the state on screen, so screen readers get it as text.
    const status = description
      ? html`<span class="visually-hidden">(${description})</span>`
      : nothing;
    return html`
      <li class="row ${state}">
        <span class="technique">${row.technique}</span>
        <span class="question">
          <span class="label">${row.label}</span>
          <code class="question-id">${row.questionId}</code>
          ${this.renderKept(row)}
        </span>
        <span class="answer">
          <span class="value">${row.answer}</span>
          ${prob} ${status}
        </span>
      </li>
    `;
  }

  private renderKept(row: DecisionRow): TemplateResult | typeof nothing {
    const kept = row.kept ?? [];
    if (row.technique !== 'Pruning' || kept.length === 0) return nothing;
    const noun = kept.length === 1 ? 'component' : 'components';
    return html`
      <details>
        <summary>${kept.length} kept ${noun}</summary>
        <ul class="kept">
          ${kept.map(name => html`<li>${name}</li>`)}
        </ul>
      </details>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'decision-trace-panel': DecisionTracePanel;
  }
}
