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

/** Catalog function schemas written as TypeScript, for the prompt and bindings. */

import type {CatalogApi} from '@a2ui/web_core/catalog';
import {A2uiCatalogError} from '@a2ui/web_core/errors';

const DYNAMIC_TYPES: Readonly<Record<string, string>> = {
  DynamicString: 'string',
  DynamicNumber: 'number',
  DynamicBoolean: 'boolean',
  DynamicStringList: 'string[]',
  DynamicValue: 'JsonValue',
};

/** Maps A2UI catalog `returnType` strings to TypeScript types. */
export const RETURN_TYPES: Readonly<Record<string, string>> = {
  string: 'string',
  number: 'number',
  boolean: 'boolean',
  array: 'JsonValue[]',
  object: '{ [key: string]: JsonValue }',
  void: 'void',
};

/** Returns whether `value` is a non-null, non-array plain object record. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return !Array.isArray(value) && typeof value === 'object' && value !== null;
}

const PRIMITIVE_TYPES: Readonly<Record<string, string>> = {
  string: 'string',
  number: 'number',
  integer: 'number',
  boolean: 'boolean',
  null: 'null',
};

function joinUnion(types: Iterable<string>): string {
  const unique = [...new Set(types)];
  return unique.length > 0 ? unique.join(' | ') : 'never';
}

function tsCombinatorType(schema: Readonly<Record<string, unknown>>): string | undefined {
  const enumValues = schema['enum'];
  if (Array.isArray(enumValues)) {
    const serialized = enumValues
      .map(value => JSON.stringify(value))
      .filter((entry): entry is string => entry !== undefined);
    return joinUnion(serialized);
  }
  for (const key of ['oneOf', 'anyOf'] as const) {
    const variants = schema[key];
    if (Array.isArray(variants)) {
      return joinUnion(variants.map(variant => tsType(variant)));
    }
  }
  return undefined;
}

function tsSchemaByType(
  schema: Readonly<Record<string, unknown>>,
  schemaType: unknown,
): string | undefined {
  if (Array.isArray(schemaType)) {
    return joinUnion(schemaType.map(typeEntry => tsType({...schema, type: typeEntry})));
  }
  if (typeof schemaType === 'string' && Object.hasOwn(PRIMITIVE_TYPES, schemaType)) {
    return PRIMITIVE_TYPES[schemaType];
  }
  if (schemaType === 'array') {
    const item = tsType(schema['items']);
    return item.includes(' ') ? `(${item})[]` : `${item}[]`;
  }
  if (schemaType === 'object') {
    return isRecord(schema['properties']) ? tsObject(schema) : '{ [key: string]: JsonValue }';
  }
  return undefined;
}

/** Writes a JSON Schema as a TypeScript type, for a function signature. */
export function tsType(schema: unknown): string {
  if (!isRecord(schema)) {
    return 'JsonValue';
  }
  const ref = schema['$ref'];
  if (typeof ref === 'string') {
    const refName = ref.slice(ref.lastIndexOf('/') + 1);
    return Object.hasOwn(DYNAMIC_TYPES, refName) ? DYNAMIC_TYPES[refName] : 'JsonValue';
  }
  if (Object.hasOwn(schema, 'const') && schema['const'] !== undefined) {
    return JSON.stringify(schema['const']) ?? 'JsonValue';
  }
  return tsCombinatorType(schema) ?? tsSchemaByType(schema, schema['type']) ?? 'JsonValue';
}

const IDENTIFIER_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/** Writes an object schema with `properties` as a TypeScript object type. */
export function tsObject(schema: Readonly<Record<string, unknown>>): string {
  const properties = isRecord(schema['properties']) ? schema['properties'] : {};
  const rawRequired = Array.isArray(schema['required']) ? schema['required'] : [];
  const required = new Set(
    rawRequired.filter((entry): entry is string => typeof entry === 'string'),
  );
  const fields = Object.entries(properties).map(([name, prop]) => {
    const key = IDENTIFIER_RE.test(name) ? name : JSON.stringify(name);
    return `${key}${required.has(name) ? '' : '?'}: ${tsType(prop)}`;
  });
  return fields.length > 0 ? `{ ${fields.join('; ')} }` : '{}';
}

