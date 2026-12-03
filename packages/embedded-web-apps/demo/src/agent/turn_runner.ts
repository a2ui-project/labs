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
 * One conversation turn: model stream -> Express streaming compiler ->
 * `ReactAppTransformer` checks -> turn events.
 *
 * Keeps the renderer and agent state in sync:
 * - Rewriting a surface from an earlier turn deletes the old surface and
 *   re-parses the attempt against a clean `RendererState` without it.
 * - A failed attempt rolls back surfaces it created and restores surfaces from
 *   earlier turns from committed messages, then retries once on validation errors.
 */

import {EMBEDDED_WEB_APP_COMPONENT, ReactAppTransformer} from '@a2ui-labs/react-app-agent';
import {
  A2uiError,
  A2uiIntegrityError,
  ExpressFormat,
  RendererState,
  type ExpressResponseStream,
  type ResponsePart,
} from '@a2ui/agent';
import type {AgentToRendererMessage, CatalogApi} from '@a2ui/web_core/v1_0';

import {
  RecordingNotFoundError,
  emptyUsage,
  type ChatMessage,
  type ModelClient,
  type Usage,
} from './gemini';

/** First try plus one automatic retry on Express or EmbeddedWebApp validation errors. */
export const MAX_ATTEMPTS = 2;

const ENVELOPES = [
  'createSurface',
  'updateComponents',
  'updateDataModel',
  'deleteSurface',
] as const;
const OPEN_TAG = '<a2ui>';
const EMBEDDED_APP_CALL_RE = /\bEmbeddedWebApp\s*\(/g;
const TITLE_RE = /\btitle\s*=\s*"([^"\n]{0,80})"/;
const HEIGHT_RE = /\bheight\s*=\s*(\d{2,4})/;
const SURFACE_EXISTS_RE = /Surface (\S+) already exists/;

export interface EmbeddedAppDebugInfo {
  readonly surfaceId: string;
  readonly id: string;
  readonly title: string | null;
  readonly source: string;
  readonly dataPaths?: readonly string[];
  readonly functions?: readonly string[];
  readonly actions?: readonly string[];
}

export interface AttemptDebugInfo {
  readonly attempt: number;
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly express: string;
  readonly messageCount: number;
  readonly replacedSurfaces: readonly string[];
  readonly usage: Usage;
}

export interface TurnDebug {
  readonly turnId: string;
  readonly model: string;
  readonly mode: 'live' | 'replay';
  readonly express: string;
  readonly messages: readonly AgentToRendererMessage[];
  readonly embeddedApps: readonly EmbeddedAppDebugInfo[];
  readonly attempts: readonly AttemptDebugInfo[];
  readonly retries: number;
  readonly ok: boolean;
  readonly error: string | null;
  readonly usage: Usage;
}

export type TurnEvent =
  | {
      readonly type: 'turn';
      readonly turnId: string;
      readonly model: string;
      readonly mode: 'live' | 'replay';
    }
  | {readonly type: 'text'; readonly text: string}
  | {readonly type: 'a2ui'; readonly message: AgentToRendererMessage; readonly attempt: number}
  | {
      readonly type: 'app_pending';
      readonly attempt: number;
      readonly index: number;
      readonly title: string | null;
      readonly height: number | null;
    }
  | {readonly type: 'retry'; readonly attempt: number; readonly errors: readonly string[]}
  | {readonly type: 'restore_surface'; readonly surfaceId: string}
  | {readonly type: 'debug'; readonly debug: TurnDebug}
  | {readonly type: 'error'; readonly message: string; readonly errors?: readonly string[]}
  | {readonly type: 'done'; readonly turnId: string; readonly ok: boolean};

