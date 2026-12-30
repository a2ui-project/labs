// Copyright 2024 Google LLC
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     https://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import fs from 'node:fs';
import path from 'node:path';

import {expect, test, type Locator, type Page} from '@playwright/test';
import {basicCatalog} from '@a2ui/web_core/v1_0';

import {GenerationSession, type ChatClient} from '../src/a2ui/session';
import {homeRequest, sidebarRequest} from '../src/instructions';
import {lastText, replay, textResponse, type Fixture} from './replay';

const read = (name: string): Fixture =>
  JSON.parse(fs.readFileSync(path.join(path.dirname(test.info().file), 'fixtures', name), 'utf8'));

async function open(page: Page, hash: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(`page error: ${error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console error: ${message.text()}`);
  });
  await page.goto(`/${hash}`);
  return errors;
}

const panel = (page: Page) => page.getByRole('complementary', {name: 'Assistant panel'});
const home = (page: Page) => page.getByRole('region', {name: 'Today'});
const item = (page: Page, name: string) => page.getByRole('checkbox', {name});
const toggle = (page: Page) => page.getByRole('button', {name: 'Assistant'});
const text = (scope: Page | Locator, value: string) =>
  scope.locator('a2ui-basic-text').getByText(value, {exact: true});
// The label before the count is the model's own text, so only the count is asserted.
const counted = (scope: Page | Locator, count: number) =>
  scope.locator('a2ui-basic-text').getByText(new RegExp(`\\b${count}$`));

const block = (id: string, text: string) =>
  textResponse([`<a2ui>\nsurface("${id}")\nroot = Card(Text("${text}"))\n</a2ui>`]);

test('sidebar: one request on first show, none on a remount, and the turn is the host-built context', async ({
  page,
}) => {
  const fixture = read('sidebar.json');
  const requests = await replay(page, [fixture.responses[0], block('sidebar-2', 'Many selected')]);
  const errors = await open(page, '#list');
  await item(page, 'Alpha').check();
  await toggle(page).click();
  await expect(text(panel(page), 'Selected items')).toBeVisible();
  await expect(panel(page)).toHaveAttribute('aria-busy', 'false');

  await toggle(page).click();
  await expect(panel(page)).toHaveCount(0);
  await toggle(page).click();
  await expect(text(panel(page), 'Selected items')).toBeVisible();
  await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
  expect(requests).toHaveLength(1);
  expect(requests[0].contents).toHaveLength(1);
  expect(lastText(requests[0])).toBe(fixture.request);

  await item(page, 'Beta').check();
  await expect(text(panel(page), 'Many selected')).toBeVisible();
  await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
  await expect(text(page, 'Selected items')).toHaveCount(0);
  await expect(panel(page).locator('a2ui-card')).toHaveCount(1);
  expect(requests).toHaveLength(2);
  expect(requests[1].contents).toHaveLength(1);
  expect(lastText(requests[1])).toBe(sidebarRequest('many', 'sidebar-2'));
  expect(errors).toEqual([]);
});

