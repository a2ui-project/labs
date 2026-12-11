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
import {Context} from '@a2ui/lit/v0_9';
import type * as v0_9 from '@a2ui/web_core/v0_9';
import {SignalWatcher} from '@lit-labs/signals';
import {provide} from '@lit/context';
import {LitElement, css, html, nothing} from 'lit';
import {customElement, state} from 'lit/decorators.js';
import {repeat} from 'lit/directives/repeat.js';

import {ApiError, fetchConfig, postChat, postProse} from './api.js';
import {adoptThemeSheet} from './card-theme.js';
import './decision-trace-panel.js';
import './markdown-text.js';
import {SurfaceManager} from './surface-manager.js';
import './system-prompt-drawer.js';
import type {
  ChatMessageItem,
  ChatTurn,
  ConfigResponse,
  DemoMode,
  ProseTrace,
  SampleFixture,
  TimingBreakdown,
  UpgradeResponse,
} from './types.js';

const PROSE_DEBOUNCE_MS = 250;
const MAX_CLIENT_HISTORY_TURNS = 20;
const MAX_CLIENT_TEXT_CHARS = 8000;
const ABSTAIN_MESSAGE = 'Left as text. No card fits, so nothing is added.';

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

function formatErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return `${error.message} (${error.code}, HTTP ${error.status})`;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return 'Unexpected network error.';
}

/**
 * Main Dual-Mode Card Dealer shell hosting Live Chat and Direct Prose modes
 * alongside the decision and extraction trace panel.
 */
