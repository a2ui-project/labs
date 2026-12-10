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
import {afterEach, beforeEach, describe, expect, it} from 'vitest';

import {SurfaceManager} from '../src/surface-manager.js';

function makeOrderCardMessages(surfaceId: string, orderId: string): Record<string, unknown>[] {
  return [
    {
      version: '1.0',
      createSurface: {
        surfaceId,
        catalogId: v1BasicCatalog.id,
        components: [
          {
            id: 'root',
            component: 'Card',
            child: 'order_text',
          },
          {
            id: 'order_text',
            component: 'Text',
            text: {'@path': '/orderId'},
          },
        ],
      },
    },
    {
      version: '1.0',
      updateDataModel: {
        surfaceId,
        path: '/',
        value: {
          orderId,
        },
      },
    },
  ];
}

describe('SurfaceManager', () => {
  let manager: SurfaceManager;

  beforeEach(() => {
    manager = new SurfaceManager();
  });

  afterEach(() => {
    manager.clearAll();
  });

  it('processes A2UI v1.0 messages using the registered dual-catalog processor', () => {
    const surfaceId = manager.applyProseResponse(makeOrderCardMessages('preview', 'ORD-8492'));

    expect(surfaceId).toBe('preview');
    const surface = manager.getSurface('preview');
    expect(surface).toBeDefined();
    expect(surface?.catalog.id).toBe(v1BasicCatalog.id);
    expect(surface?.dataModel.get('/orderId')).toBe('ORD-8492');
    expect(surface?.componentsModel.get('root')?.type).toBe('Card');
  });

  it('deletes the previous preview surface on repeated edits without A2uiIntegrityError', () => {
    const firstId = manager.applyProseResponse(makeOrderCardMessages('preview', 'ORD-8492'));
    expect(firstId).toBe('preview');

    const secondId = manager.applyProseResponse(makeOrderCardMessages('preview', 'ORD-9999'));
    expect(secondId).toBe('preview');
    expect(manager.processor.model.surfacesMap.size).toBe(1);
    expect(manager.getSurface('preview')?.dataModel.get('/orderId')).toBe('ORD-9999');
  });

  it('removes the stale preview surface immediately when abstaining with empty messages', () => {
    manager.applyProseResponse(makeOrderCardMessages('preview', 'ORD-8492'));
    expect(manager.processor.model.surfacesMap.size).toBe(1);

    const nextId = manager.applyProseResponse([]);
    expect(nextId).toBeNull();
    expect(manager.getSurface('preview')).toBeUndefined();
    expect(manager.processor.model.surfacesMap.size).toBe(0);
  });

  it('preserves earlier card_turn_<N> surfaces across multi-turn Live Chat responses', () => {
    const turn1Ok = manager.applyChatTurnMessages(
      'card_turn_1',
      makeOrderCardMessages('card_turn_1', 'ORD-8492'),
    );
    const turn2Ok = manager.applyChatTurnMessages(
      'card_turn_2',
      makeOrderCardMessages('card_turn_2', 'ORD-9001'),
    );

    expect(turn1Ok).toBe(true);
    expect(turn2Ok).toBe(true);
    expect(manager.processor.model.surfacesMap.size).toBe(2);
    expect(manager.getSurface('card_turn_1')?.dataModel.get('/orderId')).toBe('ORD-8492');
    expect(manager.getSurface('card_turn_2')?.dataModel.get('/orderId')).toBe('ORD-9001');

    const clearedTurn2 = manager.applyChatTurnMessages('card_turn_2', []);
    expect(clearedTurn2).toBe(false);
    expect(manager.processor.model.surfacesMap.size).toBe(1);
    expect(manager.getSurface('card_turn_1')?.dataModel.get('/orderId')).toBe('ORD-8492');
  });
});
