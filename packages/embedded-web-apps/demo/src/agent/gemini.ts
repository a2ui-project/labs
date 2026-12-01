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

/** Model clients: live browser Gemini streaming via `@google/genai`, and recorded replay. */

import {GoogleGenAI, ThinkingLevel} from '@google/genai';

import appErrorRecording from './recordings/app_error.json';
import loanRecording from './recordings/loan.json';
import salesRecording from './recordings/sales.json';
import tripRecording from './recordings/trip.json';

export const DEFAULT_MODEL = 'gemini-4-hydrogen';

export const AVAILABLE_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
  'gemini-4-neon',
  'gemini-4-carbon',
] as const;

export interface GeminiModelOption {
  readonly id: string;
  readonly displayName?: string;
}

export const DEFAULT_MODEL_OPTIONS: readonly GeminiModelOption[] = [
  {id: 'gemini-4-hydrogen', displayName: 'Gemini 4 Hydrogen'},
  {id: 'gemini-3.8-flash', displayName: 'Gemini 3.8 Flash'},
  {id: 'gemini-3.5-flash-lite', displayName: 'Gemini 3.5 Flash-Lite'},
  {id: 'gemini-4-neon', displayName: 'Gemini 4 Neon'},
  {id: 'gemini-4-carbon', displayName: 'Gemini 4 Carbon'},
];

const RECOMMENDED_MODEL_ORDER: readonly string[] = [
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-4-argon',
];

const RECOMMENDED_RANK = new Map<string, number>(
  RECOMMENDED_MODEL_ORDER.map((id, index) => [id, index]),
);

const EXCLUDED_MODEL_RE =
  /(?:-tts|-image|nano-banana|-transcribe|-robotics|-computer-use|-native-audio|-live|-embedding|-customtools|-latest$|^gemini-omni)/i;

const VERSION_RE = /^gemini-(\d+)(?:\.(\d+))?/i;

const MAX_LISTED_MODELS = 500;

export interface RawGeminiModel {
  readonly name?: string;
  readonly displayName?: string;
  readonly supportedActions?: readonly string[];
  readonly supportedGenerationMethods?: readonly string[];
}

function redactSecret(error: unknown, secret: string): unknown {
  if (error instanceof DOMException && error.name === 'AbortError') {
    return error;
  }
  if (!secret) {
    return error;
  }
  if (error instanceof Error && error.message.includes(secret)) {
    const sanitized = new Error(error.message.replaceAll(secret, '[redacted]'));
    sanitized.name = error.name;
    return sanitized;
  }
  if (typeof error === 'string' && error.includes(secret)) {
    return error.replaceAll(secret, '[redacted]');
  }
  return error;
}

function parseVersion(id: string): readonly [major: number, minor: number] {
  const match = VERSION_RE.exec(id);
  if (!match) {
    return [-1, -1];
  }
  return [Number(match[1]), match[2] !== undefined ? Number(match[2]) : 0];
}

/**
 * Filters raw Gemini API model entries to general-purpose `generateContent` Gemini models
 * suitable for UI generation and sorts recommended flagship models to the top.
 */
