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
 * End-to-end integration tests verifying all five `@a2ui-labs/*` packages
 * (`sandbox`, `app-bridge`, `embedded-web-app`, `react-app-runtime`,
 * `react-app-agent`) working together in a real Chromium browser.
 */

import {test as base, expect, type FrameLocator, type Locator, type Page} from '@playwright/test';

import type {BridgeEntry} from '../src/services/bridge_log';
import type {TurnState} from '../src/services/session';
import {LOAN_FOLLOW_UP, type UseCaseId} from '../src/use_cases';

type TurnSnapshot = Pick<
  TurnState,
  'id' | 'status' | 'surfaceIds' | 'appRendered' | 'error' | 'debug'
>;

/** Fails any test where the host page, sandbox proxy, or inner app frame logs a console/page error. */
const test = base.extend<{allowedFrameErrors: RegExp[]; frameErrors: string[]}>({
  allowedFrameErrors: [[], {option: true}],
  frameErrors: [
    async ({page, allowedFrameErrors}, use) => {
      const errors: string[] = [];
      page.on('console', message => {
        if (message.type() === 'error') {
          errors.push(`console.error [${message.location().url}] ${message.text()}`);
        }
      });
      page.on('pageerror', error => errors.push(`uncaught ${error.name}: ${error.message}`));
      await use(errors);
      const unexpected = errors.filter(error => !allowedFrameErrors.some(re => re.test(error)));
      expect(
        unexpected.filter(error => /SecurityError|Blocked a frame/.test(error)),
        'cross-origin access errors',
      ).toEqual([]);
      expect(unexpected, 'console errors and uncaught exceptions in any frame').toEqual([]);
    },
    {auto: true},
  ],
});

function appFrame(turn: Locator): FrameLocator {
  return turn.frameLocator('a2ui-embedded-web-app iframe').first().frameLocator('iframe');
}

function chartMarks(frame: FrameLocator): Locator {
  return frame.locator('svg g.role-mark:not([class*="brush"]) > [role="graphics-symbol"]');
}

async function turnSnapshot(page: Page, turnId: string): Promise<TurnSnapshot> {
  return page.evaluate(
    id => JSON.parse(JSON.stringify(window.demo.turns().find(turn => turn.id === id))),
    turnId,
  );
}

async function bridgeEntries(page: Page, turnId: string): Promise<BridgeEntry[]> {
  return page.evaluate(id => JSON.parse(JSON.stringify(window.demo.bridge(id))), turnId);
}

function entriesAfter(entries: BridgeEntry[], seq: number, method: string): BridgeEntry[] {
  return entries.filter(
    entry => entry.seq > seq && (entry.method === method || entry.request?.method === method),
  );
}

async function lastSeq(page: Page, turnId: string): Promise<number> {
  return (await bridgeEntries(page, turnId)).at(-1)?.seq ?? 0;
}

async function waitForAppRendered(page: Page, turnId: string): Promise<void> {
  await expect
    .poll(async () => (await turnSnapshot(page, turnId)).appRendered, {timeout: 30_000})
    .toBe(true);
}

async function nativeText(turn: Locator): Promise<string> {
  return turn
    .locator('[data-testid=surface]')
    .first()
    .evaluate(root => {
      const parts: string[] = [];
      const walk = (node: Node) => {
        if (node instanceof HTMLIFrameElement) {
          return;
        }
        if (node.nodeType === Node.TEXT_NODE) {
          parts.push(node.textContent ?? '');
        }
        if (node instanceof Element && node.shadowRoot) {
          walk(node.shadowRoot);
        }
        node.childNodes.forEach(walk);
      };
      walk(root);
      return parts.join(' ').replace(/\s+/g, ' ').trim();
    });
}

async function dataModels(page: Page, turnId: string): Promise<string> {
  return page.evaluate(id => {
    const turn = window.demo.turns().find(candidate => candidate.id === id);
    return JSON.stringify(turn?.surfaceIds.map(surfaceId => window.demo.dataModel(surfaceId)));
  }, turnId);
}

