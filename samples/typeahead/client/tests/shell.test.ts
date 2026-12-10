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

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

import {ApiError, TypeaheadApiClient} from '../src/api-client.js';
import {TypeaheadShell} from '../src/typeahead-shell.js';
import {
  DEFAULT_THRESHOLD,
  SURFACE_ID,
  type HealthResponse,
  type RpcFunctionResponse,
  type TypeaheadResponse,
  type VoiceMode,
} from '../src/types.js';

const BASIC_V1_ID = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';

function makeHealth(overrides: Partial<HealthResponse> = {}): HealthResponse {
  return {
    status: 'ok',
    model: {
      backend: 'standin',
      modelId: 'standin (keyword rules, not a model)',
      isStandin: true,
    },
    threshold: DEFAULT_THRESHOLD,
    geminiLiveAvailable: false,
    fallbackAvailable: false,
    ...overrides,
  };
}

function makeCardResponse(overrides: Partial<TypeaheadResponse> = {}): TypeaheadResponse {
  return {
    messages: [
      {version: '1.0', createSurface: {surfaceId: SURFACE_ID, catalogId: BASIC_V1_ID}},
      {
        version: '1.0',
        updateComponents: {
          surfaceId: SURFACE_ID,
          components: [
            {id: 'root', component: 'Card', child: 'col'},
            {id: 'col', component: 'Column', children: ['title', 'send_btn']},
            {id: 'title', component: 'Text', text: 'New meeting'},
            {
              id: 'send_btn',
              component: 'Button',
              child: 'send_lbl',
              variant: 'primary',
              action: {event: {name: 'send_invite'}},
            },
            {id: 'send_lbl', component: 'Text', text: 'Send invite'},
          ],
        },
      },
      {
        version: '1.0',
        updateDataModel: {
          surfaceId: SURFACE_ID,
          path: '/',
          value: {who: 'Priya', agenda: '', agendaValid: false},
        },
      },
    ],
    trace: {
      rows: [
        {
          technique: 'Gate',
          questionId: 'gate:needs_ui',
          label: 'Need a screen?',
          answer: 'yes',
          prob: 0.92,
          confident: true,
          ok: null,
        },
      ],
      questionCount: 2,
      latencyMs: 14,
      routerSkipped: false,
      threshold: DEFAULT_THRESHOLD,
      keptComponents: ['Card', 'Column', 'Text', 'Button'],
    },
    lock: {
      lockedTemplate: 'meeting',
      lockedPrefix: 'Schedule a meeting',
      surfaceMounted: true,
      videoVisible: false,
      routerSkipped: false,
    },
    mode: 'card',
    model: {
      backend: 'gemini',
      modelId: 'gemini-decision-1',
      isStandin: false,
    },
    ...overrides,
  };
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }
}