export interface AppErrorReport {
  readonly surfaceId: string | null;
  readonly componentId: string | null;
  readonly phase: string;
  readonly message: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The surface an A2UI message targets, if any. */
export function surfaceOf(message: AgentToRendererMessage): string | null {
  const record = message as unknown as Record<string, unknown>;
  for (const envelope of ENVELOPES) {
    const body = record[envelope];
    if (isRecord(body) && typeof body['surfaceId'] === 'string') {
      return body['surfaceId'];
    }
  }
  return null;
}

function deleteSurfaceMessage(surfaceId: string): AgentToRendererMessage {
  return {
    version: '1.0',
    deleteSurface: {surfaceId},
  } as unknown as AgentToRendererMessage;
}

/** Key-order-independent JSON serialization matching `JSON.stringify` semantics for `undefined`. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(item => (item === undefined ? 'null' : canonicalJson(item))).join(',')}]`;
  }
  if (isRecord(value)) {
    const entries = Object.keys(value)
      .filter(key => value[key] !== undefined)
      .sort()
      .map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function newTurnId(): string {
  if (typeof crypto !== 'undefined') {
    if (typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID().replaceAll('-', '').slice(0, 12);
    }
    if (typeof crypto.getRandomValues === 'function') {
      const bytes = crypto.getRandomValues(new Uint8Array(6));
      return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    }
  }
  return Math.random().toString(16).slice(2, 14).padEnd(12, '0');
}

/** Conversation state kept across turns. */
export class Conversation {
  readonly id: string;
  readonly history: ChatMessage[] = [];
  /** Every A2UI message committed by successful turns, to rebuild renderer state. */
  committed: AgentToRendererMessage[] = [];
  /** Problems reported by the page since the last turn, prepended once to the next user message. */
  readonly notes: string[] = [];

  constructor(id: string, options: {readonly notes?: readonly string[]} = {}) {
    this.id = id;
    if (options.notes) {
      this.notes.push(...options.notes);
    }
  }

  /** Surfaces created by successful turns and not yet deleted. */
  surfaceIds(): Set<string> {
    const alive = new Set<string>();
    for (const message of this.committed) {
      const surfaceId = surfaceOf(message);
      if (surfaceId === null) {
        continue;
      }
      const record = message as unknown as Record<string, unknown>;
      if ('createSurface' in record) {
        alive.add(surfaceId);
      } else if ('deleteSurface' in record) {
        alive.delete(surfaceId);
      }
    }
    return alive;
  }

