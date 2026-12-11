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

export const SURFACE_ID = 'typeahead_card';
export const RPC_CATALOG_ID = 'https://a2ui.org/samples/typeahead/rpc/v1';
export const AGENDA_PREDICATE_NAME = 'agenda_on_topic';
export const DEFAULT_THRESHOLD = 0.7;
export const TIGHT_BUDGET_MS = 350;

export type Technique = 'Gate' | 'Template' | 'Pruning' | 'Binding' | 'Gated part' | 'Validation';

export type TurnMode = 'empty' | 'text_only' | 'card' | 'fallback';

export type VoiceMode = 'idle' | 'gemini-live' | 'web-speech' | 'scripted';

export interface TypeaheadRequest {
  text: string;
  lockedTemplate?: 'meeting' | null;
  lockedPrefix?: string;
  surfaceMounted?: boolean;
  videoVisible?: boolean;
  latencyBudgetMs?: number | null;
}

export interface LockState {
  lockedTemplate: 'meeting' | null;
  lockedPrefix: string;
  surfaceMounted: boolean;
  videoVisible: boolean;
  routerSkipped: boolean;
}

export interface DecisionRow {
  technique: Technique;
  questionId: string;
  label: string;
  answer: string;
  prob: number | null;
  confident: boolean;
  ok: boolean | null;
  kept?: string[] | null;
}

export type ExtractorBackendKind = 'gliner2' | 'flash-lite' | 'regex';

export interface ExtractorMeta {
  backend: ExtractorBackendKind;
  modelId: string;
  usesLlm: boolean;
}

export interface BatchTrace {
  rows: DecisionRow[];
  questionCount: number;
  latencyMs: number;
  routerSkipped: boolean;
  threshold: number;
  keptComponents: string[];
  extractor?: ExtractorMeta | null;
  extractorMs?: number;
  extractorCached?: boolean;
}

export interface ModelMeta {
  backend: string;
  modelId: string;
  isStandin: boolean;
}

export type A2uiMessage = Record<string, unknown>;

export interface TypeaheadResponse {
  messages: A2uiMessage[];
  trace: BatchTrace;
  lock: LockState;
  mode: TurnMode;
  model: ModelMeta;
}

export interface FallbackRequest {
  text: string;
  keptComponents: string[];
  surfaceId: string;
}

export interface FallbackResponse {
  messages: A2uiMessage[];
  llmMs: number;
  model: string;
}

export interface ValidationTrace {
  row: DecisionRow | null;
  latencyMs: number;
  ok: boolean | null;
  errorCode: string | null;
  message: string;
}

export interface RpcFunctionResponse {
  messages: A2uiMessage[];
  trace: ValidationTrace;
}

export interface HealthResponse {
  status: 'ok';
  model: ModelMeta;
  threshold: number;
  geminiLiveAvailable: boolean;
  fallbackAvailable: boolean;
  extractor?: ExtractorMeta;
}

export type VoiceEvent =
  | {type: 'transcript'; text: string; is_final: boolean}
  | {type: 'error'; message: string};
