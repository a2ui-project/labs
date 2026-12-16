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

import {describe, expect, it} from 'vitest';

import {hasForbiddenSegment, isNameAllowed, isPathAllowed} from './allowlist.js';

describe('isPathAllowed', () => {
  it('allows exact matches and descendants under an allowed prefix', () => {
    expect(isPathAllowed('/loan', ['/loan'])).toBe(true);
    expect(isPathAllowed('/loan/rate', ['/loan'])).toBe(true);
    expect(isPathAllowed('/loan/rate/apr', ['/loan/'])).toBe(true);
  });

  it('rejects sibling prefixes, parent paths, empty entries, and absent or empty allowlists', () => {
    expect(isPathAllowed('/loans', ['/loan'])).toBe(false);
    expect(isPathAllowed('/', ['/loan'])).toBe(false);
    expect(isPathAllowed('/other/secret', [''])).toBe(false);
    expect(isPathAllowed('', [''])).toBe(false);
    expect(isPathAllowed('', ['/'])).toBe(false);
    expect(isPathAllowed('/loan', [])).toBe(false);
    expect(isPathAllowed('/loan', undefined)).toBe(false);
    expect(isPathAllowed('/loan', ['/loan/'])).toBe(false);
    expect(isPathAllowed('/', ['//'])).toBe(false);
    expect(isPathAllowed('//other/secret', ['//'])).toBe(false);
    expect(isPathAllowed('///other/secret', ['///'])).toBe(false);
  });

  it('allows any absolute path when "/" is explicitly listed, and supports relative prefixes', () => {
    expect(isPathAllowed('/loan/rate', ['/'])).toBe(true);
    expect(isPathAllowed('/', ['/'])).toBe(true);
    expect(isPathAllowed('rate', ['/'])).toBe(false);
    expect(isPathAllowed('rate/apr', ['rate'])).toBe(true);
    expect(isPathAllowed('rates', ['rate'])).toBe(false);
  });
});

describe('isNameAllowed', () => {
  it('checks exact membership and rejects absent allowlists', () => {
    expect(isNameAllowed('formatCurrency', ['formatCurrency', 'add'])).toBe(true);
    expect(isNameAllowed('deleteAll', ['formatCurrency'])).toBe(false);
    expect(isNameAllowed('formatCurrency', undefined)).toBe(false);
  });
});

describe('hasForbiddenSegment', () => {
  it('detects prototype pollution segments including JSON-pointer escaped paths', () => {
    expect(hasForbiddenSegment('/loan/__proto__/x')).toBe(true);
    expect(hasForbiddenSegment('/loan/constructor')).toBe(true);
    expect(hasForbiddenSegment('/loan/prototype/x')).toBe(true);
    expect(hasForbiddenSegment('/loan/a~1b/__proto__')).toBe(true);
    expect(hasForbiddenSegment('/loan/safe')).toBe(false);
    expect(hasForbiddenSegment('/loan/a~1b~0c')).toBe(false);
    expect(hasForbiddenSegment('/loan/constructor~1x')).toBe(false);
  });
});
