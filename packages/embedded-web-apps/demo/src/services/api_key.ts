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
 * BYOK Gemini API key, model selection, and recorded-mode storage.
 *
 * Stores the user's pasted Gemini API key in `localStorage` under
 * `margin.geminiApiKey` so it persists across reloads. Defaults to Recorded
 * demo mode whenever no key is stored.
 */

import {DEFAULT_MODEL} from '../agent/gemini';

export const API_KEY_STORAGE_KEY = 'margin.geminiApiKey';
export const MODEL_STORAGE_KEY = 'margin.geminiModel';
export const RECORDED_MODE_STORAGE_KEY = 'margin.recordedMode';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface ApiKeySettings {
  readonly apiKey: string;
  readonly model: string;
  readonly recordedMode: boolean;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function readApiKeySettings(storage: StorageLike | null = defaultStorage()): ApiKeySettings {
  if (!storage) {
    return {apiKey: '', model: DEFAULT_MODEL, recordedMode: true};
  }
  try {
    const apiKey = (storage.getItem(API_KEY_STORAGE_KEY) ?? '').trim();
    const model = (storage.getItem(MODEL_STORAGE_KEY) ?? '').trim() || DEFAULT_MODEL;
    const storedMode = storage.getItem(RECORDED_MODE_STORAGE_KEY);
    // Without an API key, always start in Recorded demo mode.
    const recordedMode = apiKey ? storedMode === 'true' : true;
    return {apiKey, model, recordedMode};
  } catch {
    return {apiKey: '', model: DEFAULT_MODEL, recordedMode: true};
  }
}

export function saveApiKeySettings(
  update: {readonly apiKey: string; readonly model: string},
  storage: StorageLike | null = defaultStorage(),
): ApiKeySettings {
  const apiKey = update.apiKey.trim();
  const model = update.model.trim() || DEFAULT_MODEL;
  const recordedMode = apiKey === '';
  if (storage) {
    try {
      if (apiKey) {
        storage.setItem(API_KEY_STORAGE_KEY, apiKey);
      } else {
        storage.removeItem(API_KEY_STORAGE_KEY);
      }
      storage.setItem(MODEL_STORAGE_KEY, model);
      storage.setItem(RECORDED_MODE_STORAGE_KEY, String(recordedMode));
    } catch {
      // Storage unavailable (private browsing); keep settings in memory for this session.
    }
  }
  return {apiKey, model, recordedMode};
}

export function clearApiKey(
  currentModel = DEFAULT_MODEL,
  storage: StorageLike | null = defaultStorage(),
): ApiKeySettings {
  const model = currentModel.trim() || DEFAULT_MODEL;
  if (storage) {
    try {
      storage.removeItem(API_KEY_STORAGE_KEY);
      storage.setItem(RECORDED_MODE_STORAGE_KEY, 'true');
    } catch {
      // Storage unavailable.
    }
  }
  return {apiKey: '', model, recordedMode: true};
}

export function saveRecordedMode(
  recordedMode: boolean,
  current: ApiKeySettings,
  storage: StorageLike | null = defaultStorage(),
): ApiKeySettings {
  const effective = current.apiKey ? recordedMode : true;
  if (storage) {
    try {
      storage.setItem(RECORDED_MODE_STORAGE_KEY, String(effective));
    } catch {
      // Storage unavailable.
    }
  }
  return {...current, recordedMode: effective};
}
