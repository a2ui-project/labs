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

import {SignalWatcher} from '@lit-labs/signals';
import {provide} from '@lit/context';
import {LitElement, css, html, nothing} from 'lit';
import {customElement, state} from 'lit/decorators.js';
import {repeat} from 'lit/directives/repeat.js';

import {Context, basicCatalog} from '@a2ui/lit/v0_9';
import {renderMarkdown} from '@a2ui/markdown-it';
import type {MarkdownRenderer, MarkdownRendererOptions} from '@a2ui/web_core/catalogs/basic/v1';
import * as v0_9 from '@a2ui/web_core/v0_9';
import {
  injectBasicCatalogStyles,
  basicCatalog as v1BasicCatalog,
  type ProcessableMessagePayload,
} from '@a2ui/web_core/v1_0';

import {ApiError, TypeaheadApiClient} from './api-client.js';
import {
  AGENDA_VALID_PATH,
  OutboundRpcController,
  type RpcErrorInfo,
  typeaheadRpcCatalog,
} from './rpc-catalog.js';
import {typeaheadThemeSheet} from './theme.js';
import './trace-panel.js';
import {
  DEFAULT_THRESHOLD,
  SURFACE_ID,
  TIGHT_BUDGET_MS,
  type BatchTrace,
  type DecisionRow,
  type ExtractorMeta,
  type FallbackResponse,
  type LockState,
  type ModelMeta,
  type TurnMode,
  type TypeaheadRequest,
  type TypeaheadResponse,
  type ValidationTrace,
  type VoiceMode,
} from './types.js';
import {SCRIPTED_VOICE_SENTENCE, VoiceController} from './voice-controller.js';

type ThemePreference = 'auto' | 'light' | 'dark';

const EXAMPLE_SENTENCE = SCRIPTED_VOICE_SENTENCE;
const EXAMPLE_BAD_AGENDA = 'Team offsite ideas';
const EXAMPLE_GOOD_AGENDA = 'Launch checklist review';
const DEFAULT_FOOTER = 'Every step is a decision call. No LLM in the loop.';
const SENT_FOOTER = 'Built entirely by decisions. This is where your agent’s LLM would run, once.';
const DEFAULT_SUBTITLE =
  'Each pause sends one batch of questions to a decision model. Real A2UI v1.0 messages ' +
  'assemble the card with no LLM in the loop until fallback or Send.';
const LLM_EXTRACTOR_SUBTITLE =
  'Each pause sends one batch of questions to a decision model. Candidate extraction uses an ' +
  'LLM fallback; real A2UI v1.0 messages assemble the card.';
const LLM_EXTRACTOR_FOOTER =
  'Decision calls bind the card; candidate extraction uses Flash-Lite LLM fallback.';
const LLM_EXTRACTOR_SENT_FOOTER =
  'Card assembled with Flash-Lite candidate extraction and decision calls. ' +
  'This is where your agent’s LLM would run.';
const KEYSTROKE_DEBOUNCE_MS = 40;

const INITIAL_LOCK: LockState = {
  lockedTemplate: null,
  lockedPrefix: '',
  surfaceMounted: false,
  videoVisible: false,
  routerSkipped: false,
};

const INITIAL_MODEL: ModelMeta = {
  backend: 'standin',
  modelId: 'connecting...',
  isStandin: true,
};

function adoptSheet(target: Document | ShadowRoot | null, sheet: CSSStyleSheet): void {
  if (!target || !Array.isArray(target.adoptedStyleSheets)) return;
  if (!target.adoptedStyleSheets.includes(sheet)) {
    target.adoptedStyleSheets = [...target.adoptedStyleSheets, sheet];
  }
}