test('sidebar: a selection change inside the context key reaches the surface as data', async ({
  page,
}) => {
  const requests = await replay(page, [read('sidebar.json').responses[0]]);
  const errors = await open(page, '#list');
  await item(page, 'Alpha').check();
  await item(page, 'Beta').check();
  await toggle(page).click();
  await expect(text(panel(page), '2')).toBeVisible();
  await item(page, 'Gamma').check();
  await expect(text(panel(page), '3')).toBeVisible();
  await expect(text(panel(page), 'Selected items')).toBeVisible();
  expect(requests).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('sidebar: with nothing selected the panel shows its own content and makes no request, also after a surface', async ({
  page,
}) => {
  const recording = read('live-sidebar.json');
  // A recording holds one generation, so the second one gets a hand-written reply for its own surface id.
  const second = block('sidebar-2', 'Second generation');
  const requests = await replay(page, [...recording.responses, second]);
  const errors = await open(page, '#list');
  await toggle(page).click();
  await expect(panel(page).getByText('Select one or more items')).toBeVisible();
  await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
  expect(requests).toHaveLength(0);

  await toggle(page).click();
  await item(page, 'Alpha').check();
  await item(page, 'Beta').check();
  await toggle(page).click();
  await expect(panel(page).locator('a2ui-card')).toHaveCount(1);
  await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
  expect(requests).toHaveLength(recording.responses.length);
  expect(lastText(requests[0])).toBe(recording.request);

  // A new key with the panel closed: the panel makes one request when it shows again.
  await toggle(page).click();
  await item(page, 'Beta').uncheck();
  await toggle(page).click();
  await expect(text(panel(page), 'Second generation')).toBeVisible();
  await expect(counted(page, 2)).toHaveCount(0);
  await expect(panel(page).locator('a2ui-card')).toHaveCount(1);
  await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
  expect(requests).toHaveLength(recording.responses.length + 1);
  expect(requests.at(-1)!.contents).toHaveLength(1);
  expect(lastText(requests.at(-1)!)).toBe(sidebarRequest('one', 'sidebar-2'));

  await item(page, 'Alpha').uncheck();
  await expect(panel(page).locator('a2ui-card')).toHaveCount(0);
  await expect(panel(page).getByText('Select one or more items')).toBeVisible();
  await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
  expect(requests).toHaveLength(recording.responses.length + 1);
  expect(errors).toEqual([]);
});

test('sidebar: a press runs the write handler once with the names from the host path, and the answer updates the surface', async ({
  page,
}) => {
  const fixture = read('sidebar.json');
  const requests = await replay(page, fixture.responses);
  const errors = await open(page, '#list');
  await item(page, 'Alpha').check();
  await item(page, 'Beta').check();
  await toggle(page).click();
  await expect(text(panel(page), '2')).toBeVisible();
  // The model wrote no names: the host writes them, and the same key makes no new request.
  await item(page, 'Gamma').check();
  await expect(text(panel(page), '3')).toBeVisible();
  await panel(page).getByRole('button', {name: 'Pin selection'}).click();

  await expect(text(panel(page), 'Pinned')).toBeVisible();
  await expect(page.getByText('Pins: 3')).toBeVisible();
  expect(requests).toHaveLength(2);
  // The panel's own history: its request, the answer, the action. No conversation turn.
  expect(requests[1].contents.map(c => c.role)).toEqual(['user', 'model', 'user']);

  expect(JSON.parse(lastText(requests[1])).a2ui.messages[0].action).toMatchObject({
    name: 'pin_selection',
    surfaceId: 'sidebar-1',
    context: {names: ['Alpha', 'Beta', 'Gamma']},
  });
  expect(errors).toEqual([]);
});

test('replay: a request of another standing target does not take the reply of the flow', async ({
  page,
}) => {
  const fixture = read('sidebar.json');
  const requests = await replay(page, [fixture.responses[0]], undefined, turn =>
    turn.includes('the top of the home screen'),
  );
  await open(page, '#home');
  await expect(home(page)).toHaveAttribute('aria-busy', 'false');
  await page.getByRole('link', {name: 'List'}).click();
  await item(page, 'Alpha').check();
  await toggle(page).click();
  await expect(text(panel(page), 'Selected items')).toBeVisible();
  expect(requests).toHaveLength(1);
  expect(lastText(requests[0])).toBe(fixture.request);
});

test('home: one request with the fixed date, none after navigation, and data with no request', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-11-13T12:00:00Z'));
  const fixture = read('home.json');
  const requests = await replay(page, fixture.responses);
  const errors = await open(page, '#home');
  await expect(text(home(page), '2026-11-13')).toBeVisible();
  await expect(text(home(page), '0')).toBeVisible();
  await expect(home(page).getByText('Welcome back.')).toHaveCount(0);

  await page.getByRole('link', {name: 'List'}).click();
  await item(page, 'Alpha').check();
  await page.getByRole('link', {name: 'Home'}).click();
  await expect(text(home(page), '1')).toBeVisible();
  await expect(text(home(page), '2026-11-13')).toBeVisible();
  expect(requests).toHaveLength(1);
  expect(lastText(requests[0])).toBe(fixture.request);
  expect(errors).toEqual([]);
});

test('home: a failed turn shows one retry control and keeps the app content', async ({page}) => {
  // The retry is a new generation, so its answer names the next surface id.
  const requests = await replay(page, [
    [],
    textResponse(['<a2ui>\nsurface("home-2")\nroot = Card(Text($/selected_count))\n</a2ui>']),
  ]);
  const errors = await open(page, '#home');
  await expect(home(page).getByRole('alert')).toHaveText('The model gave no reply. Retry');
  await expect(home(page).getByRole('button', {name: 'Retry'})).toHaveCount(1);
  await expect(home(page).getByText('Welcome back. 0 selected.')).toBeVisible();
  await expect(home(page)).toHaveAttribute('aria-busy', 'false');

  await home(page).getByRole('button', {name: 'Retry'}).click();
  await expect(text(home(page), '0')).toBeVisible();
  await expect(home(page).getByRole('alert')).toHaveCount(0);
  expect(requests).toHaveLength(2);
  expect(lastText(requests[1])).toContain('surface("home-2")');
  expect(errors).toEqual([]);
});

test('live recordings replay: host data wins over the value the model wrote, and later writes show', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-11-13T12:00:00Z'));
  const sidebar = read('live-sidebar.json');
  const homeFixture = read('live-home.json');
  const requests = await replay(page, [...sidebar.responses, ...homeFixture.responses]);
  const errors = await open(page, '#list');
  await item(page, 'Alpha').check();
  await item(page, 'Beta').check();
  await toggle(page).click();
  await expect(counted(panel(page), 2)).toBeVisible();
  await item(page, 'Gamma').check();
  await expect(counted(panel(page), 3)).toBeVisible();
  expect(lastText(requests[0])).toBe(sidebar.request);

  await page.getByRole('link', {name: 'Home'}).click();
  // The recorded block writes $/selected_count = 0; the host's 3 is applied after it.
  await expect(text(home(page), 'Selected Count: 3')).toBeVisible();
  await expect(text(home(page), 'Today: 2026-11-13')).toBeVisible();
  expect(lastText(requests[1])).toBe(homeFixture.request);
  expect(requests).toHaveLength(1 + homeFixture.responses.length);
  expect(errors).toEqual([]);
});

