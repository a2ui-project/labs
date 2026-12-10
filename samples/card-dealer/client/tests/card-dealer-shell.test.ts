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

import {basicCatalog as v1BasicCatalog} from '@a2ui/web_core/v1_0';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

vi.hoisted(() => {
  // jsdom defines CSSStyleSheet without replaceSync, which @a2ui/web_core invokes on card mount.
  if (
    typeof CSSStyleSheet !== 'undefined' &&
    typeof CSSStyleSheet.prototype.replaceSync !== 'function'
  ) {
    CSSStyleSheet.prototype.replaceSync = function replaceSync() {};
  }
});

import '../src/main.js';
import type {CardDealerShell} from '../src/card-dealer-shell.js';
import type {ConfigResponse, UpgradeResponse} from '../src/types.js';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return {promise, resolve, reject};
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {'Content-Type': 'application/json'},
  });
}

function makeConfig(overrides: Partial<ConfigResponse> = {}): ConfigResponse {
  return {
    decision_backend: 'standin',
    decision_model: 'standin (keyword rules, not a model)',
    extractor_model: 'regex (offline stand-in)',
    chat_model: 'gemini-4-hydrogen',
    threshold: 0.7,
    gate_threshold: 0.5,
    is_standin: true,
    is_standin_extractor: true,
    has_llm_key: false,
    system_prompt: 'You are a helpful support assistant.\nAnswer concisely in plain text.',
    samples: [
      {
        id: 'order',
        label: 'Order',
        category: 'structured',
        prompt: 'What is the status of order ORD-8492?',
        prose: 'Your order ORD-8492 ($148.50) is out for delivery via Courier Express.',
      },
      {
        id: 'advice',
        label: 'Advice',
        category: 'unstructured',
        prompt: 'How should I debug high CPU on Linux?',
        prose: 'When debugging high CPU on Linux servers, start with top or perf.',
      },
    ],
    ...overrides,
  };
}

function makeOrderCardMessages(surfaceId: string, orderId: string): Record<string, unknown>[] {
  return [
    {
      version: '1.0',
      createSurface: {
        surfaceId,
        catalogId: v1BasicCatalog.id,
        components: [
          {id: 'root', component: 'Card', child: 'order_text'},
          {id: 'order_text', component: 'Text', text: {'@path': '/orderId'}},
        ],
      },
    },
    {
      version: '1.0',
      updateDataModel: {
        surfaceId,
        path: '/',
        value: {orderId},
      },
    },
  ];
}

function makeUpgradeResponse(
  prose: string,
  orderId: string | null,
  overrides: Partial<UpgradeResponse> = {},
): UpgradeResponse {
  const abstained = orderId === null;
  return {
    prose,
    surface_id: abstained ? null : 'preview',
    template_id: abstained ? null : 'order_details',
    messages: abstained ? [] : makeOrderCardMessages('preview', orderId),
    trace: {
      calls: [
        {
          technique: 'Prose',
          question_id: 'gate:has_structured_content',
          label: 'Has structured record?',
          answer: abstained ? 'no' : 'yes',
          prob: abstained ? 0.12 : 0.91,
          confident: true,
        },
        {
          technique: 'Prose',
          question_id: 'select:template',
          label: 'Which template fits?',
          answer: abstained ? 'none' : 'order_details',
          prob: abstained ? 0.88 : 0.9,
          confident: true,
        },
      ],
      extractor_model: 'regex (offline stand-in)',
      grounded: !abstained,
      extracted_fields: orderId
        ? {
            '/orderId': {
              path: '/orderId',
              value: orderId,
              found: true,
              confidence: 0.95,
              p_null: 0.05,
              source_span: orderId,
            },
          }
        : {},
      abstain_reason: abstained ? 'structured-content gate below threshold' : '',
    },
    timings: {
      chat_ms: null,
      decision_ms: 4.2,
      extraction_ms: 1.5,
    },
    abstained,
    reason: abstained ? 'structured-content gate below threshold' : '',
    abstain_category: abstained ? 'gate_below_threshold' : 'none',
    model: {
      backend: 'standin',
      decision_model: 'standin (keyword rules, not a model)',
      extractor_model: 'regex (offline stand-in)',
      chat_model: 'gemini-4-hydrogen',
      is_standin: true,
      is_standin_extractor: true,
    },
    ...overrides,
  };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise(resolve => setTimeout(resolve, 0));
}