async function moveNativeSlider(turn: Locator): Promise<void> {
  const slider = turn.locator('a2ui-slider input[type="range"]').first();
  await slider.scrollIntoViewIfNeeded();
  await slider.evaluate((element: HTMLInputElement) => {
    const min = Number(element.min || 0);
    const max = Number(element.max || 100);
    const step = Number(element.step) || 1;
    const at = (fraction: number) => Math.round((min + (max - min) * fraction) / step) * step;
    const target = at(0.3) === Number(element.value) ? at(0.65) : at(0.3);
    element.value = String(target);
    element.dispatchEvent(new Event('input', {bubbles: true, composed: true}));
    element.dispatchEvent(new Event('change', {bubbles: true, composed: true}));
  });
}

async function waitUntil(check: () => Promise<boolean>, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) {
      return true;
    }
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  return check();
}

async function dragAndDrop(
  page: Page,
  source: Locator,
  target: Locator,
  moved: () => Promise<boolean>,
): Promise<string | null> {
  await source.dragTo(target, {targetPosition: {x: 10, y: 20}});
  if (await waitUntil(moved, 2500)) {
    return 'mouse';
  }
  const transfer = await source.evaluateHandle(() => new DataTransfer());
  await source.dispatchEvent('dragstart', {dataTransfer: transfer});
  await target.dispatchEvent('dragenter', {dataTransfer: transfer});
  await target.dispatchEvent('dragover', {dataTransfer: transfer});
  await target.dispatchEvent('drop', {dataTransfer: transfer});
  await source.dispatchEvent('dragend', {dataTransfer: transfer});
  if (await waitUntil(moved, 2500)) {
    return 'html5-events';
  }
  const from = (await source.boundingBox())!;
  const to = (await target.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height * 0.8, {steps: 15});
  await page.mouse.up();
  return (await waitUntil(moved, 2500)) ? 'pointer-steps' : null;
}

async function brushChart(page: Page, chart: Locator): Promise<void> {
  const box = (await chart.boundingBox())!;
  const y = box.y + box.height * 0.45;
  await page.mouse.move(box.x + box.width * 0.25, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.75, y + box.height * 0.1, {steps: 12});
  await page.mouse.up();
}

async function runStarter(page: Page, id: UseCaseId): Promise<{turn: Locator; turnId: string}> {
  await page.goto('/');
  await expect(page.getByTestId('empty-state')).toBeVisible();
  await expect(page.getByTestId('recorded-mode-toggle').locator('input')).toBeChecked();
  await page.getByTestId(`chip-${id}`).click();
  const latest = page.getByTestId('turn').last();
  await expect(latest).toHaveAttribute('data-status', /done|error/, {timeout: 30_000});
  const turnId = (await latest.getAttribute('data-turn-id'))!;
  const turn = page.locator(`[data-testid=turn][data-turn-id="${turnId}"]`);
  const snapshot = await turnSnapshot(page, turnId);
  expect(snapshot.error, `turn error: ${snapshot.error}`).toBeNull();
  return {turn, turnId};
}

test('loan amortization: native sliders redraw Vega chart, bar click updates native text, button triggers follow-up turn, and rewrite replaces surface', async ({
  page,
}) => {
  const {turn, turnId} = await runStarter(page, 'loan');
  await waitForAppRendered(page, turnId);

  await expect(turn.locator('a2ui-slider').first()).toBeVisible();
  await expect(turn.locator('a2ui-basic-button').first()).toBeVisible();

  const frame = appFrame(turn);
  const marks = chartMarks(frame);
  await expect(marks.first()).toBeVisible();
  expect(await marks.count()).toBeGreaterThanOrEqual(5);

  // Native slider -> data/changed -> Vega chart redraws.
  const chart = frame.locator('svg').first();
  const beforeSvg = await chart.innerHTML();
  const sliderSeq = await lastSeq(page, turnId);
  await moveNativeSlider(turn);
  await expect.poll(async () => (await chart.innerHTML()) !== beforeSvg).toBe(true);
  expect(
    entriesAfter(await bridgeEntries(page, turnId), sliderSeq, 'data/changed').length,
  ).toBeGreaterThan(0);

  // Clicking a bar -> data/set -> updates A2UI data model and native summary text.
  const textBefore = await nativeText(turn);
  const clickSeq = await lastSeq(page, turnId);
  await marks.nth(3).click();
  await expect.poll(() => nativeText(turn)).not.toBe(textBefore);
  expect(
    entriesAfter(await bridgeEntries(page, turnId), clickSeq, 'data/set').length,
  ).toBeGreaterThan(0);

  // Clicking native "Email Me This Plan" button dispatches action and triggers follow-up turn.
  await turn.locator('a2ui-basic-button button').last().click();
  const actionTurn = page.getByTestId('turn').nth(1);
  await expect(actionTurn).toHaveAttribute('data-status', 'done', {timeout: 30_000});
  await expect(actionTurn.locator('.turn-text')).toContainText('emailed');

  // Follow-up rewrite replaces the surface with a line chart cleanly.
  await page.getByTestId('prompt-input').fill(LOAN_FOLLOW_UP);
  await page.getByTestId('prompt-input').press('Enter');
  const rewriteTurn = page.getByTestId('turn').nth(2);
  await expect(rewriteTurn).toHaveAttribute('data-status', 'done', {timeout: 30_000});
  await rewriteTurn.scrollIntoViewIfNeeded();
  const rewriteId = (await rewriteTurn.getAttribute('data-turn-id'))!;
  await waitForAppRendered(page, rewriteId);
  await expect(chartMarks(appFrame(rewriteTurn)).first()).toBeVisible();
  await expect(turn.getByTestId('superseded-note')).toBeVisible();
});