@customElement('card-dealer-shell')
export class CardDealerShell extends SignalWatcher(LitElement) {
  static override styles = css`
    :host {
      display: block;
    }

    main {
      max-width: 1080px;
      margin: 0 auto;
      padding: 32px 20px 56px;
      display: flex;
      flex-direction: column;
      gap: 18px;
    }

    header {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    h1 {
      margin: 0;
      font-size: clamp(24px, 3.4vw, 32px);
      font-weight: 800;
      letter-spacing: -0.02em;
      line-height: 1.2;
    }

    h2 {
      margin: 0;
      font-size: 16px;
      line-height: 1.2;
    }

    p {
      margin: 0;
    }

    .sub {
      color: var(--mute, #5a6478);
      max-width: 68ch;
    }

    .meta {
      display: flex;
      flex-wrap: wrap;
      gap: 8px 12px;
      align-items: center;
      font-size: 13px;
      color: var(--mute, #5a6478);
    }

    .pill {
      font: 500 12px var(--mono, monospace);
      border: 1px solid var(--line, #d9dee8);
      border-radius: 999px;
      padding: 2px 10px;
      background: var(--panel, #fff);
      color: var(--ink, #131a2a);
    }

    .pill.warn {
      border-color: var(--slow, #a65d00);
      color: var(--slow, #a65d00);
      background: var(--slow-soft, #fbefdc);
    }

    .mode-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px 14px;
    }

    .tablist {
      display: inline-flex;
      gap: 4px;
      padding: 4px;
      border-radius: 12px;
      border: 1px solid var(--line, #d9dee8);
      background: var(--panel, #fff);
    }

    .tab {
      border: 0;
      border-radius: 8px;
      padding: 7px 14px;
      font: 700 14px var(--display, sans-serif);
      background: transparent;
      color: var(--mute, #5a6478);
      cursor: pointer;
    }

    .tab[aria-selected='true'] {
      background: var(--accent, #1f4fd8);
      color: #fff;
    }

    .tab[disabled] {
      opacity: 0.45;
      cursor: not-allowed;
    }

    @media (prefers-color-scheme: dark) {
      .tab[aria-selected='true'] {
        color: #0e1320;
      }
    }

    .mode-hint {
      font-size: 13px;
      color: var(--slow, #a65d00);
    }

    .split {
      display: grid;
      grid-template-columns: 1.15fr 1fr;
      gap: 20px;
      align-items: start;
    }

    .panel {
      display: flex;
      flex-direction: column;
      gap: 12px;
      min-width: 0;
    }

    .samples-row {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }

    .btn {
      background: var(--accent, #1f4fd8);
      color: #fff;
      border: 0;
      border-radius: 9px;
      padding: 7px 14px;
      font: 700 14px var(--display, sans-serif);
      cursor: pointer;
    }

    .btn.ghost {
      background: var(--panel, #fff);
      color: var(--ink, #131a2a);
      border: 1px solid var(--line, #d9dee8);
    }

    .btn[disabled] {
      opacity: 0.45;
      cursor: not-allowed;
    }

    @media (prefers-color-scheme: dark) {
      .btn:not(.ghost) {
        color: #0e1320;
      }
    }

    textarea,
    .composer-input {
      width: 100%;
      font: inherit;
      color: inherit;
      border: 1px solid var(--line, #d9dee8);
      border-radius: 12px;
      padding: 10px 12px;
      background: var(--panel, #fff);
    }

    textarea {
      min-height: 110px;
      resize: vertical;
    }

    .bubble {
      border: 1px solid var(--line, #d9dee8);
      background: var(--panel, #fff);
      border-radius: 14px;
      border-bottom-left-radius: 4px;
      padding: 10px 14px;
      font-size: 15px;
      white-space: pre-wrap;
    }

    .bubble.markdown-bubble {
      white-space: normal;
    }

    .bubble.user {
      align-self: flex-end;
      background: var(--accent-soft, #e6ecfd);
      border-color: var(--accent, #1f4fd8);
      border-bottom-left-radius: 14px;
      border-bottom-right-radius: 4px;
      max-width: 88%;
    }

    .transcript {
      display: flex;
      flex-direction: column;
      gap: 14px;
      min-height: 180px;
    }

    .turn-block {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .composer {
      display: flex;
      gap: 8px;
      align-items: center;
    }

    .composer-input {
      flex: 1;
      min-width: 0;
    }

    .error-banner {
      border: 1px solid var(--bad, #b3261e);
      background: var(--bad-soft, #fdeceb);
      color: var(--bad, #b3261e);
      border-radius: 10px;
      padding: 10px 12px;
      font-size: 13.5px;
      font-weight: 600;
    }

    .foot {
      font-size: 13px;
      color: var(--mute, #5a6478);
    }

    .note {
      font-size: 13px;
      color: var(--mute, #5a6478);
      border-left: 3px solid var(--slow, #a65d00);
      padding-left: 10px;
    }

    button:focus-visible,
    textarea:focus-visible,
    input:focus-visible {
      outline: 2px solid var(--accent, #1f4fd8);
      outline-offset: 2px;
    }

    @media (max-width: 820px) {
      .split {
        grid-template-columns: 1fr;
      }
    }

    @media (max-width: 480px) {
      main {
        padding: 20px 12px 40px;
        gap: 14px;
      }

      .composer {
        flex-direction: column;
        align-items: stretch;
      }
    }
  `;

  /** Markdown renderer provided to A2UI `Text` components via `@lit/context`. */
  @provide({context: Context.markdown})
  markdownRenderer: v0_9.MarkdownRenderer = (value, options) => renderMarkdown(value, options);

  private readonly _surfaceManager = new SurfaceManager();
  private _configAbort: AbortController | null = null;
  private _proseAbort: AbortController | null = null;
  private _chatAbort: AbortController | null = null;
  private _proseTimer: number | undefined;
  private _proseSeq = 0;
  private _chatTurnSeq = 0;

  @state() private _config: ConfigResponse | null = null;
  @state() private _configError = '';
  @state() private _mode: DemoMode = 'prose';

