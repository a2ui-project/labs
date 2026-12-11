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
  type BatchTrace,
  type ExtractorMeta,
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

/**
 * Drains pending microtasks and zero-delay callbacks under fake timers.
 *
 * Node 22's `Response.json()` takes more microtask turns than a small fixed
 * `Promise.resolve()` loop, so advancing by 0 ms drains the full queue without
 * firing delayed debounce timers.
 */
async function flushMicrotasks(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
  await vi.advanceTimersByTimeAsync(0);
}

const GLINER2: ExtractorMeta = {
  backend: 'gliner2',
  modelId: 'fastino/gliner2-base-v1',
  usesLlm: false,
};
const FLASH_LITE: ExtractorMeta = {
  backend: 'flash-lite',
  modelId: 'gemini-flash-lite',
  usesLlm: true,
};
const REGEX: ExtractorMeta = {backend: 'regex', modelId: 'regex', usesLlm: false};

const NO_LLM_CLAIM = /no LLM in the loop/i;
const DECISIONS_ONLY_CLAIM = /Built entirely by decisions/i;

function makeExtractorTurn(trace: Partial<BatchTrace>): TypeaheadResponse {
  const base = makeCardResponse();
  return {...base, trace: {...base.trace, ...trace}};
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {status});
}

const PASSING_VALIDATION: RpcFunctionResponse = {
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

/**
 * Builds an API client that answers `/api/health` with [health], each
 * `/api/typeahead` call with the next entry of [turns] (the last entry
 * repeats), and `/api/a2ui/function` with a passing agenda validation.
 */
function makeScriptedApi(health: HealthResponse, turns: Response[]): TypeaheadApiClient {
  let turn = 0;
  return new TypeaheadApiClient({
    fetchImpl: vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/health')) return jsonResponse(health);
      if (url.endsWith('/api/a2ui/function')) return jsonResponse(PASSING_VALIDATION);
      const next = turns[Math.min(turn, turns.length - 1)];
      turn += 1;
      return next.clone();
    }),
  });
}

async function mountShell(api: TypeaheadApiClient): Promise<TypeaheadShell> {
  const shell = new TypeaheadShell({apiClient: api});
  document.body.appendChild(shell);
  await flushMicrotasks();
  await shell.updateComplete;
  return shell;
}

async function typeText(shell: TypeaheadShell, text: string): Promise<void> {
  const input = shell.shadowRoot!.querySelector('#composer-input') as HTMLInputElement;
  input.value = text;
  input.dispatchEvent(new Event('input'));
  await vi.advanceTimersByTimeAsync(50);
  await flushMicrotasks();
  await shell.updateComplete;
}

function shellText(shell: TypeaheadShell, selector: string): string {
  const el = shell.shadowRoot!.querySelector(selector);
  return el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
}

type PanelElement = HTMLElement & {
  footerText: string;
  extractorLabel: string;
  extractorMs: number;
  extractorCached: boolean;
  updateComplete: Promise<boolean>;
};