export function filterAndSortGeminiModels(
  rawModels: Iterable<RawGeminiModel>,
): GeminiModelOption[] {
  const byId = new Map<string, GeminiModelOption>();
  for (const raw of rawModels) {
    const id = (raw.name ?? '').trim().replace(/^models\//, '');
    if (!id || !id.startsWith('gemini-') || EXCLUDED_MODEL_RE.test(id)) {
      continue;
    }
    const actions = raw.supportedActions ?? raw.supportedGenerationMethods;
    if (!Array.isArray(actions) || !actions.includes('generateContent')) {
      continue;
    }
    const displayName = raw.displayName?.trim() || undefined;
    const existing = byId.get(id);
    if (!existing || (!existing.displayName && displayName)) {
      byId.set(id, displayName ? {id, displayName} : {id});
    }
  }

  return [...byId.values()].sort((a, b) => {
    const rankA = RECOMMENDED_RANK.get(a.id);
    const rankB = RECOMMENDED_RANK.get(b.id);
    if (rankA !== undefined || rankB !== undefined) {
      if (rankA === undefined) {
        return 1;
      }
      if (rankB === undefined) {
        return -1;
      }
      return rankA - rankB;
    }
    const [majorA, minorA] = parseVersion(a.id);
    const [majorB, minorB] = parseVersion(b.id);
    if (majorA !== majorB) {
      return majorB - majorA;
    }
    if (minorA !== minorB) {
      return minorB - minorA;
    }
    return a.id.localeCompare(b.id);
  });
}

export interface ListGeminiModelsOptions {
  /** Override client creation in unit tests. */
  readonly createClient?: (apiKey: string) => {
    readonly models: {
      list(params?: {
        readonly config?: {readonly pageSize?: number; readonly abortSignal?: AbortSignal};
      }): Promise<AsyncIterable<RawGeminiModel>>;
    };
  };
}

/**
 * Queries the Gemini API (`models.list`) directly from the browser using the user's BYOK key
 * to discover general-purpose Gemini models available in their region.
 */
export async function listAvailableGeminiModels(
  apiKey: string,
  signal?: AbortSignal,
  options: ListGeminiModelsOptions = {},
): Promise<GeminiModelOption[]> {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    throw new Error('A Gemini API key is required to list available models.');
  }
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  const client = options.createClient
    ? options.createClient(trimmedKey)
    : new GoogleGenAI({apiKey: trimmedKey});
  const rawModels: RawGeminiModel[] = [];
  try {
    const pager = await client.models.list({
      config: {
        pageSize: 100,
        ...(signal ? {abortSignal: signal} : {}),
      },
    });
    for await (const model of pager) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      rawModels.push(model as RawGeminiModel);
      if (rawModels.length >= MAX_LISTED_MODELS) {
        break;
      }
    }
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    return filterAndSortGeminiModels(rawModels);
  } catch (error) {
    throw redactSecret(error, trimmedKey);
  }
}

export interface ChatMessage {
  readonly role: 'user' | 'model';
  readonly text: string;
}

export interface Usage {
  promptTokens: number;
  outputTokens: number;
  thoughtsTokens: number;
}

export function emptyUsage(): Usage {
  return {promptTokens: 0, outputTokens: 0, thoughtsTokens: 0};
}

export interface ModelCall {
  readonly chunks: AsyncGenerator<string, void, void>;
  readonly usage: Usage;
}

export interface ModelStreamRequest {
  readonly systemPrompt: string;
  readonly history: readonly ChatMessage[];
  readonly key: string;
  readonly attempt: number;
  readonly signal?: AbortSignal;
}

export interface ModelClient {
  readonly name: string;
  readonly mode: 'live' | 'replay';
  stream(request: ModelStreamRequest): ModelCall;
}

/** Raised by {@link ReplayModel} when a prompt has no bundled recording (not retryable). */
export class RecordingNotFoundError extends Error {
  constructor(key: string) {
    super(
      `No recorded response for ${JSON.stringify(key)}. Add a Gemini API key in the header to run custom prompts live, or pick one of the starter demos.`,
    );
    this.name = 'RecordingNotFoundError';
  }
}