test('home: a surface under another id is removed, and one error turn repeats the id', async ({
  page,
}) => {
  const requests = await replay(page, [block('panel', 'Wrong id'), block('home-1', 'Right id')]);
  const errors = await open(page, '#home');
  await expect(text(home(page), 'Right id')).toBeVisible();
  await expect(home(page)).toHaveAttribute('aria-busy', 'false');
  await expect(page.getByText('Wrong id')).toHaveCount(0);
  expect(requests).toHaveLength(2);
  expect(lastText(requests[0])).toContain('surface("home-1")');
  expect(requests[1].contents.map(c => c.role)).toEqual(['user', 'model', 'user']);
  const sent = JSON.parse(lastText(requests[1])).a2ui.messages;
  expect(sent).toHaveLength(1);
  expect(sent[0].error.surfaceId).toBe('panel');
  expect(sent[0].error.message).toContain('surface("home-1")');
  expect(errors).toEqual([]);
});

test('home: after 2 error turns in a row, the error state shows one retry control', async ({
  page,
}) => {
  const requests = await replay(page, [
    block('x1', 'Wrong 1'),
    block('x2', 'Wrong 2'),
    block('x3', 'Wrong 3'),
    block('home-2', 'Right id'),
  ]);
  const errors = await open(page, '#home');
  await expect(home(page).getByRole('alert')).toContainText('after 2 error turns');
  await expect(home(page).getByRole('button', {name: 'Retry'})).toHaveCount(1);
  await expect(home(page).getByText('Welcome back. 0 selected.')).toBeVisible();
  await expect(home(page)).toHaveAttribute('aria-busy', 'false');
  expect(requests).toHaveLength(3);

  await home(page).getByRole('button', {name: 'Retry'}).click();
  await expect(text(home(page), 'Right id')).toBeVisible();
  await expect(home(page).getByRole('alert')).toHaveCount(0);
  expect(requests).toHaveLength(4);
  expect(requests[3].contents).toHaveLength(1);
  expect(lastText(requests[3])).toContain('surface("home-2")');
  expect(errors).toEqual([]);
});

