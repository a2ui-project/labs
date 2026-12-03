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

/** Typed bindings: the `a2ui:bindings` module generated from the catalogs' functions. */

import {BINDINGS_MODULE, isBindingName} from '@a2ui-labs/app-bridge/client';
import type {CatalogApi} from '@a2ui/web_core/catalog';

import {RETURN_TYPES, argsSchema, isRecord, selectFunctions, tsObject} from './schema_ts.js';

export {BINDINGS_MODULE};

/** The `a2ui:bindings` module generated for a set of catalogs. */
export interface ReactAppBindings {
  /** The function names the module exports, sorted. Empty when no function can be bound. */
  readonly names: readonly string[];
  /** The module's TypeScript declarations, for the prompt and compiler. */
  readonly declarations: string;
}

function buildJsdoc(definition: Readonly<Record<string, unknown>>): string[] {
  const lines: string[] = [];
  const description = definition['description'];
  if (typeof description === 'string' && description.trim()) {
    lines.push(...description.trim().split(/\r\n|\r|\n/));
  }
  const args = argsSchema(definition);
  const properties = args && isRecord(args['properties']) ? args['properties'] : {};
  for (const [argName, schema] of Object.entries(properties)) {
    const text = isRecord(schema) ? schema['description'] : undefined;
    if (typeof text === 'string' && text.trim()) {
      lines.push(`@param args.${argName} ${text.trim().split(/\r\n|\r|\n/)[0]}`);
    }
  }
  if (lines.length === 0) {
    return [];
  }
  return [
    '  /**',
    ...lines.map(line => `   * ${line.replaceAll('*/', '*\\/')}`.trimEnd()),
    '   */',
  ];
}

/**
 * Generates the `a2ui:bindings` TypeScript declarations for the catalogs' functions.
 *
 * Each function becomes a typed async wrapper over `callFunction`, taking the
 * function's named arguments as one object and resolving to its result. Names
 * that are not ASCII identifiers or are JavaScript reserved words are left out.
 *
 * @throws {A2uiCatalogError} If `functions` names a function no catalog declares.
 */
export function reactAppBindings(
  catalogs: readonly CatalogApi[],
  functions?: readonly string[] | undefined,
): ReactAppBindings {
  const {definitions, names: selected} = selectFunctions(catalogs, functions);
  const names = selected.filter(isBindingName);
  const body: string[] = [
    `declare module '${BINDINGS_MODULE}' {`,
    "  import type { CallFunctionOptions, JsonValue } from 'a2ui';",
  ];
  for (const name of names) {
    const definition = definitions.get(name)!;
    const args = argsSchema(definition);
    const hasProperties =
      args !== undefined &&
      isRecord(args['properties']) &&
      Object.keys(args['properties']).length > 0;
    const argsType = hasProperties && args ? tsObject(args) : '{}';
    const hasRequired =
      args !== undefined && Array.isArray(args['required']) && args['required'].length > 0;
    const optional = hasRequired ? '' : '?';
    const rawReturnType = String(definition['returnType']);
    const returnType = Object.hasOwn(RETURN_TYPES, rawReturnType)
      ? RETURN_TYPES[rawReturnType]
      : 'JsonValue';
    body.push(
      '',
      ...buildJsdoc(definition),
      `  export function ${name}(args${optional}: ${argsType}, options?: CallFunctionOptions): Promise<${returnType}>;`,
    );
  }
  body.push('}');
  return Object.freeze({
    names: Object.freeze(names),
    declarations: `${body.join('\n')}\n`,
  });
}