  @state() private _proseText = '';
  @state() private _proseSurfaceId: string | null = null;
  @state() private _proseAbstained = false;
  @state() private _proseTrace: ProseTrace | null = null;
  @state() private _proseTimings: TimingBreakdown | null = null;
  @state() private _proseError = '';
  @state() private _proseLoading = false;

  @state() private _chatInput = '';
  @state() private _chatMessages: ChatMessageItem[] = [];
  @state() private _chatError = '';
  @state() private _chatLoading = false;
  @state() private _selectedChatTraceId: string | null = null;

  override connectedCallback(): void {
    super.connectedCallback();
    adoptThemeSheet(this.shadowRoot);
    void this.loadConfig();
  }

  override disconnectedCallback(): void {
    this.clearProseTimer();
    this._configAbort?.abort();
    this._proseAbort?.abort();
    this._chatAbort?.abort();
    super.disconnectedCallback();
  }

  override render() {
    const config = this._config;
    const isStandin = config ? config.is_standin || config.is_standin_extractor : false;

    return html`
      <main>
        ${this.renderHeader(config, isStandin)}
        ${this._configError
          ? html`<div class="error-banner" role="alert" data-testid="config-error">
              ${this._configError}
            </div>`
          : nothing}
        ${config ? this.renderModeToggle(config) : nothing}
        ${this._mode === 'chat' && config ? this.renderChatView(config) : this.renderProseView()}
        ${isStandin ? this.renderStandinBanner() : nothing}
      </main>
    `;
  }

  private renderHeader(config: ConfigResponse | null, isStandin: boolean) {
    return html`
      <header>
        <h1>A chat agent that learns to show cards</h1>
        <p class="sub">
          The agent answers in text, as it always has. After each reply, a decision model checks
          whether the reply holds a record worth a card. The agent's prompt does not change.
        </p>
        ${config
          ? html`
              <div class="meta">
                <span class="pill" data-testid="model-pill">model: ${config.decision_model}</span>
                <span class="pill" data-testid="extractor-header-pill">
                  extractor: ${config.extractor_model}
                </span>
                <span class="pill" data-testid="threshold-pill">
                  threshold: ${config.threshold.toFixed(2)}
                </span>
                ${isStandin
                  ? html`<span class="pill warn" data-testid="standin-pill">stand-in active</span>`
                  : nothing}
              </div>
            `
          : nothing}
      </header>
    `;
  }

  private renderModeToggle(config: ConfigResponse) {
    const chatDisabled = !config.has_llm_key;
    return html`
      <div class="mode-bar">
        <div class="tablist" role="tablist" aria-label="Demo mode">
          <button
            type="button"
            class="tab"
            role="tab"
            data-testid="mode-chat-btn"
            aria-selected=${this._mode === 'chat' ? 'true' : 'false'}
            aria-disabled=${chatDisabled ? 'true' : 'false'}
            ?disabled=${chatDisabled}
            @click=${this.selectChatMode}
          >
            Live Chat
          </button>
          <button
            type="button"
            class="tab"
            role="tab"
            data-testid="mode-prose-btn"
            aria-selected=${this._mode === 'prose' ? 'true' : 'false'}
            @click=${this.selectProseMode}
          >
            Direct Prose
          </button>
        </div>
        ${chatDisabled
          ? html`<span class="mode-hint" data-testid="llm-key-hint">
              GEMINI_API_KEY is required for Live Chat; Direct Prose works offline.
            </span>`
          : nothing}
      </div>
    `;
  }

