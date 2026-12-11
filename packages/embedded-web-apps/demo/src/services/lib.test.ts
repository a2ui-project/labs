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

import {EMBEDDED_WEB_APP_CATALOG_ID, embeddedWebAppCatalog} from '@a2ui-labs/embedded-web-app';
import {describe, expect, it} from 'vitest';

import {recordingKey} from '../agent/gemini';
import {buildAgentCatalogs} from '../agent/prompt';
import {actionPrompt, appErrorPrompt, retryPrompt} from '../agent/turn_runner';
import {BridgeLog, writtenPaths} from './bridge_log';

describe('BridgeLog', () => {
  it('pairs responses with their requests and times them', () => {
    const log = new BridgeLog();
    log.record({
      type: 'message',
      direction: 'in',
      message: {jsonrpc: '2.0', id: 7, method: 'function/call', params: {name: 'querySales'}},
      time: 100,
    });
    const response = log.record({
      type: 'message',
      direction: 'out',
      message: {jsonrpc: '2.0', id: 7, result: {value: []}},
      time: 142,
    });

    expect(response.direction).toBe('host→app');
    expect(response.request).toEqual({method: 'function/call', durationMs: 42});
    expect(log.getEntries()).toHaveLength(2);
  });

  it('lists the paths the app wrote, once each in order', () => {
    const log = new BridgeLog();
    for (const [id, path] of [
      [1, '/trip/stops'],
      [2, '/trip/summary'],
      [3, '/trip/stops'],
    ] as const) {
      log.record({
        type: 'message',
        direction: 'in',
        message: {jsonrpc: '2.0', id, method: 'data/set', params: {path, value: 1}},
        time: id,
      });
    }

    expect(writtenPaths(log.getEntries())).toEqual(['/trip/stops', '/trip/summary']);
  });

  it('notifies subscribers and honors unsubscribe', () => {
    const log = new BridgeLog();
    let calls = 0;
    const stop = log.subscribe(() => calls++);
    log.record({type: 'ready', time: 1});
    stop();
    log.record({type: 'ready', time: 2});

    expect(calls).toBe(1);
  });
});

describe('prompt helpers', () => {
  it('normalizes recording keys across whitespace and case', () => {
    expect(recordingKey('  Hello   WORLD\n\tTest  ')).toBe('hello world test');
  });

  it('formats action, appError, and retry prompts', () => {
    expect(
      actionPrompt({
        name: 'emailPlan',
        surfaceId: 'loan',
        sourceComponentId: 'email_button',
        context: {rate: 5},
      }),
    ).toBe(
      '[action] The user pressed `emailPlan` on surface `loan` (component `email_button`) with these values: {"rate":5}',
    );

    expect(
      appErrorPrompt({
        surfaceId: 'crash',
        componentId: 'app',
        phase: 'runtime',
        message: 'boom',
      }),
    ).toContain(
      'EmbeddedWebApp `app` on surface `crash` failed in the browser during runtime: boom',
    );

    expect(retryPrompt(['problem A', 'problem B'])).toContain('- problem A\n- problem B');
  });

  it('aligns client embeddedWebAppCatalog ID with agent inference catalogs', () => {
    const agentCatalogIds = buildAgentCatalogs({delayMs: 0}).map(catalog => catalog.id);
    expect(embeddedWebAppCatalog.id).toBe(EMBEDDED_WEB_APP_CATALOG_ID);
    expect(agentCatalogIds).toContain(embeddedWebAppCatalog.id);
  });
});
