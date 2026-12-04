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

import {ExpressParser} from '@a2ui/agent';
import {AgentFunction, type CatalogApi} from '@a2ui/web_core/catalog';
import {basicCatalog} from '@a2ui/web_core/catalogs/basic/v1';
import {A2uiCatalogError} from '@a2ui/web_core/errors';
import type {AgentToRendererMessage} from '@a2ui/web_core/v1_0';
import {describe, expect, it} from 'vitest';

import {A2UI_TYPINGS} from './assets/a2ui_typings.js';
import {ReactAppTransformer, reactAppCatalog, reactAppExamples, reactAppPrompt} from './index.js';

const EXPRESS_BLOCK_RE = /<a2ui>\n([\s\S]*?)\n<\/a2ui>/;
const NO_FUNCTIONS_TEXT = 'The catalogs declare no functions that the app can call.';

function makeCatalogs(): CatalogApi[] {
  return new ReactAppTransformer().transformCatalogs([basicCatalog]);
}

function reactAppSources(messages: readonly AgentToRendererMessage[]): string[] {
  const sources: string[] = [];
  for (const raw of messages) {
    const message = raw as unknown as Record<string, unknown>;
    for (const envelope of ['createSurface', 'updateComponents'] as const) {
      const body = message[envelope] as Record<string, unknown> | undefined;
      const components = (body?.['components'] as Array<Record<string, unknown>> | undefined) ?? [];
      for (const component of components) {
        if (
          component['component'] === 'EmbeddedWebApp' &&
          typeof component['source'] === 'string'
        ) {
          sources.push(component['source']);
        }
      }
    }
  }
  return sources;
}

function loanSource(): string {
  for (const turn of reactAppExamples()) {
    for (const source of reactAppSources(turn)) {
      if (source.includes('schedule(principal')) {
        return source;
      }
    }
  }
  throw new Error('The loan example has no ReactApp source.');
}

function exampleBlock(prompt: string): string {
  const match = EXPRESS_BLOCK_RE.exec(prompt);
  expect(match, 'The prompt has no Express example.').not.toBeNull();
  return match![1];
}

describe('reactAppPrompt', () => {
  it('contains the full a2ui.d.ts typings without the license header', () => {
    const prompt = reactAppPrompt(makeCatalogs());
    const body = A2UI_TYPINGS.slice(A2UI_TYPINGS.indexOf('*/') + 2).trim();

    expect(prompt).toContain(body);
    expect(prompt).toContain("declare module 'a2ui'");
    expect(prompt).not.toContain('Licensed under the Apache License');
  });

  it('states the ReactApp authoring, network, and styling rules', () => {
    const prompt = reactAppPrompt(makeCatalogs());

    for (const rule of [
      "only for interactive UI that the native components can't express",
      'shared data model paths',
      'default-exports a component named `App`',
      'Import only from `react` and `a2ui`',
      'source=r"""',
      'Never put three double quotes in a row',
      'template literals',
      'var(--a2ui-*)',
      'Never hard-code colors or fonts',
      'Never set `compiled`',
      'Never call `fetch`',
      'never simulate it',
      '64 KB',
      'only at the top level of a component',
    ]) {
      expect(prompt).toContain(rule);
    }
  });

  it('lists callable catalog functions with their args and omits validation/user-activation functions', () => {
    const prompt = reactAppPrompt(makeCatalogs());

    expect(prompt).toContain(
      '- `formatCurrency(args: { value: number; currency: string; decimals?: number; grouping?: boolean }): string`',
    );
    expect(prompt).toContain('  - `currency`: The ISO 4217 currency code');
    expect(prompt).not.toContain('`email(');
    expect(prompt).not.toContain('`openUrl(');
  });

  it('lists agent functions added to a catalog', () => {
    const estimate = new AgentFunction({
      name: 'estimateTravelTime',
      handler: () => 42,
      schema: {
        type: 'object',
        properties: {stops: {type: 'array', items: {type: 'string'}}},
        required: ['stops'],
      },
      returnType: 'number',
      description: 'Estimates the total travel time of a trip, in minutes.',
    });
    const extended = basicCatalog.copyWith({agentFunctions: [estimate]});

    const prompt = reactAppPrompt([extended, reactAppCatalog()]);

    expect(prompt).toContain('- `estimateTravelTime(args: { stops: string[] }): number`');
    expect(prompt).toContain('  Estimates the total travel time of a trip, in minutes.');
  });

  it('lists only explicitly requested functions', () => {
    const prompt = reactAppPrompt(makeCatalogs(), {functions: ['formatNumber', 'email']});

    expect(prompt).toContain('`formatNumber(');
    expect(prompt).toContain('`email(');
    expect(prompt).not.toContain('`formatCurrency(');
  });

  it('rejects unknown function names with A2uiCatalogError', () => {
    expect(() => reactAppPrompt(makeCatalogs(), {functions: ['estimateTravelTime']})).toThrow(
      A2uiCatalogError,
    );
    expect(() => reactAppPrompt(makeCatalogs(), {functions: ['estimateTravelTime']})).toThrow(
      /estimateTravelTime/,
    );
  });

  it('writes the worked example EmbeddedWebApp source as a raw triple-quoted string', () => {
    const block = exampleBlock(reactAppPrompt(makeCatalogs()));

    expect(block).toMatch(/^chart = EmbeddedWebApp\(source=r"""import /m);
    expect(block).toContain(`r"""${loanSource()}"""`);
  });

  it('compiles the worked example back to the exact original source', () => {
    const catalogs = makeCatalogs();
    const block = exampleBlock(reactAppPrompt(catalogs));

    const compiled = new ExpressParser(catalogs).compile(block);

    expect(reactAppSources(compiled)).toEqual([loanSource()]);
  });

  it('parses the worked example response block back to the exact original source', () => {
    const catalogs = makeCatalogs();
    const prompt = reactAppPrompt(catalogs);
    const response = prompt.slice(prompt.indexOf('<a2ui>'));

    const parts = new ExpressParser(catalogs).parseResponse(response);
    const messages = parts.flatMap(part => (part.type === 'a2ui' ? part.a2ui : []));

    expect(reactAppSources(messages)).toEqual([loanSource()]);
  });

  it('teaches updating a surface in a later turn with a compilable Express example', () => {
    const catalogs = makeCatalogs();
    const prompt = reactAppPrompt(catalogs);
    const section = prompt.slice(prompt.indexOf('### Changing a surface in a later turn'));
    const match = /```\n(surface\([\s\S]*?)```/.exec(section);
    expect(match).not.toBeNull();
    const block = match![1].replace(
      '...the whole new source...',
      'export default function App() { return null; }',
    );

    const messages = new ExpressParser(catalogs).compile(block);
    const envelopes = messages.map(msg =>
      Object.keys(msg as unknown as Record<string, unknown>).find(key => key !== 'version'),
    );

    expect(envelopes).toEqual(['updateComponents', 'updateDataModel']);
    const first = messages[0] as unknown as Record<
      string,
      Record<string, Array<Record<string, unknown>>>
    >;
    expect(first['updateComponents']['components'][0]['id']).toBe('chart');
  });

  it('omits the worked example when required catalogs are absent', () => {
    const prompt = reactAppPrompt([reactAppCatalog()]);

    expect(prompt).not.toContain('<a2ui>');
    expect(prompt).toContain(NO_FUNCTIONS_TEXT);
  });

  it('adds the ReactApp catalog automatically when missing', () => {
    const withCatalog = reactAppPrompt(makeCatalogs());
    const withoutCatalog = reactAppPrompt([basicCatalog]);

    expect(withCatalog).toBe(withoutCatalog);
  });
});
