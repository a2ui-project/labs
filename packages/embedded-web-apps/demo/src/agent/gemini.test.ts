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

import {ThinkingLevel} from '@google/genai';
import {describe, expect, it} from 'vitest';

import {
  AVAILABLE_MODELS,
  DEFAULT_MODEL,
  DEFAULT_MODEL_OPTIONS,
  GeminiModel,
  filterAndSortGeminiModels,
  listAvailableGeminiModels,
  type RawGeminiModel,
} from './gemini';

describe('Gemini defaults and ThinkingLevel', () => {
  it('uses gemini-4-hydrogen as default and excludes deprecated 2.5 models from defaults', () => {
    expect(DEFAULT_MODEL).toBe('gemini-4-hydrogen');
    expect(AVAILABLE_MODELS).toEqual([
      'gemini-4-hydrogen',
      'gemini-3.8-flash',
      'gemini-3.5-flash-lite',
      'gemini-4-neon',
      'gemini-4-carbon',
    ]);
    expect(DEFAULT_MODEL_OPTIONS.map(option => option.id)).toEqual([...AVAILABLE_MODELS]);
    expect(AVAILABLE_MODELS.some(id => id.includes('2.5'))).toBe(false);
  });

  it('defaults ThinkingLevel.LOW for Gemini 4 and Gemini 3 models and honors explicit overrides', () => {
    expect(new GeminiModel({apiKey: 'AIza-test-key'}).thinkingLevel).toBe(ThinkingLevel.LOW);
    expect(
      new GeminiModel({apiKey: 'AIza-test-key', model: 'gemini-4-hydrogen'}).thinkingLevel,
    ).toBe(ThinkingLevel.LOW);
    expect(new GeminiModel({apiKey: 'AIza-test-key', model: 'gemini-4-neon'}).thinkingLevel).toBe(
      ThinkingLevel.LOW,
    );
    expect(
      new GeminiModel({apiKey: 'AIza-test-key', model: 'gemini-3.8-flash'}).thinkingLevel,
    ).toBe(ThinkingLevel.LOW);
    expect(
      new GeminiModel({apiKey: 'AIza-test-key', model: 'gemini-3.5-flash-lite'}).thinkingLevel,
    ).toBe(ThinkingLevel.LOW);
    expect(
      new GeminiModel({apiKey: 'AIza-test-key', model: 'gemini-4-hydrogen', thinkingLevel: null})
        .thinkingLevel,
    ).toBeNull();
    expect(new GeminiModel({apiKey: 'AIza-test-key', model: 'custom-model'}).thinkingLevel).toBe(
      null,
    );
  });
});

describe('filterAndSortGeminiModels', () => {
  it('filters to general-purpose generateContent Gemini models and sorts recommended models first', () => {
    const raw: RawGeminiModel[] = [
      {
        name: 'models/gemini-3.0-pro',
        displayName: 'Gemini 3.0 Pro',
        supportedActions: ['generateContent'],
      },
      {
        name: 'models/gemini-4-carbon',
        displayName: 'Gemini 4 Carbon',
        supportedActions: ['generateContent'],
      },
      {
        name: 'models/gemini-3.5-flash-lite',
        displayName: 'Gemini 3.5 Flash-Lite',
        supportedGenerationMethods: ['generateContent'],
      },
      {
        name: 'models/gemini-4-hydrogen',
        displayName: 'Gemini 4 Hydrogen',
        supportedActions: ['generateContent', 'countTokens'],
      },
      {
        name: 'models/gemini-3.8-flash',
        displayName: 'Gemini 3.8 Flash',
        supportedActions: ['generateContent'],
      },
      {
        name: 'models/gemini-4-neon',
        displayName: 'Gemini 4 Neon',
        supportedActions: ['generateContent'],
      },
      {
        name: 'models/gemini-4-argon',
        displayName: 'Gemini 4 Argon',
        supportedActions: ['generateContent'],
      },
      {
        name: 'models/gemini-4-helium',
        displayName: 'Gemini 4 Helium',
        supportedActions: ['generateContent'],
      },
      {
        name: 'models/gemini-3.6-flash',
        displayName: 'Gemini 3.6 Flash',
        supportedActions: ['generateContent'],
      },
      // Duplicate without displayName should not overwrite the labeled entry.
      {name: 'gemini-4-hydrogen', supportedActions: ['generateContent']},
      // Excluded non-chat / specialized / non-Gemini / non-generateContent variants.
      {name: 'models/imagen-4.0', supportedActions: ['generateContent']},
      {name: 'models/gemini-3.8-flash-tts', supportedActions: ['generateContent']},
      {name: 'models/gemini-3-pro-image-preview', supportedActions: ['generateContent']},
      {name: 'models/gemini-nano-banana', supportedActions: ['generateContent']},
      {name: 'models/gemini-3-transcribe', supportedActions: ['generateContent']},
      {name: 'models/gemini-robotics-er-1.5', supportedActions: ['generateContent']},
      {name: 'models/gemini-3-computer-use', supportedActions: ['generateContent']},
      {name: 'models/gemini-3-flash-native-audio', supportedActions: ['generateContent']},
      {name: 'models/gemini-live-3.5-flash', supportedActions: ['generateContent']},
      {name: 'models/gemini-embedding-001', supportedActions: ['embedContent']},
      {name: 'models/gemini-3-customtools', supportedActions: ['generateContent']},
      {name: 'models/gemini-flash-latest', supportedActions: ['generateContent']},
      {name: 'models/gemini-omni-1', supportedActions: ['generateContent']},
      {name: 'models/gemini-4-embed-only', supportedActions: ['embedContent']},
    ];

    expect(filterAndSortGeminiModels(raw)).toEqual([
      {id: 'gemini-4-hydrogen', displayName: 'Gemini 4 Hydrogen'},
      {id: 'gemini-3.8-flash', displayName: 'Gemini 3.8 Flash'},
      {id: 'gemini-3.5-flash-lite', displayName: 'Gemini 3.5 Flash-Lite'},
      {id: 'gemini-4-neon', displayName: 'Gemini 4 Neon'},
      {id: 'gemini-4-carbon', displayName: 'Gemini 4 Carbon'},
      {id: 'gemini-4-argon', displayName: 'Gemini 4 Argon'},
      {id: 'gemini-4-helium', displayName: 'Gemini 4 Helium'},
      {id: 'gemini-3.6-flash', displayName: 'Gemini 3.6 Flash'},
      {id: 'gemini-3.0-pro', displayName: 'Gemini 3.0 Pro'},
    ]);
  });
});