function tracePanel(shell: TypeaheadShell): PanelElement {
  return shell.shadowRoot!.querySelector('decision-trace-panel') as PanelElement;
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

  it('omits the extractor pill when /api/health reports no extractor', async () => {
    const shell = await mountShell(
      makeScriptedApi(makeHealth(), [jsonResponse(makeCardResponse())]),
    );

    expect(shell.shadowRoot!.querySelector('#extractor-pill')).toBeNull();

    await typeText(shell, 'Schedule a meeting');
    expect(shell.shadowRoot!.querySelector('#extractor-pill')).toBeNull();
    expect(tracePanel(shell).extractorLabel).toBe('');
  });

  it('renders the extractor pill from /api/health and updates it from turn traces', async () => {
    const shell = await mountShell(
      makeScriptedApi(makeHealth({extractor: GLINER2}), [
        jsonResponse(makeExtractorTurn({extractor: FLASH_LITE, extractorMs: 212})),
        jsonResponse(makeExtractorTurn({extractor: REGEX, extractorMs: 0})),
      ]),
    );

    let pill = shell.shadowRoot!.querySelector('#extractor-pill')!;
    expect(shellText(shell, '#extractor-pill')).toBe('extractor: fastino/gliner2-base-v1');
    expect(pill.classList.contains('warn')).toBe(false);

    await typeText(shell, 'Schedule a meeting');
    pill = shell.shadowRoot!.querySelector('#extractor-pill')!;
    expect(shellText(shell, '#extractor-pill')).toBe('extractor: gemini-flash-lite');
    expect(pill.classList.contains('warn')).toBe(true);
    const panel = tracePanel(shell);
    expect(panel.extractorLabel).toBe('flash-lite');
    expect(panel.extractorMs).toBe(212);
    await panel.updateComplete;
    expect(panel.shadowRoot!.querySelector('.badge.extractor')?.textContent).toBe(
      'flash-lite: 212 ms',
    );

    // A locked card turn keeps the badge even when regex extraction took 0 ms.
    await typeText(shell, 'Schedule a meeting with Priya');
    pill = shell.shadowRoot!.querySelector('#extractor-pill')!;
    expect(shellText(shell, '#extractor-pill')).toBe('extractor: regex');
    expect(pill.classList.contains('warn')).toBe(false);
    expect(panel.extractorLabel).toBe('regex');
    await panel.updateComplete;
    expect(panel.shadowRoot!.querySelector('.badge.extractor')?.textContent).toBe('regex: 0 ms');
  });

  it('counts LLM calls only on uncached Flash-Lite turns', async () => {
    const shell = await mountShell(
      makeScriptedApi(makeHealth({extractor: FLASH_LITE}), [
        jsonResponse(makeExtractorTurn({extractor: FLASH_LITE, extractorMs: 180})),
        jsonResponse(
          makeExtractorTurn({
            extractor: FLASH_LITE,
            extractorMs: 0,
            extractorCached: true,
          }),
        ),
        jsonResponse(makeExtractorTurn({extractor: GLINER2, extractorMs: 35})),
        jsonResponse(makeExtractorTurn({extractor: REGEX, extractorMs: 1})),
      ]),
    );
    const stats = () => shellText(shell, '#stats');
    expect(stats()).toBe('0 batches · 0 LLM calls');

    await typeText(shell, 'Schedule a meeting');
    expect(stats()).toBe('1 batch · 1 LLM call');

    await typeText(shell, 'Schedule a meeting with');
    expect(stats()).toBe('2 batches · 1 LLM call');
    const panel = tracePanel(shell);
    await panel.updateComplete;
    expect(panel.shadowRoot!.querySelector('.badge.extractor')?.textContent).toBe(
      'flash-lite: cached',
    );

    await typeText(shell, 'Schedule a meeting with Priya');
    expect(stats()).toBe('3 batches · 1 LLM call');

    await typeText(shell, 'Schedule a meeting with Priya at 3pm');
    expect(stats()).toBe('4 batches · 1 LLM call');
  });

  it('never claims there is no LLM in the loop while the extractor uses an LLM', async () => {
    const shell = await mountShell(
      makeScriptedApi(makeHealth({extractor: FLASH_LITE}), [
        jsonResponse(makeExtractorTurn({extractor: FLASH_LITE, extractorMs: 150})),
      ]),
    );
    const panel = tracePanel(shell);
    const expectHonestCopy = () => {
      expect(shellText(shell, '#subtitle')).not.toMatch(NO_LLM_CLAIM);
      expect(shellText(shell, '#subtitle')).toContain('Candidate extraction uses an LLM');
      expect(panel.footerText).not.toMatch(NO_LLM_CLAIM);
      expect(panel.footerText).not.toMatch(DECISIONS_ONLY_CLAIM);
    };

    expectHonestCopy();
    expect(panel.footerText).toContain('Flash-Lite LLM fallback');

    // Each keystroke resets the footer to the default line.
    await typeText(shell, 'Schedule a meeting');
    expectHonestCopy();
    expect(panel.footerText).toContain('Flash-Lite LLM fallback');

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

    const sendBtn = shell.shadowRoot!.querySelector('#send-btn') as HTMLButtonElement;
    expect(sendBtn.disabled).toBe(false);
    sendBtn.click();
    await shell.updateComplete;
    expectHonestCopy();
    expect(panel.footerText).toContain('Flash-Lite candidate extraction');

    // Play example resets the demo but keeps the extractor from the server.
    (shell.shadowRoot!.querySelector('#play-btn') as HTMLButtonElement).click();
    await shell.updateComplete;
    expectHonestCopy();
    expect(panel.footerText).toContain('Flash-Lite LLM fallback');
    expect(shellText(shell, '#extractor-pill')).toBe('extractor: gemini-flash-lite');
    expect(shellText(shell, '#stats')).toBe('0 batches · 0 LLM calls');
    expect(panel.extractorLabel).toBe('');

    shell.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
    await shell.updateComplete;
  });

  it('switches to honest copy when the first turn reveals an LLM extractor', async () => {
    const shell = await mountShell(
      makeScriptedApi(makeHealth(), [
        jsonResponse(makeExtractorTurn({extractor: FLASH_LITE, extractorMs: 150})),
      ]),
    );
    const panel = tracePanel(shell);
    expect(shellText(shell, '#subtitle')).toMatch(NO_LLM_CLAIM);
    expect(panel.footerText).toMatch(NO_LLM_CLAIM);

    await typeText(shell, 'Schedule a meeting');
    expect(shellText(shell, '#subtitle')).not.toMatch(NO_LLM_CLAIM);
    expect(panel.footerText).not.toMatch(NO_LLM_CLAIM);
    expect(panel.footerText).toContain('Flash-Lite LLM fallback');
  });

  it.each([
    {status: 502, code: 'EXTRACTOR_TIMEOUT', error: 'Candidate extraction timed out.'},
    {status: 429, code: 'EXTRACTOR_RATE_LIMITED', error: 'Candidate extraction rate limit.'},
  ])(
    'keeps the mounted card and shows an error banner on HTTP $status $code',
    async ({status, code, error}) => {
      const shell = await mountShell(
        makeScriptedApi(makeHealth({extractor: FLASH_LITE}), [
          jsonResponse(makeExtractorTurn({extractor: FLASH_LITE, extractorMs: 150})),
          jsonResponse({error, code}, status),
        ]),
      );

      await typeText(shell, 'Schedule a meeting');
      expect(shell.processor.model.surfacesMap.has(SURFACE_ID)).toBe(true);
      expect(shell.shadowRoot!.querySelector('#error-banner')).toBeNull();

      await typeText(shell, 'Schedule a meeting with Priya');
      expect(shellText(shell, '#error-banner')).toBe(`${error} (${code})`);
      expect(shell.processor.model.surfacesMap.has(SURFACE_ID)).toBe(true);
      // A failed turn is not an LLM call, and the extractor disclosure stays.
      expect(shellText(shell, '#stats')).toBe('1 batch · 1 LLM call');
      expect(shellText(shell, '#extractor-pill')).toBe('extractor: gemini-flash-lite');
    },
  );
});