describe('TypeaheadShell', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.replaceChildren();
    document.documentElement.removeAttribute('data-theme');
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it('shows stand-in banner on standin and hides it for real backends', async () => {
    const standinApi = new TypeaheadApiClient({
      fetchImpl: vi.fn(async () => new Response(JSON.stringify(makeHealth()), {status: 200})),
    });
    const shell = new TypeaheadShell({apiClient: standinApi});
    document.body.appendChild(shell);
    await flushMicrotasks();
    await shell.updateComplete;

    const banner = shell.shadowRoot?.querySelector('#standin-banner') as HTMLElement;
    const pill = shell.shadowRoot?.querySelector('#model-pill') as HTMLElement;
    expect(banner.hidden).toBe(false);
    expect(pill.classList.contains('warn')).toBe(true);

    const realApi = new TypeaheadApiClient({
      fetchImpl: vi.fn(
        async () =>
          new Response(
            JSON.stringify(
              makeHealth({
                model: {backend: 'gemini', modelId: 'gemini-decision-1', isStandin: false},
              }),
            ),
            {status: 200},
          ),
      ),
    });
    const realShell = new TypeaheadShell({apiClient: realApi});
    document.body.appendChild(realShell);
    await flushMicrotasks();
    await realShell.updateComplete;

    const realBanner = realShell.shadowRoot?.querySelector('#standin-banner') as HTMLElement;
    const realPill = realShell.shadowRoot?.querySelector('#model-pill') as HTMLElement;
    expect(realBanner.hidden).toBe(true);
    expect(realPill.classList.contains('warn')).toBe(false);
    expect(realPill.textContent).toContain('gemini-decision-1');
  });

  it('preserves rendered card when a later /api/typeahead returns HTTP 502', async () => {
    let typeaheadCalls = 0;
    const api = new TypeaheadApiClient({
      fetchImpl: vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/health')) {
          return new Response(
            JSON.stringify(
              makeHealth({
                model: {backend: 'gemini', modelId: 'gemini-decision-1', isStandin: false},
              }),
            ),
            {status: 200},
          );
        }
        typeaheadCalls += 1;
        if (typeaheadCalls === 1) {
          return new Response(JSON.stringify(makeCardResponse()), {status: 200});
        }
        return new Response(
          JSON.stringify({error: 'Decision backend request failed.', code: 'UNAVAILABLE'}),
          {status: 502},
        );
      }),
    });

    const shell = new TypeaheadShell({apiClient: api});
    document.body.appendChild(shell);
    await flushMicrotasks();
    await shell.updateComplete;

    const input = shell.shadowRoot?.querySelector('#composer-input') as HTMLInputElement;
    input.value = 'Schedule a meeting';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(50);
    await flushMicrotasks();
    await shell.updateComplete;

    expect(shell.processor.model.surfacesMap.has(SURFACE_ID)).toBe(true);

    input.value = 'Schedule a meeting with Priya';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(50);
    await flushMicrotasks();
    await shell.updateComplete;

    const errorBanner = shell.shadowRoot?.querySelector('#error-banner') as HTMLElement;
    expect(errorBanner).not.toBeNull();
    expect(errorBanner.textContent).toContain('UNAVAILABLE');
    // Card remains mounted rather than cleared on 502.
    expect(shell.processor.model.surfacesMap.has(SURFACE_ID)).toBe(true);
  });

  it('discloses Listening · Gemini Live pill, runs scripted Play voice, and cancels on Escape', async () => {
    const api = new TypeaheadApiClient({
      fetchImpl: vi.fn(async () => new Response(JSON.stringify(makeHealth()), {status: 200})),
    });

    // Trigger scripted voice playback through the shell's own Play voice button.
    const defaultShell = new TypeaheadShell({apiClient: api});
    document.body.appendChild(defaultShell);
    await flushMicrotasks();
    await defaultShell.updateComplete;

    const playVoiceBtn = defaultShell.shadowRoot?.querySelector(
      '#play-voice-btn',
    ) as HTMLButtonElement;
    playVoiceBtn.click();
    await defaultShell.updateComplete;
    expect(defaultShell.shadowRoot?.querySelector('#mode-lab')?.textContent?.trim()).toBe(
      'Listening',
    );

    defaultShell.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
    await defaultShell.updateComplete;
    expect(defaultShell.shadowRoot?.querySelector('#mode-lab')?.textContent?.trim()).toBe('Typing');

    // Verify Gemini Live pill appears when mode switches to gemini-live.
    const liveShell = new TypeaheadShell({apiClient: api});
    document.body.appendChild(liveShell);
    await flushMicrotasks();
    (liveShell as unknown as {_voiceMode: VoiceMode})._voiceMode = 'gemini-live';
    await liveShell.updateComplete;
    const livePill = liveShell.shadowRoot?.querySelector('#voice-live-pill');
    expect(livePill?.textContent?.trim()).toBe('Listening · Gemini Live');
  });

  it('enables Send only after validation passes and completes demo via Send or Send invite', async () => {
    const rpcResponse: RpcFunctionResponse = {
      messages: [{version: '1.0', agentFunctionResponse: {functionCallId: 'fn-1', value: true}}],
      trace: {
        row: {
          technique: 'Validation',
          questionId: 'predicate:agenda_on_topic',
          label: 'Is the agenda about the launch?',
          answer: 'yes',
          prob: 0.94,
          confident: true,
          ok: true,
        },
        latencyMs: 12,
        ok: true,
        errorCode: null,
        message: '',
      },
    };
    const api = new TypeaheadApiClient({
      fetchImpl: vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/health')) {
          return new Response(JSON.stringify(makeHealth()), {status: 200});
        }
        if (url.endsWith('/api/a2ui/function')) {
          return new Response(JSON.stringify(rpcResponse), {status: 200});
        }
        return new Response(JSON.stringify(makeCardResponse()), {status: 200});
      }),
    });

    const shell = new TypeaheadShell({apiClient: api});
    document.body.appendChild(shell);
    await flushMicrotasks();
    await shell.updateComplete;

    const sendBtn = shell.shadowRoot?.querySelector('#send-btn') as HTMLButtonElement;
    expect(sendBtn.disabled).toBe(true);

    // Mount card, then emit an outbound agenda validation call through the processor's listener.
    const input = shell.shadowRoot?.querySelector('#composer-input') as HTMLInputElement;
    input.value = 'Schedule a meeting';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(50);
    await flushMicrotasks();

    const outbound = (shell.processor as unknown as {outboundListener?: (m: unknown) => void})
      .outboundListener;
    outbound?.({
      version: '1.0',
      callAgentFunction: {
        surfaceId: SURFACE_ID,
        functionCallId: 'fn-1',
        callFunction: {
          '@call': 'agenda_on_topic',
          catalogId: 'https://a2ui.org/samples/typeahead/rpc/v1',
          args: {value: 'Launch checklist review'},
        },
      },
    });
    await vi.advanceTimersByTimeAsync(360);
    await flushMicrotasks();
    await shell.updateComplete;

    expect(sendBtn.disabled).toBe(false);
    sendBtn.click();
    await shell.updateComplete;

    const panel = shell.shadowRoot?.querySelector('decision-trace-panel') as HTMLElement & {
      footerText: string;
    };
    expect(panel.footerText).toContain('LLM would run, once');
    expect(new ApiError('err', 502, 'UNAVAILABLE').status).toBe(502);
  });

  it('cycles theme attribute and preserves responsive layout structure', async () => {
    const api = new TypeaheadApiClient({
      fetchImpl: vi.fn(async () => new Response(JSON.stringify(makeHealth()), {status: 200})),
    });
    const shell = new TypeaheadShell({apiClient: api});
    document.body.appendChild(shell);
    await flushMicrotasks();
    await shell.updateComplete;

    const themeBtn = shell.shadowRoot?.querySelector('#theme-toggle') as HTMLButtonElement;
    themeBtn.click();
    await shell.updateComplete;
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    themeBtn.click();
    await shell.updateComplete;
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    themeBtn.click();
    await shell.updateComplete;
    expect(document.documentElement.getAttribute('data-theme')).toBeNull();
    expect(shell.shadowRoot?.querySelector('.split')).not.toBeNull();
  });

  it('clears a mounted fallback surface when the next turn is text_only and skips fallback without key', async () => {
    let fallbackCalls = 0;
    const keylessApi = new TypeaheadApiClient({
      fetchImpl: vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/health')) {
          return new Response(JSON.stringify(makeHealth({fallbackAvailable: false})), {
            status: 200,
          });
        }
        if (url.endsWith('/api/fallback')) {
          fallbackCalls += 1;
          return new Response(JSON.stringify({error: 'should not be called'}), {status: 503});
        }
        return new Response(
          JSON.stringify(
            makeCardResponse({
              messages: [],
              mode: 'fallback',
              lock: {
                lockedTemplate: null,
                lockedPrefix: '',
                surfaceMounted: false,
                videoVisible: false,
                routerSkipped: false,
              },
            }),
          ),
          {status: 200},
        );
      }),
    });

    const keylessShell = new TypeaheadShell({apiClient: keylessApi});
    document.body.appendChild(keylessShell);
    await flushMicrotasks();
    await keylessShell.updateComplete;

    const keylessInput = keylessShell.shadowRoot?.querySelector(
      '#composer-input',
    ) as HTMLInputElement;
    keylessInput.value = 'Split the dinner bill with Sam';
    keylessInput.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(700);
    await flushMicrotasks();
    await keylessShell.updateComplete;

    expect(fallbackCalls).toBe(0);
    expect(keylessShell.shadowRoot?.querySelector('#error-banner')).toBeNull();
    expect(keylessShell.shadowRoot?.querySelector('#ghost')?.textContent).toContain(
      'GEMINI_API_KEY',
    );

    // Now test live fallbackAvailable: mount fallback card, then switch to text_only.
    let turn = 0;
    const liveApi = new TypeaheadApiClient({
      fetchImpl: vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/health')) {
          return new Response(JSON.stringify(makeHealth({fallbackAvailable: true})), {status: 200});
        }
        if (url.endsWith('/api/fallback')) {
          return new Response(
            JSON.stringify({
              messages: makeCardResponse().messages,
              model: 'gemini-4-hydrogen',
              llmMs: 420,
            }),
            {status: 200},
          );
        }
        turn += 1;
        return new Response(
          JSON.stringify(
            makeCardResponse({
              messages: [],
              mode: turn === 1 ? 'fallback' : 'text_only',
              lock: {
                lockedTemplate: null,
                lockedPrefix: '',
                surfaceMounted: false,
                videoVisible: false,
                routerSkipped: false,
              },
            }),
          ),
          {status: 200},
        );
      }),
    });

    const liveShell = new TypeaheadShell({apiClient: liveApi});
    document.body.appendChild(liveShell);
    await flushMicrotasks();
    await liveShell.updateComplete;

    const liveInput = liveShell.shadowRoot?.querySelector('#composer-input') as HTMLInputElement;
    liveInput.value = 'Split the dinner bill with Sam';
    liveInput.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(700);
    await flushMicrotasks();
    await liveShell.updateComplete;

    expect(liveShell.processor.model.surfacesMap.has(SURFACE_ID)).toBe(true);

    liveInput.value = 'What is the baggage fee?';
    liveInput.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(50);
    await flushMicrotasks();
    await liveShell.updateComplete;

    expect(liveShell.processor.model.surfacesMap.has(SURFACE_ID)).toBe(false);
    expect(liveShell.shadowRoot?.querySelector('#ghost')?.textContent).toContain(
      'Plain text is enough',
    );
  });
});