describe('listAvailableGeminiModels', () => {
  it('rejects an empty API key', async () => {
    await expect(listAvailableGeminiModels('   ')).rejects.toThrow(/API key is required/);
  });

  it('lists, filters, and sorts models from the SDK pager', async () => {
    let seenKey = '';
    let seenPageSize: number | undefined;
    const models = await listAvailableGeminiModels('  AIza-live-test-key  ', undefined, {
      createClient(apiKey) {
        seenKey = apiKey;
        return {
          models: {
            async list(params) {
              seenPageSize = params?.config?.pageSize;
              return (async function* () {
                yield {
                  name: 'models/gemini-3.5-flash-lite',
                  displayName: 'Gemini 3.5 Flash-Lite',
                  supportedActions: ['generateContent'],
                };
                yield {
                  name: 'models/gemini-4-hydrogen',
                  displayName: 'Gemini 4 Hydrogen',
                  supportedActions: ['generateContent'],
                };
                yield {
                  name: 'models/gemini-3.5-flash-tts',
                  displayName: 'Gemini 3.5 Flash TTS',
                  supportedActions: ['generateContent'],
                };
              })();
            },
          },
        };
      },
    });

    expect(seenKey).toBe('AIza-live-test-key');
    expect(seenPageSize).toBe(100);
    expect(models).toEqual([
      {id: 'gemini-4-hydrogen', displayName: 'Gemini 4 Hydrogen'},
      {id: 'gemini-3.5-flash-lite', displayName: 'Gemini 3.5 Flash-Lite'},
    ]);
  });

  it('redacts the API key from thrown Error messages and string errors', async () => {
    const secret = 'AIza-super-secret-987654';

    await expect(
      listAvailableGeminiModels(secret, undefined, {
        createClient() {
          return {
            models: {
              list() {
                return Promise.reject(new Error(`Request failed for key=${secret} (403)`));
              },
            },
          };
        },
      }),
    ).rejects.toThrow('Request failed for key=[redacted] (403)');

    try {
      await listAvailableGeminiModels(secret, undefined, {
        createClient() {
          return {
            models: {
              list() {
                return Promise.reject(`bad key ${secret}`);
              },
            },
          };
        },
      });
      expect.unreachable('Expected rejection');
    } catch (error) {
      expect(error).toBe('bad key [redacted]');
    }
  });

  it('aborts cleanly when AbortSignal fires before or during iteration', async () => {
    const preAborted = new AbortController();
    preAborted.abort();
    await expect(
      listAvailableGeminiModels('AIza-valid-key-123', preAborted.signal),
    ).rejects.toThrow(/Aborted/);

    const midStream = new AbortController();
    await expect(
      listAvailableGeminiModels('AIza-valid-key-123', midStream.signal, {
        createClient() {
          return {
            models: {
              async list() {
                return (async function* () {
                  yield {name: 'models/gemini-4-hydrogen', supportedActions: ['generateContent']};
                  midStream.abort();
                  yield {name: 'models/gemini-3.8-flash', supportedActions: ['generateContent']};
                })();
              },
            },
          };
        },
      }),
    ).rejects.toThrow(/Aborted/);
  });
});
