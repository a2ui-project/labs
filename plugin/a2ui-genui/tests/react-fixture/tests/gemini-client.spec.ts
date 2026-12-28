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

import {expect, test} from '@playwright/test';

import {GeminiClient} from '../src/gemini-client';
import {readTools} from '../src/tools';

const sse = (part: object) =>
  new Response(
    `data: ${JSON.stringify({candidates: [{content: {role: 'model', parts: [part]}}]})}\n\n`,
    {
      status: 200,
      headers: {'content-type': 'text/event-stream'},
    },
  );

const collect = async (client: GeminiClient) => {
  const chunks: string[] = [];
  for await (const chunk of client.generate('system', [{fromUser: true, text: 'hi'}]))
    chunks.push(chunk);
  return chunks;
};

test('a read tool that throws goes back to the model as an error result', async () => {
  const bodies: string[] = [];
  const run = readTools.listNewsletters.run;
  readTools.listNewsletters.run = async () => {
    throw new Error('The store is down.');
  };
  globalThis.fetch = async (_url, init) => {
    bodies.push(String(init?.body));
    return bodies.length === 1
      ? sse({functionCall: {name: 'listNewsletters', args: {}}})
      : sse({text: 'Sorry.'});
  };
  try {
    expect(await collect(new GeminiClient(() => 'test-key', []))).toEqual(['Sorry.']);
  } finally {
    readTools.listNewsletters.run = run;
  }
  expect(bodies[1]).toContain('The store is down.');
});

test('a model that only calls tools stops after a fixed number of rounds', async () => {
  let requests = 0;
  globalThis.fetch = async () => (requests++, sse({functionCall: {name: 'nope', args: {}}}));
  await expect(collect(new GeminiClient(() => 'test-key', []))).rejects.toThrow(
    'called tools 8 times',
  );
  expect(requests).toBe(8);
});

test('a failed request gives the user a short text, not the raw response', async () => {
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        error: {code: 429, message: 'Resource exhausted.', status: 'RESOURCE_EXHAUSTED'},
      }),
      {
        status: 429,
        headers: {'content-type': 'application/json'},
      },
    );
  await expect(collect(new GeminiClient(() => 'test-key', []))).rejects.toThrow(
    /^The Gemini quota is used up\. Try again later\.$/,
  );
});
