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

import {Catalog} from '@a2ui/web_core/catalog';
import {A2uiCatalogError} from '@a2ui/web_core/errors';
import {describe, expect, it} from 'vitest';

import {
  argsSchema,
  callableByDefault,
  functionDefinitions,
  selectFunctions,
  tsObject,
  tsType,
} from './schema_ts.js';

describe('schema_ts helpers', () => {
  it('converts JSON Schema types to TypeScript types', () => {
    expect(tsType(null)).toBe('JsonValue');
    expect(tsType({$ref: 'common_types.json#/$defs/DynamicString'})).toBe('string');
    expect(tsType({$ref: 'common_types.json#/$defs/DynamicNumber'})).toBe('number');
    expect(tsType({$ref: 'common_types.json#/$defs/DynamicBoolean'})).toBe('boolean');
    expect(tsType({$ref: 'common_types.json#/$defs/DynamicStringList'})).toBe('string[]');
    expect(tsType({$ref: 'common_types.json#/$defs/DynamicValue'})).toBe('JsonValue');
    expect(tsType({$ref: '#/$defs/Unknown'})).toBe('JsonValue');
    expect(tsType({$ref: '#/$defs/toString'})).toBe('JsonValue');
    expect(tsType({const: 'USD'})).toBe('"USD"');
    expect(tsType({const: undefined})).toBe('JsonValue');
    expect(tsType({type: 'array', items: {const: undefined}})).toBe('JsonValue[]');
    expect(tsType({enum: ['light', 'dark']})).toBe('"light" | "dark"');
    expect(tsType({enum: []})).toBe('never');
    expect(tsType({enum: ['light', undefined, 'light']})).toBe('"light"');
    expect(tsType({enum: [undefined]})).toBe('never');
    expect(tsType({oneOf: []})).toBe('never');
    expect(tsType({anyOf: []})).toBe('never');
    expect(tsType({oneOf: [{type: 'string'}, {type: 'integer'}, {type: 'number'}]})).toBe(
      'string | number',
    );
    expect(tsType({anyOf: [{type: 'boolean'}, {type: 'null'}]})).toBe('boolean | null');
    expect(tsType({type: ['string', 'null']})).toBe('string | null');
    expect(tsType({type: ['integer', 'number']})).toBe('number');
    expect(tsType({type: []})).toBe('never');
    expect(tsType({type: 'array', items: {type: 'string'}})).toBe('string[]');
    expect(tsType({type: 'array', items: {type: 'object'}})).toBe(
      '({ [key: string]: JsonValue })[]',
    );
    expect(tsType({type: 'object'})).toBe('{ [key: string]: JsonValue }');
    expect(
      tsType({
        type: 'object',
        properties: {id: {type: 'string'}, count: {type: 'integer'}},
        required: ['id'],
      }),
    ).toBe('{ id: string; count?: number }');
    expect(tsType({})).toBe('JsonValue');
  });

  it('formats empty and populated object schemas', () => {
    expect(tsObject({})).toBe('{}');
    expect(tsObject({properties: {}})).toBe('{}');
    expect(
      tsObject({
        properties: {a: {type: 'string'}, b: {type: 'boolean'}},
        required: ['a'],
      }),
    ).toBe('{ a: string; b?: boolean }');
  });

  it('quotes non-identifier property keys in object schemas', () => {
    expect(
      tsObject({
        properties: {
          'content-type': {type: 'string'},
          'first name': {type: 'string'},
          '0': {type: 'number'},
          '': {type: 'boolean'},
          'a"b': {type: 'string'},
          $valid_1: {type: 'number'},
        },
        required: ['content-type', '$valid_1'],
      }),
    ).toBe(
      '{ "0"?: number; "content-type": string; "first name"?: string; ""?: boolean; "a\\"b"?: string; $valid_1: number }',
    );
  });

  it('extracts args schema from top-level properties or allOf branches', () => {
    const direct = {properties: {args: {type: 'object', properties: {x: {type: 'number'}}}}};
    expect(argsSchema(direct)).toEqual(direct.properties.args);

    const viaAllOf = {
      allOf: [
        {$ref: '#/$defs/Base'},
        {properties: {args: {type: 'object', properties: {y: {type: 'string'}}}}},
      ],
    };
    expect(argsSchema(viaAllOf)).toEqual(viaAllOf.allOf[1].properties!.args);

    const viaParameters = {
      name: 'listFn',
      returnType: 'string',
      parameters: {type: 'object', properties: {query: {type: 'string'}}, required: ['query']},
    };
    expect(argsSchema(viaParameters)).toEqual(viaParameters.parameters);
    expect(argsSchema({})).toBeUndefined();
  });

  it('filters callableByDefault functions accurately', () => {
    expect(callableByDefault({returnType: 'string'})).toBe(true);
    expect(callableByDefault({allowedCallers: 'agentOnly', returnType: 'string'})).toBe(false);
    expect(callableByDefault({requiresUserActivation: true, returnType: 'void'})).toBe(false);
    expect(callableByDefault({returnType: 'validationResult'})).toBe(false);
  });

  it('reads functions across catalogs with first-catalog precedence', () => {
    const catA = Catalog.fromJson(
      {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        catalogId: 'https://example.com/a/catalog.json',
        protocolVersion: '1.0',
        components: {},
        functions: {
          shared: {type: 'object', description: 'from A', returnType: 'string'},
          hidden: {type: 'object', allowedCallers: 'agentOnly', returnType: 'string'},
        },
        $defs: {anyComponent: {not: {}}},
      },
      '1.0',
    );
    const catB = Catalog.fromJson(
      {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        catalogId: 'https://example.com/b/catalog.json',
        protocolVersion: '1.0',
        components: {},
        functions: {
          shared: {type: 'object', description: 'from B', returnType: 'number'},
          onlyB: {type: 'object', returnType: 'boolean'},
        },
        $defs: {anyComponent: {not: {}}},
      },
      '1.0',
    );

    expect([...functionDefinitions([catA, catB])].map(([name]) => name)).toEqual([
      'shared',
      'hidden',
      'shared',
      'onlyB',
    ]);

    const {definitions, names} = selectFunctions([catA, catB]);
    expect(names).toEqual(['onlyB', 'shared']);
    expect(definitions.get('shared')?.['description']).toBe('from A');

    expect(() => selectFunctions([catA], ['missing'])).toThrow(A2uiCatalogError);
  });

  it('reads functions when catalog document uses list layout', () => {
    const listCatalog = Catalog.fromJson(
      {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        catalogId: 'https://example.com/list/catalog.json',
        protocolVersion: '1.0',
        components: {},
        functions: [
          {
            name: 'listFn',
            returnType: 'string',
            parameters: {type: 'object', properties: {}},
          },
        ],
        $defs: {anyComponent: {not: {}}},
      },
      '1.0',
    );

    expect([...functionDefinitions([listCatalog])].map(([name]) => name)).toEqual(['listFn']);
  });
});