async function mountShell(): Promise<CardDealerShell> {
  const shell = document.createElement('card-dealer-shell') as CardDealerShell;
  document.body.appendChild(shell);
  await flushMicrotasks();
  await shell.updateComplete;
  return shell;
}

describe('CardDealerShell', () => {
  beforeEach(() => {
    document.body.replaceChildren();
  });

  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it('disables Live Chat and shows GEMINI_API_KEY hint when has_llm_key is false', async () => {
    const config = makeConfig({has_llm_key: false});
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/config') {
        return jsonResponse(config);
      }
      return jsonResponse(makeUpgradeResponse(config.samples[0].prose, 'ORD-8492'));
    });
    vi.stubGlobal('fetch', fetchMock);

    const shell = await mountShell();
    const root = shell.shadowRoot!;
    const chatTab = root.querySelector<HTMLButtonElement>('[data-testid="mode-chat-btn"]')!;
    const proseTab = root.querySelector<HTMLButtonElement>('[data-testid="mode-prose-btn"]')!;
    const hint = root.querySelector('[data-testid="llm-key-hint"]');

    expect(chatTab.disabled).toBe(true);
    expect(chatTab.getAttribute('aria-selected')).toBe('false');
    expect(proseTab.getAttribute('aria-selected')).toBe('true');
    expect(hint?.textContent).toContain('GEMINI_API_KEY');

    chatTab.click();
    await shell.updateComplete;
    expect(proseTab.getAttribute('aria-selected')).toBe('true');
    expect(root.querySelector('[data-testid="prose-textarea"]')).not.toBeNull();
  });

  it('drops stale out-of-order /api/prose responses when a newer request finishes first', async () => {
    const firstDeferred = createDeferred<Response>();
    const secondDeferred = createDeferred<Response>();
    let proseCallCount = 0;

    const config = makeConfig({
      has_llm_key: false,
      samples: [],
    });

    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/api/config') {
          return Promise.resolve(jsonResponse(config));
        }
        proseCallCount += 1;
        return proseCallCount === 1 ? firstDeferred.promise : secondDeferred.promise;
      }),
    );

    const shell = await mountShell();
    const root = shell.shadowRoot!;
    const textarea = root.querySelector<HTMLTextAreaElement>('[data-testid="prose-textarea"]')!;

    textarea.value = 'Order ORD-1111 is delayed.';
    textarea.dispatchEvent(new Event('input', {bubbles: true}));
    await new Promise(resolve => setTimeout(resolve, 280));
    expect(proseCallCount).toBe(1);

    textarea.value = 'Order ORD-2222 is delivered.';
    textarea.dispatchEvent(new Event('input', {bubbles: true}));
    await new Promise(resolve => setTimeout(resolve, 280));
    expect(proseCallCount).toBe(2);

    // Resolve newer request first.
    secondDeferred.resolve(
      jsonResponse(makeUpgradeResponse('Order ORD-2222 is delivered.', 'ORD-2222')),
    );
    await flushMicrotasks();
    await shell.updateComplete;

    const tracePanel = root.querySelector('decision-trace-panel')!;
    const traceRoot = tracePanel.shadowRoot!;
    expect(traceRoot.textContent).toContain('ORD-2222');
    const activeSurface = root.querySelector('a2ui-surface') as
      | (HTMLElement & {surface?: {dataModel: {get: (p: string) => unknown}}})
      | null;
    expect(activeSurface?.surface?.dataModel.get('/orderId')).toBe('ORD-2222');

    // Now resolve the older stale request; UI must ignore it.
    firstDeferred.resolve(
      jsonResponse(makeUpgradeResponse('Order ORD-1111 is delayed.', 'ORD-1111')),
    );
    await flushMicrotasks();
    await shell.updateComplete;

    expect(traceRoot.textContent).toContain('ORD-2222');
    expect(traceRoot.textContent).not.toContain('ORD-1111');
    expect(activeSurface?.surface?.dataModel.get('/orderId')).toBe('ORD-2222');
  });

  it('renders the exact unmodified system prompt inside SystemPromptDrawer in Live Chat', async () => {
    const exactPrompt =
      'Line 1: Plain-text helper.\nLine 2: Keep replies accurate for ORD-8492 and Snowbird.';
    const config = makeConfig({
      has_llm_key: true,
      system_prompt: exactPrompt,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(config)),
    );

    const shell = await mountShell();
    const drawer = shell.shadowRoot!.querySelector('system-prompt-drawer')!;
    const drawerRoot = drawer.shadowRoot!;
    const summary = drawerRoot.querySelector('summary');
    const pre = drawerRoot.querySelector('[data-testid="system-prompt-text"]');

    expect(summary?.textContent?.trim()).toBe('Agent system prompt (unmodified)');
    expect(pre?.textContent).toBe(exactPrompt);
  });

  it('toggles stand-in pill and footer banner visibility based on config flags', async () => {
    const standinConfig = makeConfig({
      is_standin: true,
      is_standin_extractor: true,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input) === '/api/config') {
          return jsonResponse(standinConfig);
        }
        return jsonResponse(makeUpgradeResponse(standinConfig.samples[0].prose, 'ORD-8492'));
      }),
    );

    const standinShell = await mountShell();
    expect(standinShell.shadowRoot!.querySelector('[data-testid="standin-pill"]')).not.toBeNull();
    expect(standinShell.shadowRoot!.querySelector('[data-testid="standin-banner"]')).not.toBeNull();
    standinShell.remove();

    const realConfig = makeConfig({
      decision_backend: 'gemini',
      decision_model: 'gemini-3.5-flash',
      extractor_model: 'gemini-3.5-flash-lite',
      is_standin: false,
      is_standin_extractor: false,
      has_llm_key: true,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(realConfig)),
    );

    const realShell = await mountShell();
    expect(realShell.shadowRoot!.querySelector('[data-testid="standin-pill"]')).toBeNull();
    expect(realShell.shadowRoot!.querySelector('[data-testid="standin-banner"]')).toBeNull();
  });

  it('renders HTTP 502 errors in Live Chat without silent fallback', async () => {
    const config = makeConfig({
      decision_backend: 'gemini',
      decision_model: 'gemini-3.5-flash',
      extractor_model: 'gemini-3.5-flash-lite',
      is_standin: false,
      is_standin_extractor: false,
      has_llm_key: true,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input) === '/api/config') {
          return jsonResponse(config);
        }
        return jsonResponse(
          {
            error: 'Decision model request failed upstream',
            code: 'decision_model_error',
          },
          502,
        );
      }),
    );

    const shell = await mountShell();
    const root = shell.shadowRoot!;
    const input = root.querySelector<HTMLInputElement>('[data-testid="chat-input"]')!;
    const form = root.querySelector<HTMLFormElement>('form.composer')!;

    input.value = 'Where is ORD-8492?';
    input.dispatchEvent(new Event('input', {bubbles: true}));
    form.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
    await flushMicrotasks();
    await shell.updateComplete;

    const errorBanner = root.querySelector('[data-testid="chat-error"]');
    expect(errorBanner?.textContent?.trim()).toBe(
      'Decision model request failed upstream (decision_model_error, HTTP 502)',
    );
    expect(root.querySelectorAll('[data-testid="chat-model-msg"]').length).toBe(0);
    expect(root.querySelectorAll('a2ui-surface').length).toBe(0);
  });

  it('renders abstention copy, failed grounding diagnostics, and unconfident styling', async () => {
    const config = makeConfig({
      has_llm_key: false,
      samples: [
        {
          id: 'advice',
          label: 'Advice',
          category: 'unstructured',
          prompt: 'How do I debug Linux CPU?',
          prose: 'Check top or perf first.',
        },
      ],
    });
    const ungroundedResponse = makeUpgradeResponse('Check top or perf first.', null, {
      abstained: true,
      reason: 'extracted field value is not grounded in source text',
      abstain_category: 'ungrounded_field',
      trace: {
        calls: [
          {
            technique: 'Prose',
            question_id: 'gate:has_structured_content',
            label: 'Has structured record?',
            answer: 'yes',
            prob: 0.62,
            confident: false,
          },
          {
            technique: 'Prose',
            question_id: 'select:template',
            label: 'Which template fits?',
            answer: 'host_health',
            prob: 0.68,
            confident: false,
          },
        ],
        extractor_model: 'gemini-3.5-flash-lite',
        grounded: false,
        extracted_fields: {
          '/host': {
            path: '/host',
            value: 'prod-fake-99',
            found: true,
            confidence: 0.85,
            p_null: 0.15,
            source_span: 'prod-fake-99',
          },
        },
        abstain_reason: 'extracted field value is not grounded in source text',
      },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input) === '/api/config') {
          return jsonResponse(config);
        }
        return jsonResponse(ungroundedResponse);
      }),
    );

    const shell = await mountShell();
    const root = shell.shadowRoot!;
    expect(root.querySelector('[data-testid="prose-abstained"]')?.textContent?.trim()).toBe(
      'Left as text. No card fits, so nothing is added.',
    );

    const traceRoot = root.querySelector('decision-trace-panel')!.shadowRoot!;
    const groundingBadge = traceRoot.querySelector('[data-testid="grounding-badge"]')!;
    expect(groundingBadge.textContent?.trim()).toBe('grounding: failed');
    expect(groundingBadge.classList.contains('bad')).toBe(true);
    expect(traceRoot.querySelectorAll('.dq.unsure').length).toBe(2);
    expect(traceRoot.querySelector('[data-testid="extracted-field-row"]')?.textContent).toContain(
      'source_span: prod-fake-99',
    );
    expect(traceRoot.textContent).toContain('gate:has_structured_content');
    expect(traceRoot.textContent).toContain('select:template');
  });

  it('shows neutral grounding: skipped on gate abstention and removes stale Direct Prose card', async () => {
    const config = makeConfig({has_llm_key: false});
    const proseBodies: Array<Record<string, unknown>> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/config') {
          return jsonResponse(config);
        }
        const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        proseBodies.push(parsed);
        const text = String(parsed['text'] ?? '');
        if (text.includes('ORD-8492')) {
          return jsonResponse(
            makeUpgradeResponse(text, 'ORD-8492', {
              surface_id: String(parsed['surface_id'] ?? 'prose_preview_1'),
              messages: makeOrderCardMessages(
                String(parsed['surface_id'] ?? 'prose_preview_1'),
                'ORD-8492',
              ),
            }),
          );
        }
        return jsonResponse(makeUpgradeResponse(text, null));
      }),
    );

    const shell = await mountShell();
    const root = shell.shadowRoot!;

    expect(proseBodies.length).toBe(1);
    expect(proseBodies[0]['surface_id']).toBe('prose_preview_1');
    expect(root.querySelectorAll('a2ui-surface').length).toBe(1);

    const adviceBtn = root.querySelector<HTMLButtonElement>('[data-sample-id="advice"]')!;
    adviceBtn.click();
    await flushMicrotasks();
    await shell.updateComplete;

    expect(proseBodies.length).toBe(2);
    expect(proseBodies[1]['surface_id']).toBe('prose_preview_2');
    expect(root.querySelectorAll('a2ui-surface').length).toBe(0);
    expect(root.querySelector('[data-testid="prose-abstained"]')?.textContent?.trim()).toBe(
      'Left as text. No card fits, so nothing is added.',
    );

    const traceRoot = root.querySelector('decision-trace-panel')!.shadowRoot!;
    const groundingBadge = traceRoot.querySelector('[data-testid="grounding-badge"]')!;
    expect(groundingBadge.textContent?.trim()).toBe('grounding: skipped');
    expect(groundingBadge.classList.contains('bad')).toBe(false);
    expect(groundingBadge.classList.contains('ok')).toBe(false);
  });

  it('clamps oversized model replies in Live Chat history and clears stale trace on prose error', async () => {
    const config = makeConfig({has_llm_key: true});
    const chatBodies: Array<{message: string; history: Array<{role: string; text: string}>}> = [];
    const hugeReply = 'x'.repeat(9500);
    let failProse = false;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/config') {
          return jsonResponse(config);
        }
        if (url === '/api/chat') {
          const parsed = JSON.parse(String(init?.body ?? '{}')) as {
            message: string;
            history: Array<{role: string; text: string}>;
          };
          chatBodies.push(parsed);
          return jsonResponse(makeUpgradeResponse(hugeReply, null));
        }
        if (failProse) {
          return jsonResponse({error: 'Backend error', code: 'DECISION_MODEL_ERROR'}, 502);
        }
        return jsonResponse(makeUpgradeResponse('ORD-8492', 'ORD-8492'));
      }),
    );

    const shell = await mountShell();
    const root = shell.shadowRoot!;

    const input = root.querySelector<HTMLInputElement>('[data-testid="chat-input"]')!;
    expect(input.getAttribute('maxlength')).toBe('8000');
    input.value = 'First question';
    input.dispatchEvent(new Event('input'));
    await shell.updateComplete;
    root.querySelector<HTMLFormElement>('form.composer')!.dispatchEvent(new Event('submit'));
    await flushMicrotasks();
    await shell.updateComplete;

    input.value = 'Second question';
    input.dispatchEvent(new Event('input'));
    await shell.updateComplete;
    root.querySelector<HTMLFormElement>('form.composer')!.dispatchEvent(new Event('submit'));
    await flushMicrotasks();
    await shell.updateComplete;

    expect(chatBodies.length).toBe(2);
    expect(chatBodies[1].history.length).toBe(2);
    expect(chatBodies[1].history[1].role).toBe('model');
    expect(chatBodies[1].history[1].text.length).toBe(8000);

    // Switch to Direct Prose: load a trace, then trigger a 502 error and verify trace clears.
    root.querySelector<HTMLButtonElement>('[data-testid="mode-prose-btn"]')!.click();
    await flushMicrotasks();
    await shell.updateComplete;

    const proseTextarea = root.querySelector<HTMLTextAreaElement>(
      '[data-testid="prose-textarea"]',
    )!;
    expect(proseTextarea.getAttribute('maxlength')).toBe('8000');
    const tracePanel = root.querySelector('decision-trace-panel')!;
    expect(tracePanel.shadowRoot!.querySelectorAll('.dq').length).toBeGreaterThan(0);

    failProse = true;
    root.querySelector<HTMLButtonElement>('[data-sample-id="advice"]')!.click();
    await flushMicrotasks();
    await shell.updateComplete;

    expect(root.querySelector('[data-testid="prose-error"]')?.textContent).toContain('HTTP 502');
    expect(tracePanel.shadowRoot!.querySelectorAll('.dq').length).toBe(0);
  });

  it('renders abstained text replies as sanitized Markdown in Live Chat and Direct Prose', async () => {
    const markdownReply =
      '### Debugging CPU\n\n- Run **`top`** first\n- Check [docs](https://a2ui.org) or [bad](javascript:alert(1))\n\n<script>window.__xss = true</script><img src=x onerror="window.__xss=true">';
    const config = makeConfig({
      has_llm_key: true,
      samples: [
        {
          id: 'advice',
          label: 'Advice',
          category: 'unstructured',
          prompt: 'How do I debug high CPU?',
          prose: markdownReply,
        },
      ],
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/api/config') {
          return jsonResponse(config);
        }
        return jsonResponse(makeUpgradeResponse(markdownReply, null));
      }),
    );

    const shell = await mountShell();
    const root = shell.shadowRoot!;

    const input = root.querySelector<HTMLInputElement>('[data-testid="chat-input"]')!;
    input.value = 'How do I debug high CPU?';
    input.dispatchEvent(new Event('input'));
    await shell.updateComplete;
    root.querySelector<HTMLFormElement>('form.composer')!.dispatchEvent(new Event('submit'));
    await flushMicrotasks();
    await shell.updateComplete;

    const chatMd = root.querySelector('[data-testid="chat-model-msg"] markdown-text')!;
    await (chatMd as unknown as {updateComplete: Promise<boolean>}).updateComplete;
    await flushMicrotasks();
    await (chatMd as unknown as {updateComplete: Promise<boolean>}).updateComplete;

    const chatMdRoot = chatMd.shadowRoot!;
    expect(chatMdRoot.querySelector('h3')?.textContent).toBe('Debugging CPU');
    expect(chatMdRoot.querySelectorAll('ul li').length).toBe(2);
    expect(chatMdRoot.querySelector('strong code')?.textContent).toBe('top');
    expect(chatMdRoot.querySelector('script')).toBeNull();
    expect(chatMdRoot.querySelector('img')).toBeNull();
    const safeLink = chatMdRoot.querySelector('a[href="https://a2ui.org"]');
    expect(safeLink?.getAttribute('target')).toBe('_blank');
    expect(safeLink?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(chatMdRoot.querySelector('a[href^="javascript:"]')).toBeNull();

    root.querySelector<HTMLButtonElement>('[data-testid="mode-prose-btn"]')!.click();
    await flushMicrotasks();
    await shell.updateComplete;

    const proseMd = root.querySelector('[data-testid="prose-bubble"] markdown-text')!;
    await (proseMd as unknown as {updateComplete: Promise<boolean>}).updateComplete;
    await flushMicrotasks();
    await (proseMd as unknown as {updateComplete: Promise<boolean>}).updateComplete;

    expect(proseMd.shadowRoot!.querySelector('h3')?.textContent).toBe('Debugging CPU');
    expect(proseMd.shadowRoot!.querySelector('script')).toBeNull();
  });
});
