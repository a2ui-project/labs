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

import {Catalog as V1Catalog, type ProcessableMessagePayload} from '@a2ui/web_core/v1_0';

import {
  AGENDA_PREDICATE_NAME,
  RPC_CATALOG_ID,
  type A2uiMessage,
  type RpcFunctionResponse,
  type ValidationTrace,
} from './types.js';

/** Quiet period before an agent function call is sent, in milliseconds. */
export const DEFAULT_RPC_DEBOUNCE_MS = 350;

/** Data model path holding whether the agenda passed validation. */
export const AGENDA_VALID_PATH = '/agendaValid';

const SUPERSEDED_MESSAGE = 'Superseded by newer RPC call.';
const CLEARED_MESSAGE = 'Cancelled pending RPC call.';
const TRANSPORT_FAILED_MESSAGE = 'RPC transport failed.';
const NO_RESPONSE_MESSAGE = 'Agent returned no RPC response.';
const INVALID_RESPONSE_MESSAGE = 'Agent returned an invalid RPC response.';

/**
 * Catalog declaring the agent functions that the typeahead card may call.
 *
 * It holds only the function signature. The predicate itself runs on the
 * server, so its rubric never reaches the browser. Register this catalog with
 * the `MessageProcessor` next to the basic catalogs.
 */
export const typeaheadRpcCatalog = V1Catalog.fromJson({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: RPC_CATALOG_ID,
  protocolVersion: '1.0',
  catalogId: RPC_CATALOG_ID,
  components: {},
  functions: {
    [AGENDA_PREDICATE_NAME]: {
      type: 'object',
      description: 'Checks whether the meeting agenda is on topic.',
      returnType: 'boolean',
      allowedCallers: 'rendererOrAgent',
      properties: {
        '@call': {const: AGENDA_PREDICATE_NAME},
        args: {
          type: 'object',
          properties: {
            value: {
              anyOf: [{type: 'string'}, {type: 'object'}],
            },
          },
          required: ['value'],
          unevaluatedProperties: false,
        },
      },
      required: ['@call', 'args'],
    },
  },
});

/** The part of `MessageProcessor` that {@link OutboundRpcController} uses. */
export interface RpcMessageProcessor {
  /** Applies agent-to-renderer messages to the surfaces. */
  processMessages(messages: ProcessableMessagePayload): void;
}

/** The part of `TypeaheadApiClient` that {@link OutboundRpcController} uses. */
export interface RpcTransport {
  /** Sends a `callAgentFunction` envelope and returns the agent's answer. */
  postFunction(envelope: unknown): Promise<RpcFunctionResponse>;
}

/** A validation call that failed, or that the agent refused to run. */
export interface RpcErrorInfo {
  /** The RPC error code, such as `RATE_LIMITED` or `EXECUTION_ERROR`. */
  code: string;
  /** A description of the failure. */
  message: string;
  /** The surface whose call failed. */
  surfaceId: string;
  /** The exception behind a transport failure, when there is one. */
  cause?: unknown;
}

/** Construction options for {@link OutboundRpcController}. */
export interface OutboundRpcControllerOptions {
  /** The processor that owns the surfaces and the pending RPC promises. */
  processor: RpcMessageProcessor;
  /** The client that reaches `/api/a2ui/function`. */
  apiClient: RpcTransport;
  /** The quiet period before a call is sent, in milliseconds. Defaults to 350. */
  debounceMs?: number;
  /** Receives the measured trace of each validation call the agent answered. */
  onValidationTrace?: (trace: ValidationTrace) => void;
  /** Called when an empty agenda clears any prior validation result. */
  onValidationCleared?: (surfaceId: string) => void;
  /** Called when a new agenda edit begins debouncing so stale validity clears. */
  onValidationPending?: (surfaceId: string) => void;
  /** Receives transport failures and error answers. Cancellations are not reported. */
  onError?: (error: RpcErrorInfo) => void;
}

interface PendingCall {
  readonly key: string;
  readonly surfaceId: string;
  readonly name: string;
  readonly callId: string;
  readonly message: unknown;
  timer: ReturnType<typeof setTimeout> | null;
}

