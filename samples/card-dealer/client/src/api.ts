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

import type {ChatTurn, ConfigResponse, ErrorPayload, UpgradeResponse} from './types.js';

/** Request payload sent to `POST /api/prose`. */
export interface ProseRequest {
  text: string;
  user_query?: string;
  surface_id?: string | null;
}

/** Request payload sent to `POST /api/chat`. */
export interface ChatRequest {
  message: string;
  history?: ChatTurn[];
  surface_id?: string | null;
}

/** HTTP error raised when a Card Dealer API endpoint returns a non-2xx status. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

function isErrorPayload(value: unknown): value is Partial<ErrorPayload> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function parseJsonSafe(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text.trim()) {
    return null;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body = await parseJsonSafe(response);
  if (!response.ok) {
    const payload = isErrorPayload(body) ? body : null;
    const code =
      typeof payload?.code === 'string' && payload.code ? payload.code : `http_${response.status}`;
    const message =
      typeof payload?.error === 'string' && payload.error
        ? payload.error
        : `Request failed with HTTP ${response.status}.`;
    throw new ApiError(response.status, code, message);
  }
  return body as T;
}

/** Fetches runtime configuration, active backend metadata, and sample fixtures. */
export function fetchConfig(signal?: AbortSignal): Promise<ConfigResponse> {
  return requestJson<ConfigResponse>('/api/config', {
    method: 'GET',
    headers: {Accept: 'application/json'},
    signal,
  });
}

/** Submits plain-text prose to `POST /api/prose` for card upgrade or abstention. */
export function postProse(request: ProseRequest, signal?: AbortSignal): Promise<UpgradeResponse> {
  return requestJson<UpgradeResponse>('/api/prose', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(request),
    signal,
  });
}

/** Submits a user message and chat history to `POST /api/chat`. */
export function postChat(request: ChatRequest, signal?: AbortSignal): Promise<UpgradeResponse> {
  return requestJson<UpgradeResponse>('/api/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(request),
    signal,
  });
}