  /** Records a successful attempt; replaced surfaces drop their earlier messages. */
  commit(messages: readonly AgentToRendererMessage[], replaced: ReadonlySet<string>): void {
    this.committed = this.committed.filter(message => {
      const surfaceId = surfaceOf(message);
      return surfaceId === null || !replaced.has(surfaceId);
    });
    this.committed.push(...messages);
  }
}

interface AttemptState {
  readonly number: number;
  readonly raw: string[];
  emittedTextLength: number;
  sent: AgentToRendererMessage[];
  readonly replaced: Set<string>;
  embeddedApps: EmbeddedAppDebugInfo[];
  pendingApps: number;
  readonly errors: string[];
  retryable: boolean;
  aborted: boolean;
  usage: Usage;
}

function createAttempt(number: number): AttemptState {
  return {
    number,
    raw: [],
    emittedTextLength: 0,
    sent: [],
    replaced: new Set(),
    embeddedApps: [],
    pendingApps: 0,
    errors: [],
    retryable: true,
    aborted: false,
    usage: emptyUsage(),
  };
}

function attemptText(attempt: AttemptState): string {
  return attempt.raw.join('');
}

function attemptToDebug(attempt: AttemptState): AttemptDebugInfo {
  return {
    attempt: attempt.number,
    ok: attempt.errors.length === 0,
    errors: [...attempt.errors],
    express: attemptText(attempt),
    messageCount: attempt.sent.length,
    replacedSurfaces: [...attempt.replaced].sort(),
    usage: {...attempt.usage},
  };
}

interface ParseSession {
  readonly stream: ExpressResponseStream;
  readonly transformer: ReactAppTransformer;
}

/** User message sent to the model when the user triggers an A2UI action. */
export function actionPrompt(action: Readonly<Record<string, unknown>>): string {
  const context = JSON.stringify(action['context'] ?? {});
  return (
    `[action] The user pressed \`${String(action['name'] ?? '')}\` on surface` +
    ` \`${String(action['surfaceId'] ?? '')}\` (component \`${String(action['sourceComponentId'] ?? '')}\`)` +
    ` with these values: ${context}`
  );
}

/** User message asking the model to repair an EmbeddedWebApp that failed in the browser. */
export function appErrorPrompt(appError: AppErrorReport): string {
  return (
    `[app error] The EmbeddedWebApp \`${appError.componentId || '?'}\` on surface` +
    ` \`${appError.surfaceId ?? ''}\` failed in the browser during` +
    ` ${appError.phase || 'run'}: ${appError.message}\n` +
    'Fix the app: write that EmbeddedWebApp component again under the same id and' +
    ' surface, without `root`, so only that component changes. Reply with one' +
    ' short sentence and the fix.'
  );
}

/** User message asking the model to fix validation errors from attempt 1. */
export function retryPrompt(errors: readonly string[]): string {
  const listed = errors.map(error => `- ${error}`).join('\n');
  return (
    'Your previous response could not be shown because of these problems:\n' +
    `${listed}\n\nWrite the whole response again with these problems fixed,` +
    ' and keep everything else the same.'
  );
}

function prependNotes(
  conversation: Conversation,
  userText: string,
): {readonly text: string; readonly includedNotes: number} {
  if (conversation.notes.length === 0) {
    return {text: userText, includedNotes: 0};
  }
  const notes = conversation.notes.map(note => `- ${note}`).join('\n');
  return {
    text: `[client notes] Since your last answer, the page reported:\n${notes}\n\n${userText}`,
    includedNotes: conversation.notes.length,
  };
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  return (
    Boolean(signal?.aborted) ||
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

function errorLines(error: Error): string[] {
  const lines = error.message
    .split(/\r?\n/)
    .map(line => line.replace(/^[\s\-•]+|[\s\-•]+$/g, ''))
    .filter(Boolean);
  return lines.length > 0 ? lines : [error.name || 'Error'];
}

function extractComponents(
  message: AgentToRendererMessage,
): Array<readonly [surfaceId: string, component: Record<string, unknown>]> {
  const record = message as unknown as Record<string, unknown>;
  const found: Array<readonly [string, Record<string, unknown>]> = [];
  for (const envelope of ['createSurface', 'updateComponents'] as const) {
    const body = record[envelope];
    if (!isRecord(body) || !Array.isArray(body['components'])) {
      continue;
    }
    const surfaceId = String(body['surfaceId'] ?? '');
    for (const component of body['components']) {
      if (isRecord(component)) {
        found.push([surfaceId, component]);
      }
    }
  }
  return found;
}

function stringArray(value: unknown): string[] | undefined {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : undefined;
}

/** Runs conversation turns against a model client, catalog set, and system prompt. */
export class TurnRunner {
  private readonly format: ExpressFormat;
  private readonly catalogs: readonly CatalogApi[];
  private readonly resolveSystemPrompt: () => string;
  private cachedSystemPrompt: string | null = null;

  constructor(
    readonly model: ModelClient,
    catalogs: readonly CatalogApi[],
    systemPrompt: string | (() => string),
  ) {
    this.catalogs = [...catalogs];
    this.format = new ExpressFormat([...catalogs], {version: '1.0'});
    this.resolveSystemPrompt =
      typeof systemPrompt === 'function' ? systemPrompt : () => systemPrompt;
  }

  private getSystemPrompt(): string {
    if (this.cachedSystemPrompt === null) {
      this.cachedSystemPrompt = this.resolveSystemPrompt();
    }
    return this.cachedSystemPrompt;
  }

  /** Runs one turn and yields its events, always ending with `debug` and `done`. */
  async *run(
    conversation: Conversation,
    userText: string,
    options: {readonly key: string; readonly signal?: AbortSignal},
  ): AsyncGenerator<TurnEvent, void, void> {
    const turnId = newTurnId();
    const attempts: AttemptState[] = [];
    let finalAttempt: AttemptState | null = null;
    let failure: string | null = null;
    const {text: message, includedNotes} = prependNotes(conversation, userText);

    yield {type: 'turn', turnId, model: this.model.name, mode: this.model.mode};

    let history: ChatMessage[] = [...conversation.history, {role: 'user', text: message}];

    for (let number = 1; number <= MAX_ATTEMPTS; number++) {
      const attempt = createAttempt(number);
      attempts.push(attempt);
      for await (const event of this.streamAttempt(
        conversation,
        history,
        attempt,
        options.key,
        options.signal,
      )) {
        yield event;
      }

      if (attempt.errors.length === 0) {
        finalAttempt = attempt;
        break;
      }

      for (const event of this.rollback(conversation, attempt)) {
        yield event;
      }

      if (number < MAX_ATTEMPTS && attempt.retryable && !options.signal?.aborted) {
        yield {type: 'retry', attempt: number + 1, errors: [...attempt.errors]};
        history = [
          ...history,
          {role: 'model', text: attemptText(attempt)},
          {role: 'user', text: retryPrompt(attempt.errors)},
        ];
        continue;
      }

      failure = attempt.aborted
        ? 'The model took too long to answer.'
        : attempt.retryable
          ? "The model's response failed validation twice."
          : `The turn failed: ${attempt.errors[0]}`;
      yield {
        type: 'error',
        message: failure,
        errors: attempt.aborted ? [] : [...attempt.errors],
      };
      break;
    }

    if (finalAttempt !== null) {
      if (includedNotes > 0) {
        conversation.notes.splice(0, includedNotes);
      }
      conversation.history.push(
        {role: 'user', text: message},
        {role: 'model', text: attemptText(finalAttempt)},
      );
      conversation.commit(finalAttempt.sent, finalAttempt.replaced);
    }

    const shown = finalAttempt ?? attempts.at(-1) ?? null;
    const totalUsage: Usage = {
      promptTokens: attempts.reduce((sum, a) => sum + a.usage.promptTokens, 0),
      outputTokens: attempts.reduce((sum, a) => sum + a.usage.outputTokens, 0),
      thoughtsTokens: attempts.reduce((sum, a) => sum + a.usage.thoughtsTokens, 0),
    };
    const debug: TurnDebug = {
      turnId,
      model: this.model.name,
      mode: this.model.mode,
      express: shown ? attemptText(shown) : '',
      messages: shown ? [...shown.sent] : [],
      embeddedApps: shown ? [...shown.embeddedApps] : [],
      attempts: attempts.map(attemptToDebug),
      retries: Math.max(0, attempts.length - 1),
      ok: finalAttempt !== null,
      error: failure,
      usage: totalUsage,
    };

    yield {type: 'debug', debug};
    yield {type: 'done', turnId, ok: finalAttempt !== null};
  }

  private async *streamAttempt(
    conversation: Conversation,
    history: readonly ChatMessage[],
    attempt: AttemptState,
    key: string,
    signal?: AbortSignal,
  ): AsyncGenerator<TurnEvent, void, void> {
    let parse = this.openParse(conversation, attempt.replaced);
    let call;
    try {
      const systemPrompt = this.model.mode === 'live' ? this.getSystemPrompt() : '';
      call = this.model.stream({
        systemPrompt,
        history,
        key,
        attempt: attempt.number,
        signal,
      });
    } catch (error) {
      if (isAbortError(error, signal)) {
        attempt.aborted = true;
        attempt.retryable = false;
        attempt.errors.push('The model took too long to answer.');
        return;
      }
      attempt.errors.push(
        error instanceof RecordingNotFoundError
          ? error.message
          : error instanceof Error
            ? `${error.name}: ${error.message}`
            : String(error),
      );
      attempt.retryable = false;
      return;
    }

    attempt.usage = call.usage;
    const chunks = call.chunks;
    try {
      for await (const chunk of chunks) {
        if (signal?.aborted) {
          attempt.aborted = true;
          attempt.retryable = false;
          attempt.errors.push('The model took too long to answer.');
          return;
        }
        attempt.raw.push(chunk);
        const advanced = this.advance(conversation, parse, attempt, chunk);
        parse = advanced.parse;
        for (const event of advanced.events) {
          yield event;
        }
        const pending = TurnRunner.pendingApp(attempt);
        if (pending !== null) {
          yield pending;
        }
      }
      if (signal?.aborted) {
        attempt.aborted = true;
        attempt.retryable = false;
        attempt.errors.push('The model took too long to answer.');
        return;
      }
      const finished = this.advance(conversation, parse, attempt, null);
      parse = finished.parse;
      for (const event of finished.events) {
        yield event;
      }
    } catch (error) {
      if (isAbortError(error, signal)) {
        attempt.aborted = true;
        attempt.retryable = false;
        attempt.errors.push('The model took too long to answer.');
      } else if (error instanceof A2uiError) {
        attempt.errors.push(...errorLines(error));
      } else {
        const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
        attempt.errors.push(message);
        attempt.retryable = false;
      }
    } finally {
      await chunks.return?.(undefined);
    }
  }

  private openParse(conversation: Conversation, exclude: ReadonlySet<string>): ParseSession {
    const state = new RendererState([...this.catalogs]);
    const committed = conversation.committed.filter(message => {
      const surfaceId = surfaceOf(message);
      return surfaceId === null || !exclude.has(surfaceId);
    });
    if (committed.length > 0) {
      state.apply(committed);
    }
    const stream = this.format.createParser().openStream({state}) as ExpressResponseStream;
    const transformer = new ReactAppTransformer({onError: 'raise'});
    transformer.transformCatalogs(this.catalogs);
    return {stream, transformer};
  }

  private advance(
    conversation: Conversation,
    parse: ParseSession,
    attempt: AttemptState,
    chunk: string | null,
  ): {events: TurnEvent[]; parse: ParseSession} {
    try {
      const parts = chunk !== null ? parse.stream.feed(chunk) : parse.stream.close();
      const events = this.handleParts(parts, parse.transformer, attempt);
      for (const event of events) {
        if (event.type === 'text') {
          attempt.emittedTextLength += event.text.length;
        }
      }
      return {events, parse};
    } catch (error) {
      if (!(error instanceof A2uiIntegrityError)) {
        throw error;
      }
      const match = SURFACE_EXISTS_RE.exec(error.message);
      const surfaceId = match ? match[1].replace(/\.+$/, '') : null;
      if (
        surfaceId === null ||
        attempt.replaced.has(surfaceId) ||
        !conversation.surfaceIds().has(surfaceId)
      ) {
        throw error;
      }

      attempt.replaced.add(surfaceId);
      const events: TurnEvent[] = [
        {type: 'a2ui', message: deleteSurfaceMessage(surfaceId), attempt: attempt.number},
      ];
      attempt.sent = attempt.sent.filter(message => surfaceOf(message) !== surfaceId);
      const already = new Map<string, number>();
      for (const message of attempt.sent) {
        const key = canonicalJson(message);
        already.set(key, (already.get(key) ?? 0) + 1);
      }
      const sentBefore = [...attempt.sent];
      const embeddedAppsBefore = [...attempt.embeddedApps];
      attempt.sent = [];
      attempt.embeddedApps = [];

      const previouslyEmitted = attempt.emittedTextLength;
      let reparsedTextLength = 0;

      try {
        const nextParse = this.openParse(conversation, attempt.replaced);
        const reparsedParts = [
          ...nextParse.stream.feed(attemptText(attempt)),
          ...(chunk === null ? nextParse.stream.close() : []),
        ];
        for (const event of this.handleParts(reparsedParts, nextParse.transformer, attempt)) {
          if (event.type === 'a2ui') {
            const key = canonicalJson(event.message);
            const count = already.get(key) ?? 0;
            if (count > 0) {
              already.set(key, count - 1);
              continue;
            }
          } else if (event.type === 'text') {
            const skip = Math.max(0, previouslyEmitted - reparsedTextLength);
            reparsedTextLength += event.text.length;
            const fresh = event.text.slice(skip);
            if (fresh) {
              events.push({type: 'text', text: fresh});
            }
            continue;
          }
          events.push(event);
        }
        attempt.emittedTextLength = Math.max(previouslyEmitted, reparsedTextLength);
        for (const message of sentBefore) {
          const key = canonicalJson(message);
          const count = already.get(key) ?? 0;
          if (count > 0) {
            already.set(key, count - 1);
            attempt.sent.push(message);
          }
        }
        return {events, parse: nextParse};
      } catch (reparseError) {
        attempt.sent = sentBefore;
        attempt.embeddedApps = embeddedAppsBefore;
        throw reparseError;
      }
    }
  }

  private rollback(conversation: Conversation, attempt: AttemptState): TurnEvent[] {
    const existing = conversation.surfaceIds();
    const touched = new Set<string>();
    for (const message of attempt.sent) {
      const surfaceId = surfaceOf(message);
      if (surfaceId !== null) {
        touched.add(surfaceId);
      }
    }
    for (const surfaceId of attempt.replaced) {
      touched.add(surfaceId);
    }

    const events: TurnEvent[] = [];
    for (const surfaceId of touched) {
      if (!existing.has(surfaceId)) {
        events.push({
          type: 'a2ui',
          message: deleteSurfaceMessage(surfaceId),
          attempt: attempt.number,
        });
        continue;
      }
      events.push({type: 'restore_surface', surfaceId});
      events.push({
        type: 'a2ui',
        message: deleteSurfaceMessage(surfaceId),
        attempt: attempt.number,
      });
      for (const message of conversation.committed) {
        if (surfaceOf(message) === surfaceId) {
          events.push({type: 'a2ui', message, attempt: attempt.number});
        }
      }
    }
    return events;
  }

  private handleParts(
    parts: readonly ResponsePart[],
    transformer: ReactAppTransformer,
    attempt: AttemptState,
  ): TurnEvent[] {
    const events: TurnEvent[] = [];
    for (const part of parts) {
      if (part.type === 'text') {
        if (part.text) {
          events.push({type: 'text', text: part.text});
        }
        continue;
      }
      for (const message of transformer.transformToTransport(part.a2ui)) {
        attempt.sent.push(message);
        events.push({type: 'a2ui', message, attempt: attempt.number});
        for (const [surfaceId, component] of extractComponents(message)) {
          if (component['component'] !== EMBEDDED_WEB_APP_COMPONENT) {
            continue;
          }
          attempt.embeddedApps.push({
            surfaceId,
            id: typeof component['id'] === 'string' ? component['id'] : '',
            title: typeof component['title'] === 'string' ? component['title'] : null,
            source: typeof component['source'] === 'string' ? component['source'] : '',
            dataPaths: stringArray(component['dataPaths']),
            functions: stringArray(component['functions']),
            actions: stringArray(component['actions']),
          });
        }
      }
    }
    return events;
  }

  private static pendingApp(attempt: AttemptState): TurnEvent | null {
    const text = attemptText(attempt);
    const start = text.indexOf(OPEN_TAG);
    if (start < 0) {
      return null;
    }
    const calls = [...text.slice(start).matchAll(EMBEDDED_APP_CALL_RE)];
    if (calls.length <= attempt.pendingApps) {
      return null;
    }
    attempt.pendingApps = calls.length;
    const last = calls[calls.length - 1];
    const headStart = start + (last.index ?? 0) + last[0].length;
    const head = text.slice(headStart, headStart + 240);
    const titleMatch = TITLE_RE.exec(head);
    const heightMatch = HEIGHT_RE.exec(head);
    return {
      type: 'app_pending',
      attempt: attempt.number,
      index: calls.length - 1,
      title: titleMatch ? titleMatch[1] : null,
      height: heightMatch ? Number(heightMatch[1]) : null,
    };
  }
}
