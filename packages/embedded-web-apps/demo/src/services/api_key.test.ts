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

import {describe, expect, it} from 'vitest';

import {DEFAULT_MODEL} from '../agent/gemini';
import {
  API_KEY_STORAGE_KEY,
  MODEL_STORAGE_KEY,
  RECORDED_MODE_STORAGE_KEY,
  clearApiKey,
  readApiKeySettings,
  saveApiKeySettings,
  saveRecordedMode,
  type StorageLike,
} from './api_key';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: key => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: key => {
      map.delete(key);
    },
  };
}

describe('api_key storage', () => {
  it('defaults to Recorded demo mode with DEFAULT_MODEL when empty', () => {
    const storage = createMemoryStorage();
    expect(readApiKeySettings(storage)).toEqual({
      apiKey: '',
      model: DEFAULT_MODEL,
      recordedMode: true,
    });
  });

  it('persists a trimmed API key under margin.geminiApiKey and switches to live mode', () => {
    const storage = createMemoryStorage();
    const saved = saveApiKeySettings(
      {apiKey: '  AIza-test-key-123  ', model: 'gemini-3.8-flash'},
      storage,
    );

    expect(saved).toEqual({
      apiKey: 'AIza-test-key-123',
      model: 'gemini-3.8-flash',
      recordedMode: false,
    });
    expect(storage.getItem(API_KEY_STORAGE_KEY)).toBe('AIza-test-key-123');
    expect(storage.getItem(MODEL_STORAGE_KEY)).toBe('gemini-3.8-flash');
    expect(storage.getItem(RECORDED_MODE_STORAGE_KEY)).toBe('false');
    expect(readApiKeySettings(storage)).toEqual(saved);
  });

  it('clears the key and reverts to Recorded demo mode', () => {
    const storage = createMemoryStorage();
    saveApiKeySettings({apiKey: 'AIza-secret', model: 'gemini-4-hydrogen'}, storage);

    const cleared = clearApiKey('gemini-4-hydrogen', storage);
    expect(cleared).toEqual({
      apiKey: '',
      model: 'gemini-4-hydrogen',
      recordedMode: true,
    });
    expect(storage.getItem(API_KEY_STORAGE_KEY)).toBeNull();
    expect(readApiKeySettings(storage)).toEqual(cleared);
  });

  it('only allows live mode when an API key is configured', () => {
    const storage = createMemoryStorage();
    const withoutKey = readApiKeySettings(storage);
    expect(saveRecordedMode(false, withoutKey, storage).recordedMode).toBe(true);

    const withKey = saveApiKeySettings({apiKey: 'AIza-live', model: DEFAULT_MODEL}, storage);
    expect(saveRecordedMode(true, withKey, storage).recordedMode).toBe(true);
    expect(readApiKeySettings(storage).recordedMode).toBe(true);
    expect(saveRecordedMode(false, {...withKey, recordedMode: true}, storage).recordedMode).toBe(
      false,
    );
  });

  it('handles unavailable storage gracefully', () => {
    const broken: StorageLike = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readApiKeySettings(broken)).toEqual({
      apiKey: '',
      model: DEFAULT_MODEL,
      recordedMode: true,
    });
    expect(saveApiKeySettings({apiKey: 'AIza-ok', model: DEFAULT_MODEL}, broken)).toEqual({
      apiKey: 'AIza-ok',
      model: DEFAULT_MODEL,
      recordedMode: false,
    });
    expect(clearApiKey(DEFAULT_MODEL, broken).apiKey).toBe('');
  });
});