test('sidebar: a reply that ends after the selection is cleared is dropped', async ({page}) => {
  const fixture = read('sidebar.json');
  let release!: () => void;
  const held = new Promise<void>(resolve => (release = resolve));
  const requests = await replay(page, fixture.responses.slice(0, 1), () => held);
  const errors = await open(page, '#list');
  await item(page, 'Alpha').check();
  await toggle(page).click();
  await expect.poll(() => requests.length).toBe(1);
  await item(page, 'Alpha').uncheck();
  release();

  await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
  await expect(panel(page).getByText('Select one or more items')).toBeVisible();
  await expect(text(page, 'Selected items')).toHaveCount(0);
  expect(requests).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('home: a cut-off answer is removed, and the old surface stays with one retry control', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-11-13T12:00:00Z'));
  const requests = await replay(page, [
    block('home-1', 'First'),
    textResponse(['<a2ui>\nsurface("home-2")\nroot = Card(Text("Cut off"))\n']),
  ]);
  const errors = await open(page, '#home');
  await expect(text(home(page), 'First')).toBeVisible();
  await page.clock.setFixedTime(new Date('2026-11-14T12:00:00Z'));
  await page.getByRole('link', {name: 'List'}).click();
  await expect(item(page, 'Alpha')).toBeVisible();
  await page.getByRole('link', {name: 'Home'}).click();

  await expect(home(page).getByRole('alert')).toHaveText('The answer was cut off. Retry');
  await expect(home(page).getByRole('button', {name: 'Retry'})).toHaveCount(1);
  await expect(home(page)).toHaveAttribute('aria-busy', 'false');
  await expect(text(home(page), 'First')).toBeVisible();
  await expect(text(page, 'Cut off')).toHaveCount(0);
  await expect(home(page).locator('a2ui-card')).toHaveCount(1);
  // No error turn: a cut-off answer is not the model's mistake to correct.
  expect(requests).toHaveLength(2);
  expect(errors).toEqual([]);
});

test('home: a new date, seen when the region shows again, makes exactly one new request', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-11-13T12:00:00Z'));
  const requests = await replay(page, [
    read('home.json').responses[0],
    textResponse(['<a2ui>\nsurface("home-2")\nroot = Card(Text($/today))\n</a2ui>']),
  ]);
  const errors = await open(page, '#home');
  await expect(text(home(page), '2026-11-13')).toBeVisible();
  await expect(home(page)).toHaveAttribute('aria-busy', 'false');

  await page.clock.setFixedTime(new Date('2026-11-14T12:00:00Z'));
  await page.getByRole('link', {name: 'List'}).click();
  // Until the list shows, a suspended screen keeps the region mounted.
  await expect(item(page, 'Alpha')).toBeVisible();
  await page.getByRole('link', {name: 'Home'}).click();
  await expect(text(home(page), '2026-11-14')).toBeVisible();
  await expect(home(page).locator('a2ui-card')).toHaveCount(1);
  await expect(home(page)).toHaveAttribute('aria-busy', 'false');
  expect(requests).toHaveLength(2);
  expect(requests[1].contents).toHaveLength(1);
  expect(lastText(requests[1])).toBe(homeRequest('2026-11-14', 'home-2'));
  expect(errors).toEqual([]);
});

test('home: a press runs the write handler once, and the follow-up uses the region history', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-11-13T12:00:00Z'));
  const requests = await replay(page, [
    textResponse([
      '<a2ui>\nsurface("home-1")\nroot = Card(col)\ncol = Column([d, b])\nd = Text($/today)\nb = Button(Text("Pin today"), action=Event("pin", {day: $/today}))\n</a2ui>',
    ]),
    textResponse(['<a2ui>\nsurface("home-1", update=true)\nd = Text("Pinned")\n</a2ui>']),
  ]);
  const errors = await open(page, '#home');
  await home(page).getByRole('button', {name: 'Pin today'}).click();
  await expect(text(home(page), 'Pinned')).toBeVisible();
  await expect(home(page)).toHaveAttribute('aria-busy', 'false');
  expect(requests).toHaveLength(2);
  expect(requests[1].contents.map(c => c.role)).toEqual(['user', 'model', 'user']);
  expect(requests[1].contents[0].parts[0].text).toBe(homeRequest('2026-11-13', 'home-1'));
  expect(JSON.parse(lastText(requests[1])).a2ui.messages[0].action).toMatchObject({
    name: 'pin',
    surfaceId: 'home-1',
    context: {day: '2026-11-13'},
  });

  await page.getByRole('link', {name: 'List'}).click();
  await expect(page.getByText('Pins: 1')).toBeVisible();
  expect(errors).toEqual([]);
});