interface AgentAnswer {
  readonly valid: boolean;
  readonly errorCode: string | null;
  readonly errorMessage: string;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function parseAgentCall(message: unknown): Omit<PendingCall, 'timer'> | null {
  const call = asRecord(asRecord(message)?.['callAgentFunction']);
  const callId = asString(call?.['functionCallId']);
  if (call === null || callId === '') return null;
  const surfaceId = asString(call['surfaceId']);
  const name = asString(asRecord(call['callFunction'])?.['@call']);
  return {key: `${surfaceId}:${name}`, surfaceId, name, callId, message};
}

function isEmptyAgendaCall(message: unknown, name: string): boolean {
  if (name !== AGENDA_PREDICATE_NAME) return false;
  const call = asRecord(asRecord(message)?.['callAgentFunction']);
  const fn = asRecord(call?.['callFunction']);
  const args = asRecord(fn?.['args']);
  const value = args?.['value'];
  return typeof value === 'string' && value.trim() === '';
}

function findAgentAnswer(messages: readonly A2uiMessage[], callId: string): AgentAnswer | null {
  for (const message of messages) {
    const response = asRecord(message['agentFunctionResponse']);
    if (response === null || response['functionCallId'] !== callId) continue;
    const error = asRecord(response['error']);
    if (error === null) {
      return {valid: response['value'] === true, errorCode: null, errorMessage: ''};
    }
    return {
      valid: false,
      errorCode: asString(error['code']) || 'UNKNOWN_ERROR',
      errorMessage: asString(error['message']) || 'Agent function execution failed.',
    };
  }
  return null;
}

/**
 * Carries `callAgentFunction` messages from the renderer to the server.
 *
 * Pass {@link handleOutbound} as the `outboundListener` of the
 * `MessageProcessor`. The agenda field re-runs its check on every keystroke,
 * so the controller sends only the newest call per surface and function, after
 * a quiet period.
 *
 * Every call the renderer makes is settled exactly once. A call that is never
 * sent, or whose answer is no longer wanted, gets an `agentFunctionResponse`
 * with the error code `CANCELLED`. A call whose request fails gets
 * `EXECUTION_ERROR`. Without this the promise behind the check would stay
 * pending until the renderer's timeout.
 *
 * After each answer for the agenda predicate, the controller writes the
 * outcome to {@link AGENDA_VALID_PATH}. The `Send invite` button checks that
 * path, so it follows the validation result without a second RPC.
 */
export class OutboundRpcController {
  private readonly processor: RpcMessageProcessor;
  private readonly apiClient: RpcTransport;
  private readonly debounceMs: number;
  private readonly onValidationTrace?: (trace: ValidationTrace) => void;
  private readonly onValidationCleared?: (surfaceId: string) => void;
  private readonly onValidationPending?: (surfaceId: string) => void;
  private readonly onError?: (error: RpcErrorInfo) => void;

  // The newest unsettled call per debounce key, waiting or in flight.
  private readonly pending = new Map<string, PendingCall>();
  // Tracks surfaces where `/agendaValid` was last set to `true` so edits
  // immediately clear stale validity without redundant writes when already false.
  private readonly validSurfaces = new Set<string>();

  constructor(options: OutboundRpcControllerOptions) {
    this.processor = options.processor;
    this.apiClient = options.apiClient;
    this.debounceMs = options.debounceMs ?? DEFAULT_RPC_DEBOUNCE_MS;
    this.onValidationTrace = options.onValidationTrace;
    this.onValidationCleared = options.onValidationCleared;
    this.onValidationPending = options.onValidationPending;
    this.onError = options.onError;
  }

  /**
   * Accepts an outbound renderer message.
   *
   * A `callAgentFunction` message replaces the unsettled call with the same
   * surface and function name, which is settled with `CANCELLED` at once, even
   * when its request is in flight. Empty agenda checks settle locally with
   * `value: true` (keeping the empty field clean) while holding `/agendaValid`
   * at `false`. Other messages are ignored.
   *
   * Declared as an arrow function so that it can be passed as a callback
   * without binding.
   */
  readonly handleOutbound = (message: unknown): void => {
    const call = parseAgentCall(message);
    if (call === null) return;
    if (isEmptyAgendaCall(message, call.name)) {
      const superseded = this.pending.get(call.key);
      if (superseded !== undefined) {
        this.pending.delete(call.key);
        this.cancel(superseded, SUPERSEDED_MESSAGE);
      }
      this.deliver([
        {
          version: '1.0',
          agentFunctionResponse: {functionCallId: call.callId, value: true},
        },
      ]);
      if (this.validSurfaces.delete(call.surfaceId)) {
        this.setValidity({...call, timer: null}, false);
      }
      this.onValidationCleared?.(call.surfaceId);
      return;
    }
    const entry: PendingCall = {
      ...call,
      timer: setTimeout(() => {
        entry.timer = null;
        void this.dispatch(entry);
      }, this.debounceMs),
    };
    // The new call is registered before the old one is settled, because
    // settling can make the renderer issue another call synchronously.
    const superseded = this.pending.get(entry.key);
    this.pending.set(entry.key, entry);
    if (superseded !== undefined) {
      this.cancel(superseded, SUPERSEDED_MESSAGE);
    }
    if (entry.name === AGENDA_PREDICATE_NAME && this.validSurfaces.delete(entry.surfaceId)) {
      this.setValidity(entry, false);
      this.onValidationPending?.(entry.surfaceId);
    }
  };

