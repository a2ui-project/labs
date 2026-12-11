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

/** Shared TypeScript interfaces mirroring `server/schemas.py`. */

export type DemoMode = 'chat' | 'prose';

export type AbstainCategory =
  | 'none'
  | 'empty_input'
  | 'gate_below_threshold'
  | 'template_none'
  | 'template_below_threshold'
  | 'missing_required_field'
  | 'ungrounded_field'
  | 'low_field_confidence'
  | 'type_mismatch'
  | 'redacted_field'
  | 'other';

export interface DecisionCallItem {
  technique: 'Prose';
  question_id: string;
  label: string;
  answer: string;
  prob: number;
  confident: boolean;
}

export interface ExtractedFieldDiagnostic {
  path: string;
  value: unknown;
  found: boolean;
  confidence: number;
  p_null: number;
  source_span: string | null;
}

export interface ProseTrace {
  calls: DecisionCallItem[];
  extractor_model: string;
  grounded: boolean;
  extracted_fields: Record<string, ExtractedFieldDiagnostic>;
  abstain_reason: string;
}

export interface TimingBreakdown {
  chat_ms: number | null;
  decision_ms: number;
  extraction_ms: number;
}

export interface ModelMeta {
  backend: string;
  decision_model: string;
  extractor_model: string;
  chat_model: string;
  is_standin: boolean;
  is_standin_extractor: boolean;
}

export interface SampleFixture {
  id: string;
  label: string;
  category: 'structured' | 'unstructured';
  prompt: string;
  prose: string;
}

export interface UpgradeResponse {
  prose: string;
  surface_id: string | null;
  template_id: string | null;
  messages: Record<string, unknown>[];
  trace: ProseTrace;
  timings: TimingBreakdown;
  abstained: boolean;
  reason: string;
  abstain_category: AbstainCategory;
  model: ModelMeta;
}

export interface ConfigResponse {
  decision_backend: string;
  decision_model: string;
  extractor_model: string;
  chat_model: string;
  threshold: number;
  gate_threshold: number;
  is_standin: boolean;
  is_standin_extractor: boolean;
  has_llm_key: boolean;
  system_prompt: string;
  samples: SampleFixture[];
}

export interface ChatTurn {
  role: 'user' | 'model';
  text: string;
}

export interface ChatMessageItem {
  id: string;
  role: 'user' | 'model';
  text: string;
  surfaceId: string | null;
  abstained: boolean;
  abstainCategory: AbstainCategory;
  reason: string;
  trace: ProseTrace | null;
  timings: TimingBreakdown | null;
}

export interface ErrorPayload {
  error: string;
  code: string;
}