  private renderProseView() {
    const samples = this._config?.samples ?? [];
    const surface = this._proseSurfaceId
      ? this._surfaceManager.getSurface(this._proseSurfaceId)
      : undefined;

    return html`
      <div class="split">
        <section class="panel" aria-label="Direct Prose editor">
          <h2>Agent reply</h2>
          <textarea
            aria-label="Agent reply"
            data-testid="prose-textarea"
            maxlength=${MAX_CLIENT_TEXT_CHARS}
            .value=${this._proseText}
            @input=${this.handleProseInput}
          ></textarea>
          ${samples.length > 0
            ? html`
                <div class="samples-row" aria-label="Sample prose presets">
                  ${samples.map(sample => this.renderProsePresetButton(sample))}
                </div>
              `
            : nothing}
          ${this._proseText
            ? html`<div class="bubble markdown-bubble" data-testid="prose-bubble">
                <markdown-text .content=${this._proseText}></markdown-text>
              </div>`
            : nothing}
          <div aria-live="polite" data-testid="prose-output">
            ${this._proseError
              ? html`<div class="error-banner" role="alert" data-testid="prose-error">
                  ${this._proseError}
                </div>`
              : surface
                ? html`<a2ui-surface .surface=${surface}></a2ui-surface>`
                : this._proseAbstained && !this._proseLoading
                  ? html`<p class="foot" data-testid="prose-abstained">${ABSTAIN_MESSAGE}</p>`
                  : nothing}
          </div>
        </section>

        <decision-trace-panel
          .trace=${this._proseTrace}
          .timings=${this._proseTimings}
          .threshold=${this._config?.threshold ?? 0.7}
        ></decision-trace-panel>
      </div>
    `;
  }

  private renderProsePresetButton(sample: SampleFixture) {
    return html`
      <button
        type="button"
        class="btn ghost"
        data-sample-id=${sample.id}
        @click=${() => this.applySamplePreset(sample)}
      >
        ${sample.label}
      </button>
    `;
  }

  private renderChatView(config: ConfigResponse) {
    const activeTurn = this.findSelectedChatTurn();
    const samples = config.samples;

    return html`
      <div class="split">
        <section class="panel" aria-label="Live Chat conversation">
          <system-prompt-drawer .systemPrompt=${config.system_prompt}></system-prompt-drawer>

          ${samples.length > 0
            ? html`
                <div class="samples-row" aria-label="Suggested chat prompts">
                  ${samples.map(sample => this.renderChatPromptButton(sample))}
                </div>
              `
            : nothing}

          <div class="transcript" aria-live="polite" data-testid="chat-transcript">
            ${repeat(this._chatMessages, this.chatItemKey, item => this.renderChatMessage(item))}
          </div>

          ${this._chatError
            ? html`<div class="error-banner" role="alert" data-testid="chat-error">
                ${this._chatError}
              </div>`
            : nothing}

          <form class="composer" @submit=${this.handleChatSubmit}>
            <input
              type="text"
              class="composer-input"
              aria-label="Message the agent"
              data-testid="chat-input"
              maxlength=${MAX_CLIENT_TEXT_CHARS}
              placeholder="Ask about order ORD-8492, prod-web-04, Snowbird, or Linux CPU…"
              .value=${this._chatInput}
              @input=${this.handleChatInput}
              ?disabled=${this._chatLoading}
            />
            <button
              type="submit"
              class="btn"
              data-testid="chat-send-btn"
              ?disabled=${this._chatLoading || !this._chatInput.trim()}
            >
              ${this._chatLoading ? 'Sending…' : 'Send'}
            </button>
          </form>
        </section>

        <decision-trace-panel
          .trace=${activeTurn?.trace ?? null}
          .timings=${activeTurn?.timings ?? null}
          .threshold=${config.threshold}
        ></decision-trace-panel>
      </div>
    `;
  }

  private renderChatPromptButton(sample: SampleFixture) {
    return html`
      <button
        type="button"
        class="btn ghost"
        data-chat-sample=${sample.id}
        ?disabled=${this._chatLoading}
        @click=${() => void this.sendChatMessage(sample.prompt)}
      >
        ${sample.label}
      </button>
    `;
  }

  private chatItemKey(item: ChatMessageItem): string {
    return item.id;
  }

