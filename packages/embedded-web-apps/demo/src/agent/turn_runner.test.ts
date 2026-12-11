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

import type {AgentToRendererMessage} from '@a2ui/web_core/v1_0';
import {describe, expect, it, vi} from 'vitest';

import {LOAN_FOLLOW_UP, LOAN_USE_CASE, SALES_USE_CASE, TRIP_USE_CASE} from '../use_cases';
import {
  createBundledReplayModel,
  type ChatMessage,
  type ModelCall,
  type ModelClient,
  type ModelStreamRequest,
} from './gemini';
import {buildAgentCatalogs, buildSystemPrompt} from './prompt';
import {Conversation, TurnRunner, type TurnEvent} from './turn_runner';

const GOOD_APP = `Here is your planner.
<a2ui>
surface("trip")
$/trip/stops = ["Louvre", "Eiffel Tower"]
root = Column(children=[title, planner])
title = Text(text="## Trip")
planner = EmbeddedWebApp(title="Reorder", height=300, source=r"""
import { useData } from "a2ui";
export default function App() {
  const [stops] = useData<string[]>("/trip/stops", []);
  return <ol>{stops.map((s) => <li key={s}>{s}</li>)}</ol>;
}
""")
</a2ui>`;

const BAD_APP = GOOD_APP.replace('import { useData } from "a2ui";', 'import _ from "lodash";');

class ScriptedModel implements ModelClient {
  readonly name = 'scripted';
  readonly mode = 'replay' as const;
  readonly histories: ChatMessage[][] = [];
  private readonly answers: Array<string | Error>;

  constructor(...answers: Array<string | Error>) {
    this.answers = answers;
  }

  stream(request: ModelStreamRequest): ModelCall {
    this.histories.push([...request.history]);
    const answer = this.answers[request.attempt - 1];
    return {
      chunks: this.makeChunks(answer),
      usage: {promptTokens: 10, outputTokens: 5, thoughtsTokens: 0},
    };
  }

  private async *makeChunks(answer: string | Error): AsyncGenerator<string, void, void> {
    if (answer instanceof Error) {
      yield GOOD_APP.slice(0, GOOD_APP.indexOf('planner ='));
      throw answer;
    }
    for (let i = 0; i < answer.length; i += 17) {
      yield answer.slice(i, i + 17);
    }
  }
}

function messagesOf(events: readonly TurnEvent[]): AgentToRendererMessage[] {
  return events
    .filter((event): event is Extract<TurnEvent, {type: 'a2ui'}> => event.type === 'a2ui')
    .map(event => event.message);
}

async function runTurn(
  model: ModelClient,
  conversation: Conversation,
  prompt = 'plan my trip',
  key = prompt,
): Promise<TurnEvent[]> {
  const runner = new TurnRunner(model, buildAgentCatalogs({delayMs: 0}), 'system');
  const events: TurnEvent[] = [];
  for await (const event of runner.run(conversation, prompt, {key})) {
    events.push(event);
  }
  return events;
}

