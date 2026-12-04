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

/** Shared internal walker for message envelopes that can carry `EmbeddedWebApp` components. */

import {isRecord} from './schema_ts.js';

/** Message envelope that can carry `EmbeddedWebApp` components. */
export type ReactAppComponentEnvelope = 'createSurface' | 'updateComponents';

const COMPONENT_ENVELOPES: readonly ReactAppComponentEnvelope[] = [
  'createSurface',
  'updateComponents',
];

/** One component entry yielded by {@link iterEnvelopeComponents}. */
export interface EnvelopeComponentEntry {
  readonly envelope: ReactAppComponentEnvelope;
  readonly surfaceId: string | undefined;
  readonly components: unknown[];
  readonly componentIndex: number;
  readonly component: unknown;
}

/** Yields every component inside `createSurface` and `updateComponents` envelopes of `msg`. */
export function* iterEnvelopeComponents(
  msg: Readonly<Record<string, unknown>>,
): Generator<EnvelopeComponentEntry> {
  for (const envelope of COMPONENT_ENVELOPES) {
    const body = msg[envelope];
    if (!isRecord(body)) {
      continue;
    }
    const rawSurfaceId = body['surfaceId'];
    const surfaceId = typeof rawSurfaceId === 'string' ? rawSurfaceId : undefined;
    const components = body['components'];
    if (!Array.isArray(components)) {
      continue;
    }
    for (let componentIndex = 0; componentIndex < components.length; componentIndex++) {
      yield {
        envelope,
        surfaceId,
        components,
        componentIndex,
        component: components[componentIndex],
      };
    }
  }
}