  private renderChatMessage(item: ChatMessageItem) {
    if (item.role === 'user') {
      return html`<div class="bubble user" data-testid="chat-user-msg">${item.text}</div>`;
    }
    const surface = item.surfaceId ? this._surfaceManager.getSurface(item.surfaceId) : undefined;
    return html`
      <div class="turn-block" data-testid="chat-model-turn">
        <div class="bubble markdown-bubble" data-testid="chat-model-msg">
          <markdown-text .content=${item.text}></markdown-text>
        </div>
        ${surface
          ? html`<a2ui-surface .surface=${surface}></a2ui-surface>`
          : item.abstained
            ? html`<p class="foot">${ABSTAIN_MESSAGE}</p>`
            : nothing}
      </div>
    `;
  }

  private renderStandinBanner() {
    return html`
      <p class="note" data-testid="standin-banner">
        Running with stand-in heuristics (not a trained decision model or live extractor). Set
        DECISION_BACKEND and GEMINI_API_KEY on the server to switch to live models.
      </p>
    `;
  }

  private findSelectedChatTurn(): ChatMessageItem | undefined {
    const modelTurns = this._chatMessages.filter(item => item.role === 'model');
    if (modelTurns.length === 0) {
      return undefined;
    }
    if (this._selectedChatTraceId) {
      const match = modelTurns.find(item => item.id === this._selectedChatTraceId);
      if (match) {
        return match;
      }
    }
    return modelTurns[modelTurns.length - 1];
  }

  private async loadConfig(): Promise<void> {
    this._configAbort?.abort();
    const controller = new AbortController();
    this._configAbort = controller;

    try {
      const config = await fetchConfig(controller.signal);
      if (controller.signal.aborted) {
        return;
      }
      this._config = config;
      this._configError = '';
      this._mode = config.has_llm_key ? 'chat' : 'prose';
      if (this._mode === 'prose' && config.samples.length > 0 && !this._proseText) {
        this._proseText = config.samples[0].prose;
        void this.runProseUpgrade(this._proseText);
      }
    } catch (error) {
      if (isAbortError(error)) {
        return;
      }
      this._configError = formatErrorMessage(error);
    }
  }

  private selectChatMode = (): void => {
    if (!this._config?.has_llm_key) {
      return;
    }
    this._mode = 'chat';
  };

  private selectProseMode = (): void => {
    this._mode = 'prose';
    const samples = this._config?.samples ?? [];
    if (!this._proseText && samples.length > 0) {
      this._proseText = samples[0].prose;
      void this.runProseUpgrade(this._proseText);
    }
  };

  private handleProseInput = (event: Event): void => {
    const target = event.target as HTMLTextAreaElement;
    this._proseText = target.value;
    this.clearProseTimer();

    if (!this._proseText.trim()) {
      this._proseSeq += 1;
      this._proseAbort?.abort();
      this._proseSurfaceId = this._surfaceManager.applyProseResponse([]);
      this._proseAbstained = false;
      this._proseTrace = null;
      this._proseTimings = null;
      this._proseError = '';
      return;
    }

    const textSnapshot = this._proseText;
    this._proseTimer = window.setTimeout(() => {
      this._proseTimer = undefined;
      void this.runProseUpgrade(textSnapshot);
    }, PROSE_DEBOUNCE_MS);
  };

  private applySamplePreset(sample: SampleFixture): void {
    this.clearProseTimer();
    this._proseText = sample.prose;
    void this.runProseUpgrade(sample.prose, sample.prompt);
  }

  private async runProseUpgrade(text: string, userQuery = ''): Promise<void> {
    const reqSeq = ++this._proseSeq;
    this._proseAbort?.abort();
    const controller = new AbortController();
    this._proseAbort = controller;
    this._proseLoading = true;
    this._proseError = '';

    try {
      const response = await postProse(
        {text, user_query: userQuery, surface_id: `prose_preview_${reqSeq}`},
        controller.signal,
      );
      if (reqSeq !== this._proseSeq) {
        return;
      }
      this.applyProseSuccess(response);
    } catch (error) {
      if (isAbortError(error) || reqSeq !== this._proseSeq) {
        return;
      }
      this._proseSurfaceId = this._surfaceManager.applyProseResponse([]);
      this._proseAbstained = false;
      this._proseTrace = null;
      this._proseTimings = null;
      this._proseError = formatErrorMessage(error);
    } finally {
      if (reqSeq === this._proseSeq) {
        this._proseLoading = false;
      }
    }
  }