test('sales explorer: native region filter chips and brushed Vega chart call querySales and update native text', async ({
  page,
}) => {
  const {turn, turnId} = await runStarter(page, 'sales');
  await waitForAppRendered(page, turnId);

  const frame = appFrame(turn);
  const marks = chartMarks(frame);
  await expect(marks.first()).toBeVisible();
  expect(await marks.count()).toBeGreaterThanOrEqual(5);

  // Initial load called querySales via RendererToAgentMessageProcessor.
  const initialEntries = await bridgeEntries(page, turnId);
  expect(
    initialEntries.some(
      entry => entry.request?.method === 'function/call' && entry.method === 'result',
    ),
  ).toBe(true);

  // Clicking a native region chip triggers a new querySales call over the bridge.
  const regionSeq = await lastSeq(page, turnId);
  await turn.getByRole('button', {name: 'EMEA', exact: true}).click();
  await expect
    .poll(async () =>
      entriesAfter(await bridgeEntries(page, turnId), regionSeq, 'function/call').some(
        entry => entry.method === 'result',
      ),
    )
    .toBe(true);

  // Brushing the chart writes selection summary back to shared data model and native text.
  const textBefore = await nativeText(turn);
  const brushSeq = await lastSeq(page, turnId);
  await brushChart(page, frame.locator('svg').first());
  await expect.poll(() => nativeText(turn)).not.toBe(textBefore);
  expect(
    entriesAfter(await bridgeEntries(page, turnId), brushSeq, 'data/set').length,
  ).toBeGreaterThan(0);
});

test('paris itinerary: dragging stops calls estimateTravelTime over the bridge and updates native travel total', async ({
  page,
}) => {
  const {turn, turnId} = await runStarter(page, 'trip');
  await waitForAppRendered(page, turnId);

  await expect(turn.locator('a2ui-basic-button').first()).toBeVisible();

  const frame = appFrame(turn);
  const items = frame.locator('[draggable="true"]');
  await expect(items.first()).toBeVisible();
  const count = await items.count();
  expect(count).toBeGreaterThanOrEqual(3);

  // Initial travel estimate arrives from estimateTravelTime.
  await expect
    .poll(async () =>
      (await bridgeEntries(page, turnId)).some(
        entry => entry.request?.method === 'function/call' && entry.method === 'result',
      ),
    )
    .toBe(true);

  // Reordering stops triggers data/set + fresh estimateTravelTime + native text update.
  const modelBefore = await dataModels(page, turnId);
  const dragSeq = await lastSeq(page, turnId);
  const how = await dragAndDrop(
    page,
    items.first(),
    items.nth(count - 1),
    async () => entriesAfter(await bridgeEntries(page, turnId), dragSeq, 'data/set').length > 0,
  );
  expect(how, 'no drag technique reordered the stops').not.toBeNull();

  await expect
    .poll(async () =>
      entriesAfter(await bridgeEntries(page, turnId), dragSeq, 'function/call').some(
        entry => entry.method === 'result',
      ),
    )
    .toBe(true);
  await expect.poll(() => dataModels(page, turnId)).not.toBe(modelBefore);

  const results = entriesAfter(await bridgeEntries(page, turnId), dragSeq, 'function/call').filter(
    entry => entry.method === 'result',
  );
  const minutes = Number((results.at(-1)!.payload as {value?: unknown}).value);
  await expect.poll(() => nativeText(turn)).toContain(String(minutes));

  // Clicking "Book This Itinerary" triggers action follow-up turn.
  await turn.locator('a2ui-basic-button button').last().click();
  const followUp = page.getByTestId('turn').nth(1);
  await expect(followUp).toHaveAttribute('data-status', 'done', {timeout: 30_000});
  await expect(followUp.locator('.turn-text')).toContainText('booked');
});