/** Normalizes a prompt into the lookup key recordings are stored under. */
export function recordingKey(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

export interface GeminiModelOptions {
  readonly apiKey: string;
  readonly model?: string;
  readonly thinkingLevel?: ThinkingLevel | null;
}

/** Streams directly from the Gemini API in the browser using the user's BYOK key. */
export class GeminiModel implements ModelClient {
  readonly name: string;
  readonly mode = 'live' as const;
  readonly thinkingLevel: ThinkingLevel | null;
  private readonly apiKey: string;
  private readonly client: GoogleGenAI;

  constructor(options: GeminiModelOptions) {
    const apiKey = options.apiKey.trim();
    if (!apiKey) {
      throw new Error('A Gemini API key is required for live mode.');
    }
    this.apiKey = apiKey;
    this.name = options.model?.trim() || DEFAULT_MODEL;
    this.client = new GoogleGenAI({apiKey});
    this.thinkingLevel =
      options.thinkingLevel !== undefined
        ? options.thinkingLevel
        : this.name.startsWith('gemini-3') || this.name.startsWith('gemini-4')
          ? ThinkingLevel.LOW
          : null;
  }

  stream(request: ModelStreamRequest): ModelCall {
    const usage = emptyUsage();
    return {
      chunks: this.streamChunks(request, usage),
      usage,
    };
  }

  private redactApiKey(error: unknown): unknown {
    return redactSecret(error, this.apiKey);
  }

  private async *streamChunks(
    request: ModelStreamRequest,
    usage: Usage,
  ): AsyncGenerator<string, void, void> {
    const contents = request.history.map(message => ({
      role: message.role,
      parts: [{text: message.text}],
    }));
    try {
      const stream = await this.client.models.generateContentStream({
        model: this.name,
        contents,
        config: {
          systemInstruction: request.systemPrompt,
          ...(this.thinkingLevel !== null
            ? {thinkingConfig: {thinkingLevel: this.thinkingLevel}}
            : {}),
          ...(request.signal ? {abortSignal: request.signal} : {}),
        },
      });
      for await (const chunk of stream) {
        if (request.signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        const meta = chunk.usageMetadata;
        if (meta) {
          usage.promptTokens = meta.promptTokenCount ?? usage.promptTokens;
          usage.outputTokens = meta.candidatesTokenCount ?? usage.outputTokens;
          usage.thoughtsTokens = meta.thoughtsTokenCount ?? usage.thoughtsTokens;
        }
        if (chunk.text) {
          yield chunk.text;
        }
      }
      if (request.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
    } catch (error) {
      throw this.redactApiKey(error);
    }
  }
}

export interface RecordedChunk {
  readonly t?: number;
  readonly text: string;
}

export interface RecordedEntry {
  readonly key: string;
  readonly attempt?: number;
  readonly model?: string;
  readonly chunks: readonly RecordedChunk[];
  readonly usage?: {
    readonly promptTokens?: number;
    readonly outputTokens?: number;
    readonly thoughtsTokens?: number;
  };
}

export interface RecordingDocument {
  readonly entries: readonly RecordedEntry[];
}

interface IndexedRecording {
  readonly chunks: readonly string[];
  readonly offsetsMs: readonly number[];
  readonly usage: Usage;
  readonly model: string;
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, {once: true});
  });
}

/** Replays bundled recorded model responses chunk by chunk with scaled timing. */
export class ReplayModel implements ModelClient {
  readonly name: string;
  readonly mode = 'replay' as const;
  private readonly speed: number;
  private readonly entries = new Map<string, IndexedRecording>();

  constructor(documents: readonly RecordingDocument[], options: {readonly speed?: number} = {}) {
    this.speed = options.speed ?? 8;
    let modelName = DEFAULT_MODEL;
    for (const document of documents) {
      for (const entry of document.entries) {
        const key = `${recordingKey(entry.key)}\0${entry.attempt ?? 1}`;
        const indexed: IndexedRecording = {
          chunks: entry.chunks.map(chunk => chunk.text),
          offsetsMs: entry.chunks.map(chunk => Number(chunk.t ?? 0)),
          usage: {
            promptTokens: entry.usage?.promptTokens ?? 0,
            outputTokens: entry.usage?.outputTokens ?? 0,
            thoughtsTokens: entry.usage?.thoughtsTokens ?? 0,
          },
          model: entry.model ?? DEFAULT_MODEL,
        };
        if (this.entries.size === 0) {
          modelName = indexed.model;
        }
        this.entries.set(key, indexed);
      }
    }
    this.name = modelName;
  }

  stream(request: ModelStreamRequest): ModelCall {
    const lookupKey = `${recordingKey(request.key)}\0${request.attempt}`;
    const recording = this.entries.get(lookupKey);
    if (!recording) {
      throw new RecordingNotFoundError(request.key);
    }
    const usage: Usage = {...recording.usage};
    return {
      chunks: this.replayChunks(recording, request.signal),
      usage,
    };
  }

  private async *replayChunks(
    recording: IndexedRecording,
    signal?: AbortSignal,
  ): AsyncGenerator<string, void, void> {
    const started = performance.now();
    for (let i = 0; i < recording.chunks.length; i++) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      if (Number.isFinite(this.speed) && this.speed > 0) {
        const targetMs = recording.offsetsMs[i] / this.speed;
        const waitMs = targetMs - (performance.now() - started);
        if (waitMs > 0) {
          await sleepAbortable(waitMs, signal);
        }
      }
      yield recording.chunks[i];
    }
  }
}

export const BUNDLED_RECORDINGS: readonly RecordingDocument[] = [
  loanRecording as RecordingDocument,
  salesRecording as RecordingDocument,
  tripRecording as RecordingDocument,
  appErrorRecording as RecordingDocument,
];

/** Builds a replay model backed by the bundled starter use case recordings. */
export function createBundledReplayModel(speed = 8): ReplayModel {
  return new ReplayModel(BUNDLED_RECORDINGS, {speed});
}