describe('TurnRunner', () => {
  it('streams messages, emits app_pending early, and commits the turn', async () => {
    const conversation = new Conversation('c1');
    const events = await runTurn(new ScriptedModel(GOOD_APP), conversation);

    const kinds = events.map(e => e.type);
    expect(kinds[0]).toBe('turn');
    expect(kinds.slice(-2)).toEqual(['debug', 'done']);
    expect(kinds).toContain('app_pending');
    const lastA2uiIndex = kinds.lastIndexOf('a2ui');
    expect(kinds.indexOf('app_pending')).toBeLessThan(lastA2uiIndex);

    const debugEvent = events[events.length - 2] as Extract<TurnEvent, {type: 'debug'}>;
    expect(debugEvent.debug.ok).toBe(true);
    expect(debugEvent.debug.retries).toBe(0);
    expect(debugEvent.debug.embeddedApps[0].id).toBe('planner');
    expect(debugEvent.debug.embeddedApps[0].source).toContain('useData<string[]>("/trip/stops"');
    expect(conversation.history.map(m => m.role)).toEqual(['user', 'model']);
    expect(conversation.committed).toEqual(debugEvent.debug.messages);
  });

  it('retries once with validation errors and removes the failed surface', async () => {
    const model = new ScriptedModel(BAD_APP, GOOD_APP);
    const conversation = new Conversation('c1');
    const events = await runTurn(model, conversation);

    const retry = events.find((e): e is Extract<TurnEvent, {type: 'retry'}> => e.type === 'retry');
    expect(retry).toBeDefined();
    expect(retry!.attempt).toBe(2);
    expect(retry!.errors.some(err => err.includes('lodash'))).toBe(true);

    const deletes = messagesOf(events)
      .map(m => (m as unknown as Record<string, unknown>)['deleteSurface'])
      .filter(Boolean);
    expect(deletes).toEqual([{surfaceId: 'trip'}]);

    expect(model.histories[1].map(m => m.role)).toEqual(['user', 'model', 'user']);
    expect(model.histories[1][2].text).toContain('lodash');

    const debugEvent = events.find(
      (e): e is Extract<TurnEvent, {type: 'debug'}> => e.type === 'debug',
    )!;
    expect(debugEvent.debug.ok).toBe(true);
    expect(debugEvent.debug.retries).toBe(1);
    expect(debugEvent.debug.attempts.map(a => a.ok)).toEqual([false, true]);
  });

  it('gives up after a second validation failure without mutating conversation', async () => {
    const conversation = new Conversation('c1');
    const events = await runTurn(new ScriptedModel(BAD_APP, BAD_APP), conversation);

    expect(events.filter(e => e.type === 'retry')).toHaveLength(1);
    expect(events.some(e => e.type === 'error')).toBe(true);
    const done = events[events.length - 1] as Extract<TurnEvent, {type: 'done'}>;
    expect(done.ok).toBe(false);
    expect(conversation.history).toEqual([]);
    expect(conversation.committed).toEqual([]);
  });

  it('updates an existing surface in a later turn', async () => {
    const conversation = new Conversation('c1');
    await runTurn(new ScriptedModel(GOOD_APP), conversation);

    const update = '<a2ui>\nsurface("trip")\ntitle = Text(text="## Your trip")\n</a2ui>';
    const events = await runTurn(new ScriptedModel(update), conversation);

    const messages = messagesOf(events);
    expect(messages.length).toBeGreaterThan(0);
    expect(
      messages.every(m => {
        const keys = Object.keys(m as unknown as Record<string, unknown>);
        return keys.length === 2 && keys.includes('version') && keys.includes('updateComponents');
      }),
    ).toBe(true);
    expect(messages[messages.length - 1]).toEqual({
      version: '1.0',
      updateComponents: {
        surfaceId: 'trip',
        components: [
          {
            id: 'title',
            component: 'Text',
            '@catalogId': 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json',
            text: '## Your trip',
          },
        ],
      },
    });
    expect((events[events.length - 1] as Extract<TurnEvent, {type: 'done'}>).ok).toBe(true);
  });

  it('replaces an earlier surface when rewritten with root', async () => {
    const conversation = new Conversation('c1');
    await runTurn(new ScriptedModel(GOOD_APP), conversation);

    const rewrite = GOOD_APP.replace('"## Trip"', '"## Trip, take two"');
    const events = await runTurn(new ScriptedModel(rewrite), conversation);

    const messages = messagesOf(events);
    const deleteIdx = messages.findIndex(
      m =>
        ((m as unknown as Record<string, {surfaceId?: string}>)['deleteSurface']?.surfaceId ??
          null) === 'trip',
    );
    const createIdx = messages.findIndex(m => 'createSurface' in (m as unknown as object));
    expect(deleteIdx).toBeGreaterThanOrEqual(0);
    expect(createIdx).toBeGreaterThan(deleteIdx);

    const debugEvent = events.find(
      (e): e is Extract<TurnEvent, {type: 'debug'}> => e.type === 'debug',
    )!;
    expect(debugEvent.debug.attempts[0].replacedSurfaces).toEqual(['trip']);
    expect(
      conversation.committed.filter(m => 'createSurface' in (m as unknown as object)),
    ).toHaveLength(1);
    expect(JSON.stringify(conversation.committed)).toContain('take two');
  });

  it('restores earlier surfaces when a later update attempt fails', async () => {
    const conversation = new Conversation('c1');
    await runTurn(new ScriptedModel(GOOD_APP), conversation);
    const turnOne = [...conversation.committed];

    const badUpdate = `<a2ui>
surface("trip")
title = Text(text="## Changed")
planner = EmbeddedWebApp(title="Reorder", height=300, source=r"""
import _ from "lodash";
export default function App() { return null; }
""")
</a2ui>`;
    const events = await runTurn(new ScriptedModel(badUpdate, badUpdate), conversation);

    const restoreIndices = events
      .map((e, i) => (e.type === 'restore_surface' ? i : -1))
      .filter(i => i >= 0);
    expect(restoreIndices).toHaveLength(2);
    const restored = events
      .slice(restoreIndices[0] + 1, restoreIndices[0] + 1 + 1 + turnOne.length)
      .map(e => (e as Extract<TurnEvent, {type: 'a2ui'}>).message);
    expect(restored).toEqual([{version: '1.0', deleteSurface: {surfaceId: 'trip'}}, ...turnOne]);
    expect(conversation.committed).toEqual(turnOne);
    expect((events[events.length - 1] as Extract<TurnEvent, {type: 'done'}>).ok).toBe(false);
  });

  it('rolls back on non-retryable model failures and still emits debug and done', async () => {
    const conversation = new Conversation('c1');
    const events = await runTurn(new ScriptedModel(new Error('503 overloaded')), conversation);

    const kinds = events.map(e => e.type);
    expect(kinds).not.toContain('retry');
    const err = events.find((e): e is Extract<TurnEvent, {type: 'error'}> => e.type === 'error')!;
    expect(err.message).toContain('503 overloaded');
    expect(kinds.slice(-2)).toEqual(['debug', 'done']);
    expect((events[events.length - 1] as Extract<TurnEvent, {type: 'done'}>).ok).toBe(false);

    const msgs = messagesOf(events);
    expect(msgs.filter(m => 'createSurface' in (m as unknown as object))).toHaveLength(1);
    expect(msgs.filter(m => 'deleteSurface' in (m as unknown as object))).toHaveLength(1);
  });

  it('prepends client notes to the next turn once and clears them only after success', async () => {
    const conversation = new Conversation('c1', {
      notes: ['APP_ERROR on surface trip: boom'],
    });
    const failed = await runTurn(new ScriptedModel(new Error('network down')), conversation);
    expect((failed.at(-1) as Extract<TurnEvent, {type: 'done'}>).ok).toBe(false);
    expect(conversation.notes).toEqual(['APP_ERROR on surface trip: boom']);

    const model = new ScriptedModel(GOOD_APP);
    await runTurn(model, conversation);

    expect(model.histories[0].at(-1)!.text).toContain('boom');
    expect(conversation.notes).toEqual([]);
  });

  it('preserves same-chunk prose when replacing an earlier surface', async () => {
    const conversation = new Conversation('c1');
    await runTurn(new ScriptedModel(GOOD_APP), conversation);

    const singleChunkRewrite = GOOD_APP.replace('Here is your planner.', 'Fresh version below.');
    const singleChunkModel: ModelClient = {
      name: 'single-chunk',
      mode: 'replay',
      stream() {
        return {
          chunks: (async function* () {
            yield singleChunkRewrite;
          })(),
          usage: {promptTokens: 10, outputTokens: 5, thoughtsTokens: 0},
        };
      },
    };
    const events = await runTurn(singleChunkModel, conversation);
    const prose = events
      .filter((event): event is Extract<TurnEvent, {type: 'text'}> => event.type === 'text')
      .map(event => event.text)
      .join('');
    expect(prose).toContain('Fresh version below.');
    expect((events.at(-1) as Extract<TurnEvent, {type: 'done'}>).ok).toBe(true);
  });

  it('aborts mid-stream without committing a truncated turn and rolls back created surfaces', async () => {
    const conversation = new Conversation('c1');
    const controller = new AbortController();
    const abortingModel: ModelClient = {
      name: 'aborting',
      mode: 'live',
      stream(request) {
        return {
          chunks: (async function* () {
            yield GOOD_APP.slice(0, GOOD_APP.indexOf('planner ='));
            controller.abort();
            if (request.signal?.aborted) {
              throw new DOMException('Aborted', 'AbortError');
            }
          })(),
          usage: {promptTokens: 10, outputTokens: 2, thoughtsTokens: 0},
        };
      },
    };
    const runner = new TurnRunner(abortingModel, buildAgentCatalogs({delayMs: 0}), 'system');
    const events: TurnEvent[] = [];
    for await (const event of runner.run(conversation, 'plan my trip', {
      key: 'plan my trip',
      signal: controller.signal,
    })) {
      events.push(event);
    }

    expect(events.some(event => event.type === 'retry')).toBe(false);
    const err = events.find((e): e is Extract<TurnEvent, {type: 'error'}> => e.type === 'error')!;
    expect(err.message).toBe('The model took too long to answer.');
    expect((events.at(-1) as Extract<TurnEvent, {type: 'done'}>).ok).toBe(false);
    expect(conversation.history).toEqual([]);
    expect(conversation.committed).toEqual([]);
    const msgs = messagesOf(events);
    expect(msgs.filter(m => 'deleteSurface' in (m as unknown as object))).toHaveLength(1);
  });

  it('uses crypto.getRandomValues for turnId when crypto.randomUUID is unavailable', async () => {
    const getRandomValues = vi.fn((bytes: Uint8Array) => {
      bytes.set([0xde, 0xad, 0xbe, 0xef, 0x01, 0x23]);
      return bytes;
    });
    vi.stubGlobal('crypto', {getRandomValues});
    try {
      const events = await runTurn(new ScriptedModel(GOOD_APP), new Conversation('c1'));
      const turnEvent = events[0] as Extract<TurnEvent, {type: 'turn'}>;
      expect(getRandomValues).toHaveBeenCalledTimes(1);
      expect(turnEvent.turnId).toBe('deadbeef0123');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('rolls back earlier surfaces when a surface-rewrite reparse fails', async () => {
    const conversation = new Conversation('c1');
    await runTurn(new ScriptedModel(GOOD_APP), conversation);
    const turnOne = [...conversation.committed];

    const chunk1 = `<a2ui>
surface("extra")
root = Text(text="Temporary surface")
</a2ui>
`;
    const chunk2 = `<a2ui>
surface("trip")
root = Text(text="Rewritten trip")
</a2ui>
<a2ui>
surface("broken")
root = UnknownWidget(text="boom")
</a2ui>`;

    const failingRewriteModel: ModelClient = {
      name: 'failing-rewrite',
      mode: 'replay',
      stream() {
        return {
          chunks: (async function* () {
            yield chunk1;
            yield chunk2;
          })(),
          usage: {promptTokens: 10, outputTokens: 5, thoughtsTokens: 0},
        };
      },
    };

    const events = await runTurn(failingRewriteModel, conversation);
    const attempt1Messages = events
      .filter(
        (event): event is Extract<TurnEvent, {type: 'a2ui'}> =>
          event.type === 'a2ui' && event.attempt === 1,
      )
      .map(event => event.message);

    const createdExtra = attempt1Messages.some(
      message =>
        ((message as unknown as Record<string, {surfaceId?: string}>)['createSurface']?.surfaceId ??
          null) === 'extra',
    );
    const deletedExtra = attempt1Messages.some(
      message =>
        ((message as unknown as Record<string, {surfaceId?: string}>)['deleteSurface']?.surfaceId ??
          null) === 'extra',
    );
    const restoredTrip = events.some(
      event => event.type === 'restore_surface' && event.surfaceId === 'trip',
    );
    const debugEvent = events.find(
      (event): event is Extract<TurnEvent, {type: 'debug'}> => event.type === 'debug',
    )!;

    expect(debugEvent.debug.attempts[0].replacedSurfaces).toEqual(['trip']);
    expect(createdExtra).toBe(true);
    expect(deletedExtra).toBe(true);
    expect(restoredTrip).toBe(true);
    expect(conversation.committed).toEqual(turnOne);
    expect((events.at(-1) as Extract<TurnEvent, {type: 'done'}>).ok).toBe(false);
  });
});

describe('Bundled recordings & prompt', () => {
  it('replays all three starter use cases cleanly through ExpressFormat and ReactAppTransformer', async () => {
    const replay = createBundledReplayModel(Infinity);

    // 1. Loan + follow-up rewrite + action
    const loanConv = new Conversation('loan');
    const loanEvents = await runTurn(replay, loanConv, LOAN_USE_CASE.prompt);
    expect((loanEvents.at(-1) as Extract<TurnEvent, {type: 'done'}>).ok).toBe(true);
    const loanFollowUp = await runTurn(replay, loanConv, LOAN_FOLLOW_UP);
    expect((loanFollowUp.at(-1) as Extract<TurnEvent, {type: 'done'}>).ok).toBe(true);
    const loanAction = await runTurn(replay, loanConv, '[action]', 'action:emailPlan');
    expect((loanAction.at(-1) as Extract<TurnEvent, {type: 'done'}>).ok).toBe(true);

    // 2. Trip + action
    const tripConv = new Conversation('trip');
    const tripEvents = await runTurn(replay, tripConv, TRIP_USE_CASE.prompt);
    expect((tripEvents.at(-1) as Extract<TurnEvent, {type: 'done'}>).ok).toBe(true);
    const tripAction = await runTurn(replay, tripConv, '[action]', 'action:bookItinerary');
    expect((tripAction.at(-1) as Extract<TurnEvent, {type: 'done'}>).ok).toBe(true);

    // 3. Sales
    const salesConv = new Conversation('sales');
    const salesEvents = await runTurn(replay, salesConv, SALES_USE_CASE.prompt);
    expect((salesEvents.at(-1) as Extract<TurnEvent, {type: 'done'}>).ok).toBe(true);
    const salesDebug = salesEvents.find(
      (e): e is Extract<TurnEvent, {type: 'debug'}> => e.type === 'debug',
    )!;
    expect(salesDebug.debug.ok).toBe(true);
    expect(salesDebug.debug.embeddedApps.length).toBeGreaterThanOrEqual(1);

    // 4. App error + automatic repair recording
    const crashConv = new Conversation('crash');
    const crashEvents = await runTurn(replay, crashConv, 'Show me an app that crashes');
    expect((crashEvents.at(-1) as Extract<TurnEvent, {type: 'done'}>).ok).toBe(true);
    const repairEvents = await runTurn(replay, crashConv, '[app error]', 'app_error:crash');
    expect((repairEvents.at(-1) as Extract<TurnEvent, {type: 'done'}>).ok).toBe(true);
  });

  it('returns a helpful non-retryable error for unrecorded prompts', async () => {
    const replay = createBundledReplayModel(Infinity);
    const events = await runTurn(replay, new Conversation('x'), 'Write me a chess game');
    expect(events.some(e => e.type === 'retry')).toBe(false);
    const err = events.find((e): e is Extract<TurnEvent, {type: 'error'}> => e.type === 'error')!;
    expect(err.message).toContain('Gemini API key');
    expect((events.at(-1) as Extract<TurnEvent, {type: 'done'}>).ok).toBe(false);
  });

  it('builds the system prompt with Express rules and all five demo agent functions', () => {
    const catalogs = buildAgentCatalogs({delayMs: 0});
    const prompt = buildSystemPrompt(catalogs);

    expect(prompt).toContain('<a2ui>');
    expect(prompt).toContain('EmbeddedWebApp');
    for (const fn of [
      'estimateTravelTime',
      'querySales',
      'queryCompanies',
      'getCompanyDetails',
      'getOrderDetails',
    ]) {
      expect(prompt).toContain(`\`${fn}(`);
    }
  });
});