  /**
   * Settles unsettled calls with `CANCELLED` and forgets them.
   *
   * Call this before a surface is deleted or reset. With a `surfaceId`, only
   * that surface's calls are settled. Without one, every call is settled.
   * Answers that arrive later for these calls are ignored.
   */
  clearPending(surfaceId?: string): void {
    if (surfaceId === undefined) {
      this.validSurfaces.clear();
    } else {
      this.validSurfaces.delete(surfaceId);
    }
    for (const entry of Array.from(this.pending.values())) {
      if (surfaceId !== undefined && entry.surfaceId !== surfaceId) continue;
      if (this.pending.get(entry.key) !== entry) continue;
      this.pending.delete(entry.key);
      this.cancel(entry, CLEARED_MESSAGE);
    }
  }

  private cancel(entry: PendingCall, reason: string): void {
    if (entry.timer !== null) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    this.settleWithError(entry, 'CANCELLED', reason);
  }

  private async dispatch(entry: PendingCall): Promise<void> {
    let response: RpcFunctionResponse | null = null;
    let failure: {cause: unknown} | null = null;
    try {
      response = await this.apiClient.postFunction(entry.message);
    } catch (cause) {
      failure = {cause};
    }
    // A superseded or cleared call was settled when it was replaced.
    if (this.pending.get(entry.key) !== entry) return;
    this.pending.delete(entry.key);
    if (failure !== null) {
      this.fail(entry, TRANSPORT_FAILED_MESSAGE, failure.cause);
      return;
    }
    this.applyResponse(entry, response);
  }

  private applyResponse(entry: PendingCall, response: RpcFunctionResponse | null): void {
    const messages = Array.isArray(response?.messages) ? response.messages : [];
    const answer = findAgentAnswer(messages, entry.callId);
    if (response === null || answer === null) {
      this.fail(entry, NO_RESPONSE_MESSAGE);
      return;
    }
    try {
      this.deliver(messages);
    } catch (cause) {
      this.fail(entry, INVALID_RESPONSE_MESSAGE, cause);
      return;
    }
    this.setValidity(entry, answer.valid);
    this.onValidationTrace?.(response.trace);
    if (answer.errorCode !== null) {
      this.onError?.({
        code: answer.errorCode,
        message: answer.errorMessage,
        surfaceId: entry.surfaceId,
      });
    }
  }

  private fail(entry: PendingCall, message: string, cause?: unknown): void {
    this.settleWithError(entry, 'EXECUTION_ERROR', message);
    this.setValidity(entry, false);
    const error: RpcErrorInfo = {code: 'EXECUTION_ERROR', message, surfaceId: entry.surfaceId};
    if (cause !== undefined) {
      error.cause = cause;
    }
    this.onError?.(error);
  }

  private settleWithError(
    entry: PendingCall,
    code: 'CANCELLED' | 'EXECUTION_ERROR',
    message: string,
  ): void {
    this.deliver([
      {
        version: '1.0',
        agentFunctionResponse: {functionCallId: entry.callId, error: {code, message}},
      },
    ]);
  }

  private setValidity(entry: PendingCall, valid: boolean): void {
    if (entry.name !== AGENDA_PREDICATE_NAME) return;
    if (valid) {
      this.validSurfaces.add(entry.surfaceId);
    } else {
      this.validSurfaces.delete(entry.surfaceId);
    }
    try {
      this.deliver([
        {
          version: '1.0',
          updateDataModel: {surfaceId: entry.surfaceId, path: AGENDA_VALID_PATH, value: valid},
        },
      ]);
    } catch {
      // The processor rejects updates for a surface that was deleted while the
      // call was in flight. There is then no button left to enable or disable.
    }
  }

  private deliver(messages: readonly A2uiMessage[]): void {
    // Server and synthetic messages are plain JSON. The processor validates
    // them against the protocol schemas, so the cast adds no trust.
    this.processor.processMessages(messages as unknown as ProcessableMessagePayload);
  }
}
