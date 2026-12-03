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

/**
 * Pure-browser conversation store: wires A2UI `MessageProcessor`, the in-page
 * `RendererToAgentMessageProcessor`, `TurnRunner`, and `BridgeLog` together.
 */

import type {AppBridgeEvent, AppTimings} from '@a2ui-labs/app-bridge/host';
import {A2uiEmbeddedWebApp} from '@a2ui-labs/embedded-web-app';
import type {ReactCatalogComponent} from '@a2ui/react';
import {
  MessageProcessor,
  type ActionPayload,
  type AgentToRendererMessage,
  type Subscription,
} from '@a2ui/web_core/v1_0';

import {rendererCatalogs} from '../a2ui/catalogs';
import {GeminiModel, createBundledReplayModel, type ModelClient} from '../agent/gemini';
import {createDemoRendererMessageProcessor} from '../agent/mock_data';
import {buildAgentCatalogs, buildSystemPrompt} from '../agent/prompt';
import {
  Conversation,
  TurnRunner,
  actionPrompt,
  appErrorPrompt,
  type AppErrorReport,
  type TurnDebug,
  type TurnEvent,
} from '../agent/turn_runner';
import {
  clearApiKey,
  readApiKeySettings,
  saveApiKeySettings,
  saveRecordedMode,
  type ApiKeySettings,
} from './api_key';
import {BridgeLog} from './bridge_log';

export interface TurnState {
  readonly id: string;
  /** `repair` turns ask the agent to fix an app that failed in the browser. */
  readonly kind: 'prompt' | 'action' | 'repair';
  /** The prompt, or a humanized label for an action/repair. */
  readonly prompt: string;
  readonly status: 'streaming' | 'done' | 'error';
  readonly text: string;
  readonly surfaceIds: readonly string[];
  /** Set while the model is streaming an EmbeddedWebApp whose full source has not arrived yet. */
  readonly pendingApp: {readonly title: string | null; readonly height: number | null} | null;
  readonly retries: ReadonlyArray<{readonly attempt: number; readonly errors: readonly string[]}>;
  readonly error: string | null;
  readonly debug: TurnDebug | null;
  /** Whether the turn's EmbeddedWebApp frame has reported `ui/rendered`. */
  readonly appRendered: boolean;
  /** Timings the first app frame reported with `ui/rendered`. */
  readonly frameTimings: AppTimings | null;
  readonly model: string | null;
  readonly mode: 'live' | 'replay' | null;
  /** Problems the page saw after the agent answered: app errors, rejected messages. */
  readonly problems: readonly string[];
  /** Surfaces a later turn rewrote; they now render in that later turn. */
  readonly superseded: readonly string[];
}

const TURN_TIMEOUT_MS = 180_000;

function newConversationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function humanize(name: string): string {
  const words = name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1).toLowerCase();
}

/** Conversation store read by React through `useSyncExternalStore`. */
export class DemoSession {
  readonly conversationId = newConversationId();
  readonly processor: MessageProcessor<ReactCatalogComponent>;

  private readonly agentCatalogs = buildAgentCatalogs();
  private readonly rendererMessages = createDemoRendererMessageProcessor();
  private readonly conversation = new Conversation(this.conversationId);
  private readonly replayModel = createBundledReplayModel();
  private cachedSystemPrompt: string | null = null;

  private settings: ApiKeySettings = readApiKeySettings();
  private turns: readonly TurnState[] = [];
  private readonly bridgeLogs = new Map<string, BridgeLog>();
  private readonly listeners = new Set<() => void>();
  private activeTurnId: string | null = null;
  private activeAbort: AbortController | null = null;
  private activeTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private nextTurn = 1;

  /** The turn that owns each live surface, and its previous owner when deleted/replaced. */
  private readonly owner = new Map<string, string>();
  private readonly previousOwner = new Map<string, string>();
  /** Surfaces currently being restored after a failed attempt. */
  private readonly restoring = new Map<string, string>();
  /** Turns that already requested one automatic browser-error repair. */
  private readonly repairRequested = new Set<string>();
  /** One browser-error repair queued while a turn is streaming, flushed once it finishes. */
  private pendingRepair: {readonly turnId: string; readonly report: AppErrorReport} | null = null;
  private readonly subscriptions: Subscription[] = [];