function errorMessageOf(err: unknown, fallback: string): string {
  if (err instanceof ApiError) return `${err.message} (${err.code})`;
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

/**
 * Top-level Lit shell hosting the Typeahead A2UI v1.0 demo, live decision
 * trace panel, server-side RPC validation, pruned-catalog Express fallback,
 * and dual-mode voice transcription.
 */
@customElement('typeahead-shell')
export class TypeaheadShell extends SignalWatcher(LitElement) {
  @provide({context: Context.markdown})
  markdownRenderer: MarkdownRenderer = (value: string, options?: MarkdownRendererOptions) => {
    return Promise.resolve(renderMarkdown(value, options as Record<string, unknown> | undefined));
  };

  static override styles = css`
    :host {
      display: block;
      color: var(--ink, #131a2a);
      font-family: var(--display, system-ui, sans-serif);
    }

    main {
      max-width: 1040px;
      margin: 0 auto;
      padding: 28px 20px 52px;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }

    header {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    h1 {
      margin: 0;
      font-size: clamp(22px, 3.4vw, 32px);
      font-weight: 800;
      letter-spacing: -0.02em;
      line-height: 1.2;
    }

    .sub {
      margin: 0;
      color: var(--mute, #5a6478);
      max-width: 68ch;
      font-size: 15px;
    }

    .meta {
      display: flex;
      flex-wrap: wrap;
      gap: 8px 10px;
      align-items: center;
      font-size: 13px;
      color: var(--mute, #5a6478);
    }

    .pill {
      font: 500 12px var(--mono, ui-monospace, monospace);
      border: 1px solid var(--line, #d9dee8);
      border-radius: 999px;
      padding: 2px 10px;
      background: var(--panel, #ffffff);
      color: var(--ink, #131a2a);
    }

    .pill.warn {
      border-color: var(--slow, #a65d00);
      color: var(--slow, #a65d00);
      background: var(--slow-soft, #fbefdc);
    }

    .pill.live {
      border-color: var(--accent, #1f4fd8);
      color: var(--accent, #1f4fd8);
      background: var(--accent-soft, #e6ecfd);
    }

    .controls {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      margin-left: auto;
    }

    .toggle-btn {
      font: 600 12px var(--mono, ui-monospace, monospace);
      border: 1px solid var(--line, #d9dee8);
      border-radius: 999px;
      padding: 3px 10px;
      background: var(--panel, #ffffff);
      color: var(--ink, #131a2a);
      cursor: pointer;
    }

    .toggle-btn[aria-pressed='true'] {
      border-color: var(--accent, #1f4fd8);
      background: var(--accent-soft, #e6ecfd);
      color: var(--accent, #1f4fd8);
    }

    .bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px 10px;
      border: 2px solid var(--accent, #1f4fd8);
      border-radius: 14px;
      padding: 8px 10px 8px 14px;
      background: var(--panel, #ffffff);
    }

    .bar .lab {
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.07em;
      text-transform: uppercase;
      color: var(--accent, #1f4fd8);
      border: 1px solid var(--accent, #1f4fd8);
      border-radius: 999px;
      padding: 2px 10px;
      white-space: nowrap;
    }

    .bar input {
      flex: 1 1 220px;
      min-width: 0;
      border: 0;
      background: transparent;
      color: inherit;
      font: 600 18px/1.35 var(--display, system-ui, sans-serif);
      outline: none;
      padding: 6px 0;
    }

    .bar-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      align-items: center;
    }

    .btn {
      background: var(--accent, #1f4fd8);
      color: var(--accent-ink, #ffffff);
      border: 0;
      border-radius: 9px;
      padding: 7px 12px;
      font: 700 13.5px var(--display, system-ui, sans-serif);
      cursor: pointer;
      white-space: nowrap;
    }

    .btn.ghost {
      background: var(--panel, #ffffff);
      color: var(--ink, #131a2a);
      border: 1px solid var(--line, #d9dee8);
    }

    .btn.active {
      border-color: var(--bad, #b3261e);
      color: var(--bad, #b3261e);
    }

    .btn:disabled {
      opacity: 0.4;
      cursor: not-allowed;
    }

    button:focus-visible,
    input:focus-visible {
      outline: 2px solid var(--accent, #1f4fd8);
      outline-offset: 2px;
    }

    .split {
      display: grid;
      grid-template-columns: 1.15fr 1fr;
      gap: 20px;
      align-items: start;
    }

    .surface-col {
      display: flex;
      flex-direction: column;
      gap: 10px;
      min-width: 0;
    }

    .surface {
      border: 1px dashed var(--line, #d9dee8);
      border-radius: 14px;
      padding: 16px;
      min-height: 340px;
      display: flex;
      flex-direction: column;
      align-items: stretch;
      justify-content: center;
      background: var(--panel, #ffffff);
    }

    .ghost-note {
      margin: 0 auto;
      color: var(--mute, #5a6478);
      font-size: 14.5px;
      text-align: center;
      max-width: 36ch;
    }

    .fallback-meta {
      margin-top: 8px;
      font: 500 12px var(--mono, ui-monospace, monospace);
      color: var(--mute, #5a6478);
    }

    .error-banner {
      margin: 0;
      padding: 10px 12px;
      border-radius: 10px;
      border: 1px solid var(--bad, #b3261e);
      background: color-mix(in srgb, var(--bad, #b3261e) 10%, transparent);
      color: var(--bad, #b3261e);
      font-size: 13.5px;
    }

    .note {
      margin: 0;
      font-size: 13px;
      color: var(--mute, #5a6478);
      border-left: 3px solid var(--slow, #a65d00);
      padding-left: 10px;
    }

    @media (max-width: 820px) {
      .split {
        grid-template-columns: 1fr;
      }

      .controls {
        margin-left: 0;
      }
    }

    @media (max-width: 480px) {
      main {
        padding: 16px 12px 36px;
        gap: 12px;
      }

      .bar {
        padding: 8px 10px;
      }

      .bar input {
        font-size: 16px;
        flex-basis: 100%;
      }

      .bar-actions {
        width: 100%;
      }

      .surface {
        padding: 12px;
        min-height: 280px;
      }
    }
  `;

  @state() private _text = '';
  @state() private _mode: TurnMode = 'empty';
  @state() private _lock: LockState = {...INITIAL_LOCK};
  @state() private _model: ModelMeta = {...INITIAL_MODEL};
  @state() private _threshold = DEFAULT_THRESHOLD;
  @state() private _rows: DecisionRow[] = [];
  @state() private _validationRow: DecisionRow | null = null;
  @state() private _questionCount = 0;
  @state() private _latencyMs = 0;
  @state() private _routerSkipped = false;
  @state() private _batches = 0;
  @state() private _llmCalls = 0;
  @state() private _agendaValid = false;
  @state() private _tightBudget = false;
  @state() private _theme: ThemePreference = 'auto';
  @state() private _voiceMode: VoiceMode = 'idle';
  @state() private _fallbackPending = false;
  @state() private _fallbackLabel = '';
  @state() private _errorBanner: string | null = null;
  @state() private _footerText = DEFAULT_FOOTER;
  @state() private _playingExample = false;
  @state() private _extractor: ExtractorMeta | null = null;
  @state() private _extractorMs = 0;
  @state() private _extractorCached = false;

  private readonly _api: TypeaheadApiClient;
  private readonly _processor: v0_9.MessageProcessor<v0_9.ComponentApi>;
  private readonly _rpc: OutboundRpcController;
  private readonly _voice: VoiceController;
  private _inputTimer: ReturnType<typeof setTimeout> | null = null;
  private _playbackRunId = 0;
  private _fallbackAvailable = false;
  private _fallbackSurfaceMounted = false;
  private _lastBoundAgenda = '';

  constructor(deps?: {apiClient?: TypeaheadApiClient; voiceController?: VoiceController}) {
    super();
    this._api = deps?.apiClient ?? new TypeaheadApiClient();
    this._processor = new v0_9.MessageProcessor<v0_9.ComponentApi>(
      [basicCatalog, v1BasicCatalog, typeaheadRpcCatalog],
      async (action: v0_9.A2uiClientAction): Promise<void> => {
        if (action.name === 'send_invite') {
          this.#handleSendComplete();
        }
      },
      {
        outboundListener: (message: unknown) => {
          this._rpc.handleOutbound(message);
        },
      },
    );
    this._rpc = new OutboundRpcController({
      processor: this._processor,
      apiClient: this._api,
      onValidationTrace: (trace: ValidationTrace) => this.#onValidationTrace(trace),
      onValidationCleared: () => {
        this._validationRow = null;
        this._agendaValid = false;
      },
      onValidationPending: () => {
        this._agendaValid = false;
      },
      onError: (err: RpcErrorInfo) => this.#onRpcError(err),
    });
    this._voice =
      deps?.voiceController ??
      new VoiceController({
        onTranscript: (text: string) => this.#onVoiceTranscript(text),
        onModeChange: (mode: VoiceMode) => {
          this._voiceMode = mode;
        },
        onError: (message: string) => {
          this._errorBanner = message;
        },
      });
  }

  /** Exposes the A2UI message processor for tests and diagnostics. */
  get processor(): v0_9.MessageProcessor<v0_9.ComponentApi> {
    return this._processor;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    injectBasicCatalogStyles();
    adoptSheet(document, typeaheadThemeSheet);
    this.#adoptShadowStyles();
    this.addEventListener('keydown', this.#onKeyDown);
    void this.#loadHealth();
  }

  protected override firstUpdated(): void {
    this.#adoptShadowStyles();
  }

  override disconnectedCallback(): void {
    this.removeEventListener('keydown', this.#onKeyDown);
    this.#cancelTimersAndActivity();
    super.disconnectedCallback();
  }

  #adoptShadowStyles(): void {
    if (!this.shadowRoot) return;
    injectBasicCatalogStyles(this.shadowRoot);
    adoptSheet(this.shadowRoot, typeaheadThemeSheet);
  }

  #cancelTimersAndActivity(): void {
    this._playbackRunId += 1;
    this._playingExample = false;
    if (this._inputTimer !== null) {
      clearTimeout(this._inputTimer);
      this._inputTimer = null;
    }
    this._api.cancelFallback();
    this._rpc.clearPending();
    this._voice.stop();
  }

  async #loadHealth(): Promise<void> {
    try {
      const health = await this._api.fetchHealth();
      this._model = health.model;
      this._threshold = health.threshold;
      this._fallbackAvailable = health.fallbackAvailable;
      this._voice.setGeminiLiveAvailable(health.geminiLiveAvailable);
      this._extractor = health.extractor ?? null;
      this.#refreshDefaultFooter();
    } catch {
      this._model = {
        backend: 'offline',
        modelId: 'server unreachable',
        isStandin: false,
      };
    }
  }

  #onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      if (this._voiceMode !== 'idle' || this._playingExample) {
        this._playbackRunId += 1;
        this._playingExample = false;
        this._voice.stop();
      }
    }
  };

  #onComposerInput = (event: Event): void => {
    if (this._playingExample) {
      this._playbackRunId += 1;
      this._playingExample = false;
    }
    const input = event.target as HTMLInputElement;
    this.#setTextAndSchedule(input.value);
  };

  #onComposerKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Enter' && this._agendaValid) {
      event.preventDefault();
      this.#handleSendComplete();
    }
  };

  #setTextAndSchedule(nextText: string): void {
    this._text = nextText;
    this._errorBanner = null;
    this._fallbackLabel = '';
    this._fallbackPending = false;
    this._footerText = this.#defaultFooter();
    this._api.cancelFallback();

    if (this._inputTimer !== null) {
      clearTimeout(this._inputTimer);
    }
    this._inputTimer = setTimeout(() => {
      this._inputTimer = null;
      this.#enqueueCurrentText();
    }, KEYSTROKE_DEBOUNCE_MS);
  }

  #buildRequest(): TypeaheadRequest {
    return {
      text: this._text,
      lockedTemplate: this._lock.lockedTemplate,
      lockedPrefix: this._lock.lockedPrefix,
      surfaceMounted: this._lock.surfaceMounted,
      videoVisible: this._lock.videoVisible,
      latencyBudgetMs: this._tightBudget ? TIGHT_BUDGET_MS : null,
    };
  }

  #enqueueCurrentText(): void {
    this._api.enqueueTypeahead(() => this.#buildRequest(), {
      onResult: (res: TypeaheadResponse) => this.#applyTurnResponse(res),
      onError: (err: unknown) => {
        this._errorBanner = errorMessageOf(err, 'Decision request failed.');
      },
    });
  }

  #applyTurnResponse(res: TypeaheadResponse): void {
    const wasMounted = this._lock.surfaceMounted;
    this._errorBanner = null;
    this._model = res.model;
    this._mode = res.mode;
    this._lock = res.lock;
    this.#applyTrace(res.trace);
    this.#countExtractorLlmCall(res.trace);

    if (res.trace.questionCount > 0) {
      this._batches += 1;
    }
    if (wasMounted && !res.lock.surfaceMounted) {
      this._rpc.clearPending(SURFACE_ID);
      this._validationRow = null;
      this._agendaValid = false;
      this._lastBoundAgenda = '';
    }
    if (this._fallbackSurfaceMounted) {
      this._fallbackSurfaceMounted = false;
      if (this._processor.model.surfacesMap.has(SURFACE_ID)) {
        this._processor.model.deleteSurface(SURFACE_ID);
      }
    }
    const messagesToApply = this.#filterRedundantAgendaUpdates(res.messages);
    if (messagesToApply.length > 0) {
      this._processor.processMessages(messagesToApply as unknown as ProcessableMessagePayload);
    }
    if (res.mode === 'fallback') {
      this.#scheduleFallback(res.trace.keptComponents);
    } else {
      this._api.cancelFallback();
      this._fallbackPending = false;
      this._fallbackLabel = '';
    }
  }

  #shouldApplyMessage(msg: TypeaheadResponse['messages'][number]): boolean {
    const update = msg['updateDataModel'] as {path?: unknown; value?: unknown} | undefined;
    if (!update || typeof update !== 'object') return true;
    if (update.path === '/' && update.value && typeof update.value === 'object') {
      const agenda = (update.value as Record<string, unknown>)['agenda'];
      if (typeof agenda === 'string') this._lastBoundAgenda = agenda;
      return true;
    }
    if (update.path !== '/agenda' || typeof update.value !== 'string') return true;
    if (update.value === this._lastBoundAgenda) return false;
    this._lastBoundAgenda = update.value;
    return true;
  }

  #filterRedundantAgendaUpdates(
    messages: TypeaheadResponse['messages'],
  ): TypeaheadResponse['messages'] {
    return messages.filter(msg => this.#shouldApplyMessage(msg));
  }

  #applyTrace(trace: BatchTrace): void {
    this._rows = trace.rows;
    this._questionCount = trace.questionCount;
    this._latencyMs = trace.latencyMs;
    this._routerSkipped = trace.routerSkipped;
    this._threshold = trace.threshold;
    if (trace.extractor) {
      this._extractor = trace.extractor;
    }
    this._extractorMs = trace.extractorMs ?? 0;
    this._extractorCached = Boolean(trace.extractorCached);
    this.#refreshDefaultFooter();
  }

  /** Counts an LLM call when the turn ran an LLM extractor instead of reusing its cache. */
  #countExtractorLlmCall(trace: BatchTrace): void {
    if (trace.extractor?.usesLlm === true && !trace.extractorCached) {
      this._llmCalls += 1;
    }
  }

  #usesLlmExtractor(): boolean {
    return this._extractor?.usesLlm === true;
  }

  #headerSubtitle(): string {
    return this.#usesLlmExtractor() ? LLM_EXTRACTOR_SUBTITLE : DEFAULT_SUBTITLE;
  }

  #defaultFooter(): string {
    return this.#usesLlmExtractor() ? LLM_EXTRACTOR_FOOTER : DEFAULT_FOOTER;
  }

  #sentFooter(): string {
    return this.#usesLlmExtractor() ? LLM_EXTRACTOR_SENT_FOOTER : SENT_FOOTER;
  }

  /**
   * Re-derives the footer when it still shows a default line, so a change of
   * extractor never leaves a stale claim about LLM use on screen. Footers set by
   * fallback or Send stay as they are.
   */
  #refreshDefaultFooter(): void {
    if (this._footerText === DEFAULT_FOOTER || this._footerText === LLM_EXTRACTOR_FOOTER) {
      this._footerText = this.#defaultFooter();
    }
  }

  /** The extractor name for the trace panel badge, or `''` when no extraction ran. */
  #extractorBadgeLabel(): string {
    if (!this._extractor) return '';
    const ran = this._extractorCached || this._extractorMs > 0 || this._mode === 'card';
    return ran ? this._extractor.backend : '';
  }

  #scheduleFallback(keptComponents: string[]): void {
    this._fallbackLabel = '';
    const promptText = this._text.trim();
    if (!promptText) return;
    if (!this._fallbackAvailable) {
      this._fallbackPending = false;
      this._footerText =
        'No template matched. Set GEMINI_API_KEY to enable live A2UI Express fallback.';
      return;
    }
    this._fallbackPending = true;
    this._api.scheduleFallback(
      {
        text: promptText,
        keptComponents,
        surfaceId: SURFACE_ID,
      },
      {
        onStart: () => {
          this._fallbackPending = true;
        },
        onResult: (res: FallbackResponse) => {
          this._fallbackPending = false;
          this._llmCalls += 1;
          this._fallbackLabel = `Express LLM fallback (${res.model}) · ${Math.round(res.llmMs)} ms`;
          this._footerText = `No template matched. A2UI Express wrote this screen in ${Math.round(res.llmMs)} ms.`;
          if (res.messages.length > 0) {
            if (this._processor.model.surfacesMap.has(SURFACE_ID)) {
              this._processor.model.deleteSurface(SURFACE_ID);
            }
            this._processor.processMessages(res.messages as unknown as ProcessableMessagePayload);
            this._fallbackSurfaceMounted = this._processor.model.surfacesMap.has(SURFACE_ID);
          }
        },
        onError: (err: unknown) => {
          this._fallbackPending = false;
          this._errorBanner = errorMessageOf(err, 'Express fallback failed.');
        },
      },
    );
  }

  #onValidationTrace(trace: ValidationTrace): void {
    this._batches += 1;
    this._validationRow = trace.row;
    this._agendaValid = trace.ok === true;
    if (trace.errorCode === 'RATE_LIMITED') {
      this._errorBanner = 'Validation rate limit reached. Try again in a few seconds.';
    } else if (trace.errorCode) {
      this._errorBanner = trace.message || `Validation failed (${trace.errorCode}).`;
    } else {
      this._errorBanner = null;
    }
  }

  #onRpcError(err: RpcErrorInfo): void {
    this._agendaValid = false;
    this._errorBanner =
      err.code === 'RATE_LIMITED'
        ? 'Validation rate limit reached. Try again in a few seconds.'
        : err.message || `Validation error (${err.code}).`;
  }

  #onVoiceTranscript(text: string): void {
    this.#setTextAndSchedule(text);
  }

  #handleSendComplete = (): void => {
    if (!this._agendaValid) return;
    this._footerText = this.#sentFooter();
  };

  #toggleTightBudget = (): void => {
    this._tightBudget = !this._tightBudget;
    if (this._text.trim()) {
      this.#enqueueCurrentText();
    }
  };

  #cycleTheme = (): void => {
    const order: ThemePreference[] = ['auto', 'light', 'dark'];
    const next = order[(order.indexOf(this._theme) + 1) % order.length];
    this._theme = next;
    if (next === 'auto') {
      document.documentElement.removeAttribute('data-theme');
    } else {
      document.documentElement.setAttribute('data-theme', next);
    }
  };

  #toggleLiveVoice = async (): Promise<void> => {
    if (this._voiceMode === 'gemini-live' || this._voiceMode === 'web-speech') {
      this._voice.stop();
      return;
    }
    this._playbackRunId += 1;
    this._playingExample = false;
    this._errorBanner = null;
    await this._voice.startLive();
  };

  #playVoiceExample = (): void => {
    if (this._voiceMode === 'scripted') {
      this._voice.stop();
      return;
    }
    this.#resetDemoState();
    this._voice.playScriptedVoice();
  };

  #playTypingExample = async (): Promise<void> => {
    const runId = ++this._playbackRunId;
    this.#resetDemoState();
    this._playingExample = true;
    const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

    for (let i = 1; i <= EXAMPLE_SENTENCE.length; i += 1) {
      if (this._playbackRunId !== runId) return;
      this.#setTextAndSchedule(EXAMPLE_SENTENCE.slice(0, i));
      await wait(65);
    }
    await wait(700);
    if (this._playbackRunId !== runId) return;

    await this.#driveAgendaText(EXAMPLE_BAD_AGENDA, runId);
    await wait(1400);
    if (this._playbackRunId !== runId) return;

    await this.#driveAgendaText(EXAMPLE_GOOD_AGENDA, runId);
    if (this._playbackRunId === runId) {
      this._playingExample = false;
    }
  };

  async #driveAgendaText(value: string, runId: number): Promise<void> {
    if (this._playbackRunId !== runId) return;
    if (!this._processor.model.surfacesMap.has(SURFACE_ID)) return;
    this._processor.processMessages([
      {
        version: '1.0',
        updateDataModel: {surfaceId: SURFACE_ID, path: '/agenda', value},
      },
    ] as unknown as ProcessableMessagePayload);
  }

  #resetDemoState(): void {
    this._api.resetSequence();
    this._api.cancelFallback();
    this._rpc.clearPending();
    this._voice.stop();
    for (const sid of Array.from(this._processor.model.surfacesMap.keys())) {
      this._processor.model.deleteSurface(sid);
    }
    this._text = '';
    this._mode = 'empty';
    this._lock = {...INITIAL_LOCK};
    this._rows = [];
    this._validationRow = null;
    this._questionCount = 0;
    this._latencyMs = 0;
    this._routerSkipped = false;
    this._extractorMs = 0;
    this._extractorCached = false;
    this._batches = 0;
    this._llmCalls = 0;
    this._agendaValid = false;
    this._lastBoundAgenda = '';
    this._fallbackPending = false;
    this._fallbackSurfaceMounted = false;
    this._fallbackLabel = '';
    this._errorBanner = null;
    // The extractor is a server setting, so it survives a demo reset.
    this._footerText = this.#defaultFooter();
  }

  #renderGhostState() {
    if (this._mode === 'fallback') {
      return html`<p class="ghost-note" id="ghost">
        ${this._fallbackPending
          ? 'No template matched. Writing screen with A2UI Express...'
          : this._fallbackAvailable
            ? 'No template covers this yet. A2UI Express writes this screen from the pruned catalog.'
            : 'No template covers this yet. Set GEMINI_API_KEY to enable live A2UI Express fallback.'}
      </p>`;
    }
    if (this._mode === 'text_only') {
      return html`<p class="ghost-note" id="ghost">Plain text is enough for this.</p>`;
    }
    return html`<p class="ghost-note" id="ghost">
      No screen yet. Start typing, speak, or play the example.
    </p>`;
  }

  #renderSurface() {
    const surfaces = Array.from(this._processor.model.surfacesMap.entries());
    if (surfaces.length === 0) {
      return this.#renderGhostState();
    }
    return html`
      ${repeat(
        surfaces,
        ([surfaceId]) => surfaceId,
        ([, surface]) => html`<a2ui-surface .surface=${surface}></a2ui-surface>`,
      )}
      ${this._fallbackLabel ? html`<p class="fallback-meta">${this._fallbackLabel}</p>` : nothing}
    `;
  }

  #renderHeader() {
    const batchWord = this._batches === 1 ? 'batch' : 'batches';
    const llmWord = this._llmCalls === 1 ? 'LLM call' : 'LLM calls';
    return html`
      <header>
        <h1>A screen that forms while you type</h1>
        <p class="sub" id="subtitle">${this.#headerSubtitle()}</p>
        <div class="meta">
          <span class="pill ${this._model.isStandin ? 'warn' : ''}" id="model-pill">
            model: ${this._model.modelId}
          </span>
          ${this._extractor
            ? html`<span class="pill ${this._extractor.usesLlm ? 'warn' : ''}" id="extractor-pill">
                extractor: ${this._extractor.modelId}
              </span>`
            : nothing}
          ${this._voiceMode === 'gemini-live'
            ? html`<span class="pill live" id="voice-live-pill">Listening · Gemini Live</span>`
            : nothing}
          <span class="pill" id="threshold-pill">threshold: ${this._threshold.toFixed(2)}</span>
          <span id="stats"> ${this._batches} ${batchWord} · ${this._llmCalls} ${llmWord} </span>
          <div class="controls">
            <button
              type="button"
              class="toggle-btn"
              id="budget-toggle"
              aria-pressed=${this._tightBudget ? 'true' : 'false'}
              @click=${this.#toggleTightBudget}
            >
              ${this._tightBudget ? 'Budget: 350 ms' : 'Budget: normal'}
            </button>
            <button type="button" class="toggle-btn" id="theme-toggle" @click=${this.#cycleTheme}>
              Theme: ${this._theme}
            </button>
          </div>
        </div>
      </header>
    `;
  }

  #renderComposer() {
    const isListening = this._voiceMode !== 'idle';
    const liveAvailable = this._voice.isLiveVoiceAvailable();
    const micTooltip = this._voice.getUnavailableTooltip() ?? 'Toggle live voice transcription';
    const liveActive = this._voiceMode === 'gemini-live' || this._voiceMode === 'web-speech';
    return html`
      <div class="bar">
        <span class="lab" id="mode-lab">${isListening ? 'Listening' : 'Typing'}</span>
        <input
          id="composer-input"
          type="text"
          autocomplete="off"
          aria-label="Your request"
          placeholder=${EXAMPLE_SENTENCE}
          .value=${this._text}
          @input=${this.#onComposerInput}
          @keydown=${this.#onComposerKeyDown}
        />
        <div class="bar-actions">
          <button
            type="button"
            class="btn ghost ${liveActive ? 'active' : ''}"
            id="voice-btn"
            ?disabled=${!liveAvailable}
            title=${micTooltip}
            aria-pressed=${liveActive ? 'true' : 'false'}
            @click=${this.#toggleLiveVoice}
          >
            ${liveActive ? 'Stop mic' : 'Voice'}
          </button>
          <button
            type="button"
            class="btn ghost"
            id="play-voice-btn"
            @click=${this.#playVoiceExample}
          >
            ${this._voiceMode === 'scripted' ? 'Stop voice' : 'Play voice'}
          </button>
          <button type="button" class="btn ghost" id="play-btn" @click=${this.#playTypingExample}>
            Play example
          </button>
          <button
            type="button"
            class="btn"
            id="send-btn"
            ?disabled=${!this._agendaValid}
            @click=${this.#handleSendComplete}
          >
            Send
          </button>
        </div>
      </div>
    `;
  }

  override render() {
    return html`
      <main>
        ${this.#renderHeader()} ${this.#renderComposer()}
        <div class="split">
          <div class="surface-col">
            ${this._errorBanner
              ? html`<p class="error-banner" role="alert" id="error-banner">
                  ${this._errorBanner}
                </p>`
              : nothing}
            <section class="surface" id="surface" aria-live="polite">
              ${this.#renderSurface()}
            </section>
          </div>
          <decision-trace-panel
            .rows=${this._rows}
            .validationRow=${this._validationRow}
            .questionCount=${this._questionCount}
            .latencyMs=${this._latencyMs}
            .routerSkipped=${this._routerSkipped}
            .threshold=${this._threshold}
            .extractorMs=${this._extractorMs}
            .extractorCached=${this._extractorCached}
            .extractorLabel=${this.#extractorBadgeLabel()}
            .footerText=${this._footerText}
          ></decision-trace-panel>
        </div>
        <p class="note" id="standin-banner" ?hidden=${!this._model.isStandin}>
          This is running on the rule-based stand-in, not a decision model. Set
          DECISION_BACKEND=gemini or DECISION_BACKEND=jev to run on a real model. Never quote
          stand-in latency numbers.
        </p>
      </main>
    `;
  }
}

export {AGENDA_VALID_PATH};
