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

import {LitElement, css, html, nothing} from 'lit';
import {customElement, property} from 'lit/decorators.js';

import type {
  DecisionCallItem,
  ExtractedFieldDiagnostic,
  ProseTrace,
  TimingBreakdown,
} from './types.js';

function formatMs(value: number): string {
  if (value > 0 && value < 1) {
    return value.toFixed(1);
  }
  return String(Math.round(value));
}

function formatFieldValue(value: unknown): string {
  if (value === null || value === undefined) {
    return 'null';
  }
  if (typeof value === 'string') {
    return value;
  }
  return JSON.stringify(value);
}

/**
 * Displays per-turn decision calls, separated timings, extractor metadata,
 * grounding badge, and extracted field `source_span` diagnostics.
 */
@customElement('decision-trace-panel')
export class DecisionTracePanel extends LitElement {
  static override styles = css`
    :host {
      display: block;
      min-width: 0;
    }

    .panel {
      display: flex;
      flex-direction: column;
      gap: 12px;
      background: var(--panel, #fff);
      border: 1px solid var(--line, #d9dee8);
      border-radius: 14px;
      padding: 16px 18px;
    }

    .header {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 8px 12px;
    }

    h2 {
      margin: 0;
      font-size: 16px;
      font-weight: 700;
      line-height: 1.2;
    }

    .timings {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }

    .pill {
      font: 500 12px var(--mono, monospace);
      border: 1px solid var(--line, #d9dee8);
      border-radius: 999px;
      padding: 2px 10px;
      background: var(--bg, #f4f6fa);
      color: var(--ink, #131a2a);
    }

    .pill.ok {
      border-color: var(--ok, #12805c);
      color: var(--ok, #12805c);
    }

    .pill.bad {
      border-color: var(--bad, #b3261e);
      color: var(--bad, #b3261e);
      background: var(--bad-soft, #fdeceb);
    }

    .calls {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .dq {
      display: grid;
      grid-template-columns: 72px 1fr auto;
      gap: 10px;
      align-items: baseline;
      font-size: 14px;
      padding: 6px 0;
      border-bottom: 1px solid var(--line, #d9dee8);
    }

    .dq:last-child {
      border-bottom: 0;
    }

    .dq .tg {
      font-size: 10.5px;
      font-weight: 700;
      letter-spacing: 0.05em;
      text-transform: uppercase;
      color: var(--accent, #1f4fd8);
      border: 1px solid var(--accent, #1f4fd8);
      border-radius: 999px;
      padding: 1px 8px;
      text-align: center;
      white-space: nowrap;
    }

    .question-text {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 0;
    }

    .qid {
      font: 500 11.5px var(--mono, monospace);
      color: var(--mute, #5a6478);
      word-break: break-word;
    }

    .dq b {
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      color: var(--ok, #12805c);
    }

    .dq.unsure b {
      color: var(--slow, #a65d00);
    }

    .extractor-meta {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
    }

    .abstain-note {
      margin: 0;
      font-size: 13px;
      color: var(--slow, #a65d00);
      background: var(--slow-soft, #fbefdc);
      border-left: 3px solid var(--slow, #a65d00);
      padding: 6px 10px;
      border-radius: 6px;
    }

    details {
      border: 1px solid var(--line, #d9dee8);
      border-radius: 10px;
      padding: 8px 12px;
      background: var(--bg, #f4f6fa);
    }

    summary {
      cursor: pointer;
      font-size: 13px;
      font-weight: 600;
      color: var(--ink, #131a2a);
    }

    summary:focus-visible {
      outline: 2px solid var(--accent, #1f4fd8);
      outline-offset: 2px;
      border-radius: 4px;
    }

    .fields-list {
      margin: 10px 0 0;
      padding: 0;
      list-style: none;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .field-row {
      display: flex;
      flex-direction: column;
      gap: 2px;
      font-size: 12.5px;
      padding-top: 6px;
      border-top: 1px solid var(--line, #d9dee8);
    }

    .field-top {
      display: flex;
      justify-content: space-between;
      gap: 8px;
      font-family: var(--mono, monospace);
    }

    .field-span {
      color: var(--mute, #5a6478);
      font-size: 12px;
      word-break: break-word;
    }

    .field-span.ungrounded {
      color: var(--bad, #b3261e);
    }

    .foot {
      margin: 0;
      font-size: 13px;
      color: var(--mute, #5a6478);
    }

    @media (max-width: 480px) {
      .dq {
        grid-template-columns: 1fr;
        gap: 4px;
      }
    }
  `;