test('no key: each container shows its normal content and one key control, and nothing is sent', async ({
  page,
}) => {
  let sent = 0;
  await page.route(
    url => url.hostname === 'generativelanguage.googleapis.com',
    route => (sent++, route.abort()),
  );
  const errors = await open(page, '#home');
  const keyLink = (scope: Locator) => scope.getByRole('link', {name: 'Add a Gemini key'});
  await expect(home(page).getByText('Welcome back. 0 selected.')).toBeVisible();
  await expect(keyLink(home(page))).toHaveCount(1);
  await expect(home(page)).toHaveAttribute('aria-busy', 'false');

  await page.getByRole('link', {name: 'List'}).click();
  await item(page, 'Alpha').check();
  await toggle(page).click();
  await expect(panel(page).getByText('The assistant needs a key.')).toBeVisible();
  await expect(keyLink(panel(page))).toHaveCount(1);
  await expect(panel(page)).toHaveAttribute('aria-busy', 'false');

  await page.getByRole('link', {name: 'Chat'}).click();
  const chat = page.getByRole('main');
  await expect(keyLink(chat)).toHaveCount(1);
  await expect(chat.getByRole('button', {name: 'Send'})).toBeDisabled();
  await expect(chat.getByRole('textbox', {name: 'Gemini key'})).toHaveCount(0);
  await keyLink(chat).click();
  await expect(page.getByRole('textbox', {name: 'Gemini key'})).toBeVisible();
  expect(sent).toBe(0);
  expect(errors).toEqual([]);
});

test('standing: a held reply ends in the error state, and the target is no longer busy', async () => {
  const held: ChatClient = {
    async *generate() {
      await new Promise(() => {});
    },
  };
  const session = new GenerationSession({
    client: held,
    instructions: '',
    catalogs: [basicCatalog],
    replyTimeoutMs: 50,
  });
  session.show('home', '2026-11-13', id => homeRequest('2026-11-13', id));
  expect(session.slot('home').busy).toBe(true);
  await expect.poll(() => session.slot('home').busy).toBe(false);
  expect(session.slot('home')).toEqual({
    surface: undefined,
    busy: false,
    error: 'The request failed: Error: The model sent nothing for 0.05 s.',
  });
});

test('sidebar: a queued generation for an old context key never starts', async ({page}) => {
  const fixture = read('sidebar.json');
  let release!: () => void;
  const held = new Promise<void>(resolve => (release = resolve));
  const requests = await replay(page, [fixture.responses[0], block('sidebar-3', 'Third')], n =>
    n === 1 ? held : Promise.resolve(),
  );
  const errors = await open(page, '#list');
  await item(page, 'Alpha').check();
  await toggle(page).click();
  await expect.poll(() => requests.length).toBe(1);
  // sidebar-2 is queued behind the held request, then its selection is cleared.
  await item(page, 'Alpha').uncheck();
  await item(page, 'Beta').check();
  await item(page, 'Beta').uncheck();
  await item(page, 'Gamma').check();
  release();

  await expect(text(panel(page), 'Third')).toBeVisible();
  await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
  await expect(text(page, 'Selected items')).toHaveCount(0);
  expect(requests).toHaveLength(2);
  expect(lastText(requests[1])).toBe(sidebarRequest('one', 'sidebar-3'));
  expect(errors).toEqual([]);
});