/** Returns the `args` schema of a catalog function definition, if it has one. */
export function argsSchema(
  definition: Readonly<Record<string, unknown>>,
): Record<string, unknown> | undefined {
  const candidates: Array<Readonly<Record<string, unknown>>> = [definition];
  const allOf = definition['allOf'];
  if (Array.isArray(allOf)) {
    for (const entry of allOf) {
      if (isRecord(entry)) {
        candidates.push(entry);
      }
    }
  }
  for (const candidate of candidates) {
    const props = candidate['properties'];
    if (isRecord(props) && isRecord(props['args'])) {
      return props['args'];
    }
    if (isRecord(candidate['parameters'])) {
      return candidate['parameters'];
    }
  }
  return undefined;
}

function catalogFunctionEntries(rawFunctions: unknown): Array<readonly [unknown, unknown]> {
  if (Array.isArray(rawFunctions)) {
    return rawFunctions
      .filter((fn): fn is Record<string, unknown> => isRecord(fn))
      .map(fn => [fn['name'], fn] as const);
  }
  return isRecord(rawFunctions) ? Object.entries(rawFunctions) : [];
}

/**
 * Yields every function the catalogs declare, with its catalog definition.
 *
 * The definitions come from each catalog's document (`toJson()`), which writes
 * agent functions in the same shape as renderer functions.
 */
export function* functionDefinitions(
  catalogs: readonly CatalogApi[],
): Generator<readonly [string, Record<string, unknown>]> {
  for (const catalog of catalogs) {
    const doc = catalog.toJson();
    for (const [name, definition] of catalogFunctionEntries(doc['functions'])) {
      if (typeof name === 'string' && isRecord(definition)) {
        yield [name, definition];
      }
    }
  }
}

/**
 * Whether an app can usefully call a function it wasn't explicitly told about.
 *
 * Leaves out `agentOnly` functions, functions requiring user activation (which
 * a call from the frame does not carry), and validation checks.
 */
export function callableByDefault(definition: Readonly<Record<string, unknown>>): boolean {
  return (
    definition['allowedCallers'] !== 'agentOnly' &&
    !definition['requiresUserActivation'] &&
    definition['returnType'] !== 'validationResult'
  );
}

/**
 * Picks the functions to show an app, with their catalog definitions.
 *
 * The first catalog that declares a name wins. When `functions` is omitted,
 * selects every function matching {@link callableByDefault}.
 *
 * @throws {A2uiCatalogError} If `functions` names a function no catalog declares.
 */
export function selectFunctions(
  catalogs: readonly CatalogApi[],
  functions?: readonly string[] | undefined,
): {
  readonly definitions: Map<string, Record<string, unknown>>;
  readonly names: string[];
} {
  const definitions = new Map<string, Record<string, unknown>>();
  for (const [name, definition] of functionDefinitions(catalogs)) {
    if (!definitions.has(name)) {
      definitions.set(name, definition);
    }
  }
  let names: string[];
  if (functions === undefined) {
    names = [...definitions.entries()]
      .filter(([, def]) => callableByDefault(def))
      .map(([name]) => name);
  } else {
    const unknown = functions.filter(name => !definitions.has(name));
    if (unknown.length > 0) {
      const formatList = (items: readonly string[]) =>
        `[${items.map(item => `'${item}'`).join(', ')}]`;
      throw new A2uiCatalogError(
        `No catalog declares the functions ${formatList(unknown)}. Declared functions:` +
          ` ${formatList([...definitions.keys()].sort())}.`,
      );
    }
    names = [...functions];
  }
  return {definitions, names: [...new Set(names)].sort()};
}