  /** Decision and field extraction trace for the current reply. */
  @property({type: Object})
  trace: ProseTrace | null = null;

  /** Separated timing measurements in milliseconds. */
  @property({type: Object})
  timings: TimingBreakdown | null = null;

  /** Active template decision confidence threshold (default `0.70`). */
  @property({type: Number})
  threshold = 0.7;

  override render() {
    if (!this.trace) {
      return html`
        <section class="panel" aria-label="Decision and extraction trace">
          <div class="header">
            <h2>Decision calls, after the reply</h2>
          </div>
          <p class="foot">
            Send a message or edit the reply text to inspect decision calls and grounded field
            extraction.
          </p>
        </section>
      `;
    }

    const trace = this.trace;
    const fieldEntries = Object.entries(trace.extracted_fields);

    return html`
      <section class="panel" aria-label="Decision and extraction trace">
        <div class="header">
          <h2>Decision calls, after the reply</h2>
          ${this.renderTimingPills()}
        </div>

        <div class="calls">${trace.calls.map(call => this.renderCallRow(call))}</div>

        <div class="extractor-meta">
          <span class="pill" data-testid="extractor-pill">
            extractor: ${trace.extractor_model}
          </span>
          ${this.renderGroundingBadge(trace)}
          <span class="pill">threshold: ${this.threshold.toFixed(2)}</span>
        </div>

        ${trace.abstain_reason
          ? html`<p class="abstain-note" data-testid="abstain-reason">
              Abstained: ${trace.abstain_reason}
            </p>`
          : nothing}
        ${fieldEntries.length > 0 ? this.renderFieldsDrawer(trace, fieldEntries) : nothing}
      </section>
    `;
  }

  private renderTimingPills() {
    if (!this.timings) {
      return nothing;
    }
    const {chat_ms: chatMs, decision_ms: decisionMs, extraction_ms: extractionMs} = this.timings;
    return html`
      <div class="timings" data-testid="timing-pills">
        ${chatMs !== null
          ? html`<span class="pill" data-testid="timing-agent">Agent: ${formatMs(chatMs)} ms</span>`
          : nothing}
        <span class="pill" data-testid="timing-decision">
          Decision: ${formatMs(decisionMs)} ms
        </span>
        <span class="pill" data-testid="timing-extract">
          Extract: ${formatMs(extractionMs)} ms
        </span>
      </div>
    `;
  }

  private renderCallRow(call: DecisionCallItem) {
    const rowClass = call.confident ? 'dq' : 'dq unsure';
    return html`
      <div class=${rowClass} data-testid="decision-call-row">
        <span class="tg">${call.technique.toUpperCase()}</span>
        <span class="question-text">
          <span>${call.label}</span>
          <code class="qid">${call.question_id}</code>
        </span>
        <b>${call.answer} ${call.prob.toFixed(2)}</b>
      </div>
    `;
  }

  private renderGroundingBadge(trace: ProseTrace) {
    if (trace.grounded) {
      return html`<span class="pill ok" data-testid="grounding-badge">grounding: passed</span>`;
    }
    if (Object.keys(trace.extracted_fields).length === 0) {
      return html`<span class="pill" data-testid="grounding-badge">grounding: skipped</span>`;
    }
    return html`<span class="pill bad" data-testid="grounding-badge">grounding: failed</span>`;
  }

  private renderFieldsDrawer(
    trace: ProseTrace,
    fieldEntries: [string, ExtractedFieldDiagnostic][],
  ) {
    return html`
      <details ?open=${!trace.grounded} data-testid="extracted-fields-drawer">
        <summary>Extracted fields (${fieldEntries.length})</summary>
        <ul class="fields-list">
          ${fieldEntries.map(([key, diag]) => this.renderFieldRow(key, diag, trace.grounded))}
        </ul>
      </details>
    `;
  }

  private renderFieldRow(key: string, diag: ExtractedFieldDiagnostic, batchGrounded: boolean) {
    const pathLabel = diag.path || key;
    const spanText = diag.source_span ?? 'none';
    const spanClass = batchGrounded ? 'field-span' : 'field-span ungrounded';
    return html`
      <li class="field-row" data-testid="extracted-field-row">
        <div class="field-top">
          <span>${pathLabel}</span>
          <span>${diag.found ? formatFieldValue(diag.value) : 'missing'}</span>
        </div>
        <div class=${spanClass}>
          source_span: ${spanText} (conf ${diag.confidence.toFixed(2)}, p_null
          ${diag.p_null.toFixed(2)})
        </div>
      </li>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'decision-trace-panel': DecisionTracePanel;
  }
}
