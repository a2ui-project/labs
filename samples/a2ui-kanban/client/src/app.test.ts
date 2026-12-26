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

import {afterEach, describe, expect, it, vi} from 'vitest';
import {isLocalUrl} from './app.js';
import {renderMarkdownWithoutImages} from './markdown.js';

describe('isLocalUrl', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('accepts http(s) URLs on this machine', () => {
    expect(isLocalUrl('http://localhost:10008')).toBe(true);
    expect(isLocalUrl('https://127.0.0.1:8788/mcp')).toBe(true);
    expect(isLocalUrl('http://[::1]:10007')).toBe(true);
  });

  it("accepts the page's own host", () => {
    vi.stubGlobal('location', new URL('http://devbox.local:5173/'));
    expect(isLocalUrl('http://devbox.local:10007')).toBe(true);
  });

  it('refuses other hosts and schemes', () => {
    expect(isLocalUrl('https://agent.example.com')).toBe(false);
    expect(isLocalUrl('http://localhost.example.com')).toBe(false);
    expect(isLocalUrl('javascript:alert(1)')).toBe(false);
    expect(isLocalUrl('not a url')).toBe(false);
  });
});

describe('renderMarkdownWithoutImages', () => {
  it('renders an image as its alt text', async () => {
    const html = await renderMarkdownWithoutImages(
      '**Selected** ![t1 <b>](https://example.com/?q=Fix%20login)',
    );
    expect(html).not.toContain('<img');
    expect(html).not.toContain('example.com');
    expect(html).toContain('<strong>Selected</strong>');
    expect(html).toContain('t1 &lt;b&gt;');
  });
});