test('BYOK API key modal discovers available models, persists across reload, and clears cleanly; 3-tab internals drawer renders Source, A2UI, and Bridge & Data', async ({
  page,
}) => {
  let listCalls = 0;
  await page.route('https://generativelanguage.googleapis.com/*/models*', async route => {
    listCalls++;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        models: [
          {
            name: 'models/gemini-4-argon',
            displayName: 'Gemini 4 Argon',
            supportedGenerationMethods: ['generateContent'],
          },
          {
            name: 'models/gemini-3.5-flash-lite',
            displayName: 'Gemini 3.5 Flash-Lite',
            supportedGenerationMethods: ['generateContent'],
          },
          {
            name: 'models/gemini-4-hydrogen',
            displayName: 'Gemini 4 Hydrogen',
            supportedGenerationMethods: ['generateContent'],
          },
          {
            name: 'models/gemini-3.8-flash',
            displayName: 'Gemini 3.8 Flash',
            supportedGenerationMethods: ['generateContent'],
          },
          {
            name: 'models/gemini-3.8-flash-tts',
            displayName: 'Gemini 3.8 Flash TTS',
            supportedGenerationMethods: ['generateContent'],
          },
          {
            name: 'models/gemini-embedding-001',
            displayName: 'Gemini Embedding',
            supportedGenerationMethods: ['embedContent'],
          },
        ],
      }),
    });
  });

  await page.goto('/');

  // Initially unconfigured, Recorded demo mode active, and default model declared in UI.
  const keyBtn = page.getByTestId('api-key-button');
  await expect(keyBtn).toHaveAttribute('data-configured', 'false');
  await expect(page.getByTestId('active-model')).toHaveText('gemini-4-hydrogen');
  await expect(page.getByTestId('mode-banner')).toContainText('gemini-4-hydrogen');
  await expect(page.getByTestId('mode-banner')).toContainText('no API key or sign-in needed');
  await expect(page.getByTestId('recorded-mode-toggle').locator('input')).toBeChecked();

  // Modal closes cleanly on Escape (restoring focus) and on backdrop click.
  await keyBtn.click();
  await expect(page.getByTestId('api-key-modal')).toBeVisible();
  await expect(page.getByTestId('model-status')).toContainText('Showing default models');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('api-key-modal')).toHaveCount(0);
  await expect(keyBtn).toBeFocused();

  await keyBtn.click();
  await expect(page.getByTestId('api-key-modal')).toBeVisible();
  await page.getByTestId('api-key-backdrop').click({position: {x: 8, y: 8}});
  await expect(page.getByTestId('api-key-modal')).toHaveCount(0);

  // Enter a BYOK key -> dynamically loads models for key/region, filters non-chat variants,
  // supports Refresh, and persists selection across reload.
  await keyBtn.click();
  await expect(page.getByTestId('api-key-modal')).toBeVisible();
  await page.getByTestId('api-key-input').fill('AIza-demo-test-key');
  await expect(page.getByTestId('model-status')).toHaveText(
    'Loaded 4 models available for your key.',
  );
  const optionValues = await page
    .getByTestId('model-select')
    .locator('option')
    .evaluateAll(nodes => nodes.map(node => (node as HTMLOptionElement).value));
  expect(optionValues).toEqual([
    'gemini-4-hydrogen',
    'gemini-3.8-flash',
    'gemini-3.5-flash-lite',
    'gemini-4-argon',
  ]);
  const callsBeforeRefresh = listCalls;
  await page.getByTestId('model-refresh').click();
  await expect.poll(() => listCalls).toBeGreaterThan(callsBeforeRefresh);

  await page.getByTestId('model-select').selectOption('gemini-3.8-flash');
  await page.getByTestId('api-key-save').click();

  await expect(page.getByTestId('api-key-modal')).toHaveCount(0);
  await expect(keyBtn).toHaveAttribute('data-configured', 'true');
  await expect(page.getByTestId('active-model')).toHaveText('gemini-3.8-flash');
  await expect(page.getByTestId('mode-banner')).toContainText('Live mode');
  await expect(page.getByTestId('mode-banner')).toContainText('gemini-3.8-flash');
  await expect(page.getByTestId('recorded-mode-toggle').locator('input')).not.toBeChecked();

  await page.reload();
  await expect(page.getByTestId('api-key-button')).toHaveAttribute('data-configured', 'true');
  await expect(page.getByTestId('active-model')).toHaveText('gemini-3.8-flash');
  await expect(page.getByTestId('mode-banner')).toContainText('gemini-3.8-flash');
  expect(await page.evaluate(() => localStorage.getItem('margin.geminiApiKey'))).toBe(
    'AIza-demo-test-key',
  );
  expect(await page.evaluate(() => localStorage.getItem('margin.geminiModel'))).toBe(
    'gemini-3.8-flash',
  );
  expect(await page.evaluate(() => JSON.stringify(window.demo.turns()))).not.toContain(
    'AIza-demo-test-key',
  );

  // Clear key -> removed from localStorage and returns to Recorded demo mode.
  await page.getByTestId('api-key-button').click();
  await page.getByTestId('api-key-clear').click();
  await expect(page.getByTestId('api-key-button')).toHaveAttribute('data-configured', 'false');
  await expect(page.getByTestId('recorded-mode-toggle').locator('input')).toBeChecked();
  expect(await page.evaluate(() => localStorage.getItem('margin.geminiApiKey'))).toBeNull();

  // Run a recorded turn and verify turn model badge + all 3 tabs of the "How this was built" drawer.
  await page.getByTestId('chip-loan').click();
  const turn = page.getByTestId('turn').first();
  await expect(turn).toHaveAttribute('data-status', 'done', {timeout: 30_000});
  const turnId = (await turn.getAttribute('data-turn-id'))!;
  await waitForAppRendered(page, turnId);
  await expect(turn.getByTestId('turn-model')).toHaveText('Recorded · gemini-3.5-flash');

  await turn.getByTestId('internals-toggle').click();
  await expect(turn.getByTestId('internals-toggle')).toHaveAttribute('aria-expanded', 'true');

  // Tab 1: Source -> keyboard ArrowRight navigates to Tab 2: A2UI
  await expect(turn.getByTestId('tabpanel-source')).toBeVisible();
  await expect(turn.getByTestId('react-source').first()).toContainText('from "a2ui"');
  await turn.getByTestId('tab-source').focus();
  await page.keyboard.press('ArrowRight');
  await expect(turn.getByTestId('tab-a2ui')).toBeFocused();

  // Tab 2: A2UI (Express + JSON toggle)
  await expect(turn.getByTestId('express-code')).toContainText('<a2ui>');
  await expect(turn.getByTestId('express-code')).toContainText('EmbeddedWebApp(');
  await turn.getByTestId('a2ui-mode-json').click();
  expect(await turn.getByTestId('json-message').count()).toBeGreaterThanOrEqual(2);
  await turn.getByTestId('json-message').first().locator('summary').click();
  await expect(turn.getByTestId('json-message').first()).toContainText('"version": "1.0"');

  // Tab 3: Bridge & Data
  await turn.getByTestId('tab-bridge').click();
  await expect(
    turn.locator('[data-testid=bridge-row][data-method="app/initialize"]').first(),
  ).toBeVisible();
  await expect(turn.getByTestId('data-model-tree').first()).toContainText('"principal": 250000');

  // About panel opens cleanly.
  await page.getByTestId('about-toggle').click();
  await expect(page.getByTestId('about-panel')).toContainText('ReactAppTransformer');
});

test.describe('automatic error repair', () => {
  test.use({allowedFrameErrors: [/demo crash on purpose/]});

  test('a crashing app surfaces an error and triggers one automatic repair turn', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByTestId('prompt-input').fill('Show me an app that crashes');
    await page.getByTestId('prompt-input').press('Enter');

    const first = page.getByTestId('turn').first();
    await expect(first.getByTestId('turn-problem')).toContainText('demo crash on purpose');

    const repair = page.getByTestId('turn').nth(1);
    await expect(repair.locator('.turn-prompt-label')).toHaveText('Automatic');
    await expect(repair).toHaveAttribute('data-status', 'done', {timeout: 30_000});

    await expect(appFrame(first).locator('body')).toContainText('Count is 1');
    await expect(page.getByTestId('turn')).toHaveCount(2);
  });
});