  private applyProseSuccess(response: UpgradeResponse): void {
    const messages = response.abstained ? [] : response.messages;
    this._proseSurfaceId = this._surfaceManager.applyProseResponse(messages);
    this._proseAbstained = response.abstained || this._proseSurfaceId === null;
    this._proseTrace = response.trace;
    this._proseTimings = response.timings;
    this._proseError = '';
  }

  private handleChatInput = (event: Event): void => {
    const target = event.target as HTMLInputElement;
    this._chatInput = target.value;
  };

  private handleChatSubmit = (event: Event): void => {
    event.preventDefault();
    const text = this._chatInput.trim();
    if (!text || this._chatLoading) {
      return;
    }
    this._chatInput = '';
    void this.sendChatMessage(text);
  };

  private async sendChatMessage(message: string): Promise<void> {
    const trimmed = message.trim();
    if (!trimmed || this._chatLoading) {
      return;
    }

    const history = this.buildHistoryPayload();
    const turnNumber = ++this._chatTurnSeq;
    const requestedSurfaceId = `card_turn_${turnNumber}`;
    const userItem: ChatMessageItem = {
      id: `user_turn_${turnNumber}`,
      role: 'user',
      text: trimmed,
      surfaceId: null,
      abstained: false,
      abstainCategory: 'none',
      reason: '',
      trace: null,
      timings: null,
    };

    this._chatMessages = [...this._chatMessages, userItem];
    this._chatLoading = true;
    this._chatError = '';
    this._chatAbort?.abort();
    const controller = new AbortController();
    this._chatAbort = controller;

    try {
      const response = await postChat(
        {message: trimmed, history, surface_id: requestedSurfaceId},
        controller.signal,
      );
      if (controller.signal.aborted) {
        return;
      }
      this.appendModelTurn(turnNumber, requestedSurfaceId, response);
    } catch (error) {
      if (isAbortError(error)) {
        return;
      }
      this._chatError = formatErrorMessage(error);
    } finally {
      this._chatLoading = false;
    }
  }

  private buildHistoryPayload(): ChatTurn[] {
    return this._chatMessages
      .slice(-MAX_CLIENT_HISTORY_TURNS)
      .map(item => ({role: item.role, text: item.text.slice(0, MAX_CLIENT_TEXT_CHARS)}));
  }

  private appendModelTurn(
    turnNumber: number,
    requestedSurfaceId: string,
    response: UpgradeResponse,
  ): void {
    const targetSurfaceId = response.surface_id ?? requestedSurfaceId;
    const hasSurface =
      !response.abstained && response.messages.length > 0
        ? this._surfaceManager.applyChatTurnMessages(targetSurfaceId, response.messages)
        : false;
    const itemId = `model_turn_${turnNumber}`;
    const modelItem: ChatMessageItem = {
      id: itemId,
      role: 'model',
      text: response.prose,
      surfaceId: hasSurface ? targetSurfaceId : null,
      abstained: response.abstained || !hasSurface,
      abstainCategory: response.abstain_category,
      reason: response.reason,
      trace: response.trace,
      timings: response.timings,
    };
    this._chatMessages = [...this._chatMessages, modelItem];
    this._selectedChatTraceId = itemId;
  }

  private clearProseTimer(): void {
    if (this._proseTimer !== undefined) {
      window.clearTimeout(this._proseTimer);
      this._proseTimer = undefined;
    }
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'card-dealer-shell': CardDealerShell;
  }
}