  constructor() {
    this.processor = new MessageProcessor<ReactCatalogComponent>(
      rendererCatalogs,
      action => this.sendAction(action),
      {outboundListener: message => this.handleOutboundMessage(message)},
    );
    this.subscriptions.push(
      this.processor.model.onError.subscribe(error => {
        const code = error.code ?? 'ERROR';
        const surface = error.surfaceId ?? 'unknown';
        this.conversation.notes.push(`${code} on surface ${surface}: ${error.message}`);
      }),
      this.processor.model.onSurfaceCreated.subscribe(surface => this.surfaceCreated(surface.id)),
      this.processor.model.onSurfaceDeleted.subscribe(surfaceId => this.surfaceDeleted(surfaceId)),
    );
  }

  /** Aborts any active turn, unsubscribes model listeners, and clears subscribers when tearing down a session. */
  dispose(): void {
    this.disposed = true;
    this.pendingRepair = null;
    if (this.activeTimer !== null) {
      clearTimeout(this.activeTimer);
      this.activeTimer = null;
    }
    this.activeAbort?.abort();
    this.activeAbort = null;
    for (const subscription of this.subscriptions) {
      subscription.unsubscribe();
    }
    this.subscriptions.length = 0;
    this.listeners.clear();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getTurns = (): readonly TurnState[] => this.turns;

  getSettings = (): ApiKeySettings => this.settings;

  get busy(): boolean {
    return this.activeTurnId !== null;
  }

  /** Saves a pasted Gemini API key and model selection into `localStorage`. */
  updateApiKey(apiKey: string, model: string): void {
    this.settings = saveApiKeySettings({apiKey, model});
    this.notify();
  }

  /** Removes the stored Gemini API key and switches back to Recorded demo mode. */
  removeApiKey(): void {
    this.settings = clearApiKey(this.settings.model);
    this.notify();
  }

  /** Toggles between Recorded demo mode and Live Gemini mode (requires an API key). */
  setRecordedMode(recordedMode: boolean): void {
    this.settings = saveRecordedMode(recordedMode, this.settings);
    this.notify();
  }

  /** The live bridge log of a turn's embedded apps. */
  bridgeLog(turnId: string): BridgeLog {
    let log = this.bridgeLogs.get(turnId);
    if (!log) {
      log = new BridgeLog();
      this.bridgeLogs.set(turnId, log);
    }
    return log;
  }

  /** Sends a user prompt. */
  send(text: string): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed) {
      return Promise.resolve();
    }
    return this.runTurn('prompt', trimmed, trimmed, trimmed);
  }

  /** Sends a surface button press or in-app `dispatchAction` as a new turn. */
  sendAction(action: ActionPayload): Promise<void> {
    const record = action as unknown as Record<string, unknown>;
    return this.runTurn(
      'action',
      humanize(action.name),
      actionPrompt(record),
      `action:${action.name}`,
    );
  }

  /**
   * Records a browser app error on a turn and triggers at most one automatic
   * repair turn so a broken fix cannot loop.
   */
  recordAppError(turnId: string, report: AppErrorReport): void {
    if (this.disposed) {
      return;
    }
    this.addProblem(turnId, `The app failed (${report.phase}): ${report.message}`);
    // Runtime asset load errors are host deployment issues rather than agent code bugs.
    if (report.phase === 'load') {
      return;
    }
    const turn = this.turns.find(candidate => candidate.id === turnId);
    if (!turn || turn.kind === 'repair' || this.repairRequested.has(turnId)) {
      return;
    }
    this.repairRequested.add(turnId);
    if (this.busy) {
      this.pendingRepair ??= {turnId, report};
      return;
    }
    void this.runTurn(
      'repair',
      'Fix the app error',
      appErrorPrompt(report),
      `app_error:${report.surfaceId ?? ''}`,
    );
  }

  /** Records a bridge event from an embedded web app host element. */
  recordBridgeEvent(turnId: string, event: AppBridgeEvent): void {
    this.bridgeLog(turnId).record(event);
    if (event.type === 'rendered') {
      this.update(turnId, turn => ({
        ...turn,
        appRendered: true,
        frameTimings: turn.frameTimings ?? event.timings,
      }));
    }
  }

  private activeModel(): ModelClient {
    if (!this.settings.recordedMode && this.settings.apiKey) {
      return new GeminiModel({
        apiKey: this.settings.apiKey,
        model: this.settings.model,
      });
    }
    return this.replayModel;
  }

  private getSystemPrompt(): string {
    if (this.cachedSystemPrompt === null) {
      this.cachedSystemPrompt = buildSystemPrompt(this.agentCatalogs);
    }
    return this.cachedSystemPrompt;
  }

  private async runTurn(
    kind: TurnState['kind'],
    displayPrompt: string,
    userText: string,
    key: string,
  ): Promise<void> {
    if (this.disposed || this.activeTurnId) {
      return;
    }
    const id = `turn-${this.nextTurn++}`;
    this.activeTurnId = id;
    this.turns = [
      ...this.turns,
      {
        id,
        kind,
        prompt: displayPrompt,
        status: 'streaming',
        text: '',
        surfaceIds: [],
        pendingApp: null,
        retries: [],
        error: null,
        debug: null,
        appRendered: false,
        frameTimings: null,
        model: null,
        mode: null,
        problems: [],
        superseded: [],
      },
    ];
    this.notify();

    const abort = new AbortController();
    this.activeAbort = abort;
    const timer = setTimeout(() => abort.abort(), TURN_TIMEOUT_MS);
    this.activeTimer = timer;
    let finished = false;
    try {
      const runner = new TurnRunner(this.activeModel(), this.agentCatalogs, () =>
        this.getSystemPrompt(),
      );
      for await (const event of runner.run(this.conversation, userText, {
        key,
        signal: abort.signal,
      })) {
        if (this.disposed) {
          break;
        }
        finished ||= event.type === 'done';
        this.handleEvent(id, event);
      }
      if (this.disposed) {
        return;
      }
      this.update(id, turn => {
        if (turn.status !== 'streaming') {
          return turn;
        }
        if (finished) {
          for (const surfaceId of turn.surfaceIds) {
            this.previousOwner.delete(surfaceId);
          }
          return {...turn, status: 'done', pendingApp: null};
        }
        return {
          ...turn,
          status: 'error',
          pendingApp: null,
          error: 'The agent stopped answering before the turn ended.',
        };
      });
    } catch (error) {
      if (this.disposed) {
        return;
      }
      this.update(id, turn => ({
        ...turn,
        status: 'error',
        pendingApp: null,
        error: abort.signal.aborted
          ? 'The model took too long to answer.'
          : error instanceof Error
            ? error.message
            : String(error),
      }));
    } finally {
      clearTimeout(timer);
      if (this.activeTimer === timer) {
        this.activeTimer = null;
      }
      if (this.activeAbort === abort) {
        this.activeAbort = null;
      }
      this.activeTurnId = null;
      if (!this.disposed) {
        this.notify();
        if (this.pendingRepair) {
          const queued = this.pendingRepair;
          this.pendingRepair = null;
          const queuedTurn = this.turns.find(candidate => candidate.id === queued.turnId);
          if (queuedTurn?.status === 'done') {
            void this.runTurn(
              'repair',
              'Fix the app error',
              appErrorPrompt(queued.report),
              `app_error:${queued.report.surfaceId ?? ''}`,
            );
          }
        }
      }
    }
  }

  private handleEvent(turnId: string, event: TurnEvent): void {
    switch (event.type) {
      case 'turn':
        this.update(turnId, turn => ({...turn, model: event.model, mode: event.mode}));
        break;
      case 'text':
        this.update(turnId, turn => ({...turn, text: turn.text + event.text}));
        break;
      case 'a2ui':
        this.processA2ui(turnId, event.message);
        break;
      case 'app_pending':
        this.update(turnId, turn => ({
          ...turn,
          pendingApp: {title: event.title, height: event.height},
        }));
        break;
      case 'retry':
        this.update(turnId, turn => ({
          ...turn,
          text: '',
          pendingApp: null,
          retries: [...turn.retries, {attempt: event.attempt, errors: event.errors}],
        }));
        break;
      case 'restore_surface': {
        const current = this.owner.get(event.surfaceId);
        const target =
          current && current !== this.activeTurnId
            ? current
            : this.previousOwner.get(event.surfaceId);
        if (target) {
          this.restoring.set(event.surfaceId, target);
        }
        break;
      }
      case 'debug':
        this.update(turnId, turn => ({...turn, debug: event.debug}));
        break;
      case 'error':
        this.update(turnId, turn => ({
          ...turn,
          status: 'error',
          pendingApp: null,
          error: [event.message, ...(event.errors ?? [])].join('\n'),
        }));
        break;
      case 'done':
        break;
    }
  }

  private processA2ui(turnId: string, message: AgentToRendererMessage): void {
    try {
      this.processor.processMessages([message as never]);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      console.warn('[margin] Rejected A2UI message', message, error);
      this.addProblem(turnId, `The page rejected a message from the agent: ${reason}`);
      this.conversation.notes.push(`MESSAGE_REJECTED: ${reason}`);
      return;
    }
    const record = message as unknown as Record<string, unknown>;
    const body = (record['updateComponents'] ?? record['createSurface']) as
      | {components?: Array<{component?: string}>}
      | undefined;
    if (body?.components?.some(component => component.component === A2uiEmbeddedWebApp.name)) {
      this.update(turnId, turn => ({...turn, pendingApp: null}));
    }
  }

  /** Handles `callAgentFunction` messages in-browser via `RendererToAgentMessageProcessor`. */
  private handleOutboundMessage(message: unknown): void {
    if (!message || typeof message !== 'object') {
      return;
    }
    if ('error' in message) {
      const err = (message as {error?: {code?: string; surfaceId?: string; message?: string}})
        .error;
      if (err) {
        this.conversation.notes.push(
          `${err.code ?? 'ERROR'} on surface ${err.surfaceId ?? 'unknown'}: ${err.message ?? ''}`,
        );
      }
      return;
    }
    if (!('callAgentFunction' in message)) {
      return;
    }
    const call = (message as {callAgentFunction?: {functionCallId?: string} | null})
      .callAgentFunction;
    this.rendererMessages.processMessage(message).then(
      result => {
        if (this.disposed) {
          return;
        }
        if (result.replies.length > 0) {
          try {
            this.processor.processMessages(result.replies as never);
          } catch (error) {
            console.warn('[margin] Failed to apply agent function replies', error);
          }
        }
      },
      (error: unknown) => {
        if (this.disposed) {
          return;
        }
        const functionCallId = call?.functionCallId;
        if (typeof functionCallId !== 'string' || functionCallId.length === 0) {
          console.warn('[margin] Agent function call failed without functionCallId', error);
          return;
        }
        const reason = error instanceof Error ? error.message : String(error);
        try {
          this.processor.processMessages([
            {
              version: '1.0',
              agentFunctionResponse: {
                functionCallId,
                error: {code: 'EXECUTION_ERROR', message: reason},
              },
            } as never,
          ]);
        } catch (replyError) {
          console.warn('[margin] Failed to deliver agent function error reply', replyError);
        }
      },
    );
  }

  private addProblem(turnId: string, problem: string): void {
    this.update(turnId, turn =>
      turn.problems.includes(problem) ? turn : {...turn, problems: [...turn.problems, problem]},
    );
  }

  private surfaceCreated(surfaceId: string): void {
    const restoredTo = this.restoring.get(surfaceId);
    this.restoring.delete(surfaceId);
    const target = restoredTo ?? this.activeTurnId;
    if (!target) {
      return;
    }
    this.owner.set(surfaceId, target);
    this.update(target, turn => ({
      ...turn,
      surfaceIds: turn.surfaceIds.includes(surfaceId)
        ? turn.surfaceIds
        : [...turn.surfaceIds, surfaceId],
      superseded: turn.superseded.filter(id => id !== surfaceId),
    }));
    const before = this.previousOwner.get(surfaceId);
    if (!restoredTo && before && before !== target) {
      this.update(before, turn => ({...turn, superseded: [...turn.superseded, surfaceId]}));
    }
  }

  private surfaceDeleted(surfaceId: string): void {
    const turnId = this.owner.get(surfaceId);
    if (!turnId) {
      return;
    }
    if (this.restoring.get(surfaceId) === turnId) {
      this.notify();
      return;
    }
    this.owner.delete(surfaceId);
    if (turnId !== this.activeTurnId) {
      this.previousOwner.set(surfaceId, turnId);
    }
    this.update(turnId, turn => ({
      ...turn,
      surfaceIds: turn.surfaceIds.filter(id => id !== surfaceId),
    }));
  }

  private update(turnId: string, change: (turn: TurnState) => TurnState): void {
    let changed = false;
    this.turns = this.turns.map(turn => {
      if (turn.id !== turnId) {
        return turn;
      }
      const next = change(turn);
      changed ||= next !== turn;
      return next;
    });
    if (changed) {
      this.notify();
    }
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}