test('standing: an error in an answer for an old context key does not go out with the new generation', async () => {
  const requests: string[][] = [];
  let streaming!: () => void;
  const started = new Promise<void>(resolve => (streaming = resolve));
  let release!: () => void;
  const held = new Promise<void>(resolve => (release = resolve));
  const client: ChatClient = {
    async *generate(_system, turns) {
      requests.push(turns.map(turn => turn.text));
      if (requests.length > 1) {
        yield `<a2ui>\nsurface("home-${requests.length}")\nroot = Card(Text("new"))\n</a2ui>`;
        return;
      }
      yield 'Old.\n';
      streaming();
      await held;
      yield '<a2ui>\nsurface("bad")\nroot = Card(Nope("x"))\n</a2ui>\n<a2ui>\nsurface("home-1")\nroot = Card(Text("old"))\n</a2ui>';
    },
  };
  const session = new GenerationSession({client, instructions: '', catalogs: [basicCatalog]});
  session.show('home', 'a', id => `request a ${id}`);
  await started;
  session.show('home', 'b', id => `request b ${id}`);
  release();

  await expect.poll(() => session.slot('home').busy).toBe(false);
  expect(requests).toEqual([['request a home-1'], ['request b home-2']]);
  expect(session.slot('home').surface?.id).toBe('home-2');
});

test('sidebar: a late answer of an old generation stays out of the history of the new one', async ({
  page,
}) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => (release = resolve));
  const second = [
    '<a2ui>\nsurface("sidebar-2")\nroot = Card(b)\nb = Button(Text("Pin selection"), action=Event("pin_selection", {names: $/context/selected_names}))\n</a2ui>',
  ];
  const requests = await replay(
    page,
    [
      block('sidebar-1', 'Old answer'),
      textResponse(second),
      textResponse(['<a2ui>\nsurface("sidebar-2", update=true)\nb = Text("Pinned")\n</a2ui>']),
    ],
    n => (n === 1 ? held : Promise.resolve()),
  );
  const errors = await open(page, '#list');
  await item(page, 'Alpha').check();
  await toggle(page).click();
  await expect.poll(() => requests.length).toBe(1);
  await item(page, 'Beta').check();
  release();

  await panel(page).getByRole('button', {name: 'Pin selection'}).click();
  await expect(text(panel(page), 'Pinned')).toBeVisible();
  await expect(text(page, 'Old answer')).toHaveCount(0);
  await expect(panel(page).locator('a2ui-card')).toHaveCount(1);
  expect(requests).toHaveLength(3);
  const request = {role: 'user', parts: [{text: sidebarRequest('many', 'sidebar-2')}]};
  expect(requests[1].contents).toEqual([request]);
  expect(requests[2].contents.map(c => c.role)).toEqual(['user', 'model', 'user']);
  expect(requests[2].contents[0]).toEqual(request);
  expect(requests[2].contents[1].parts[0].text).toBe(second[0]);
  expect(errors).toEqual([]);
});

test('with the system in dark mode, the page of an app with no dark theme stays light', async ({
  page,
}) => {
  await page.emulateMedia({colorScheme: 'dark'});
  await open(page, '#home');
  await expect(home(page)).toBeVisible();
  const state = await page.evaluate(() => ({
    injected: document.adoptedStyleSheets.some(sheet =>
      [...sheet.cssRules].some(rule => rule.cssText.includes('light-dark(')),
    ),
    color: getComputedStyle(document.body).color,
  }));
  expect(state).toEqual({injected: true, color: 'rgb(0, 0, 0)'});
});

test('settings: the key field never shows the stored key, and the key can be removed', async ({
  page,
}) => {
  await page.addInitScript(() =>
    window.localStorage.setItem('a2ui-gemini-key', 'stored-key-value'),
  );
  await open(page, '#settings');
  const field = page.getByRole('textbox', {name: 'Gemini key'});
  await expect(field).toHaveValue('');
  await expect(field).toHaveAttribute('placeholder', 'A key is stored');

  await page.getByRole('button', {name: 'Remove key'}).click();
  await expect(field).toHaveAttribute('placeholder', 'Paste your key');
  await expect(page.getByRole('button', {name: 'Remove key'})).toHaveCount(0);
  expect(await page.evaluate(() => window.localStorage.getItem('a2ui-gemini-key'))).toBeNull();
});
