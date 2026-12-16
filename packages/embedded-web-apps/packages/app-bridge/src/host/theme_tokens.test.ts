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

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

import {DEFAULT_THEME_VARIABLES, readThemeTokens} from './theme_tokens.js';

describe('readThemeTokens', () => {
  let element: HTMLDivElement;

  beforeEach(() => {
    element = document.createElement('div');
    document.body.appendChild(element);
  });

  afterEach(() => {
    element.remove();
    vi.restoreAllMocks();
  });

  it('reads --a2ui-* custom properties, extra themeVariables, and fontFaces', () => {
    element.style.setProperty('--a2ui-color-primary', '#c8553d');
    element.style.setProperty('--a2ui-custom-accent', '#123456');
    element.style.setProperty('--host-brand', '#abcdef');

    const fontFaces = [{family: 'Test Sans', src: 'url(test.woff2)', weight: '400'}];
    const tokens = readThemeTokens(element, {
      themeVariables: ['--host-brand'],
      fontFaces,
    });

    expect(DEFAULT_THEME_VARIABLES).toContain('--a2ui-color-primary');
    expect(tokens.colorScheme).toBe('light');
    expect(tokens.cssVars['--a2ui-color-primary']).toBe('#c8553d');
    expect(tokens.cssVars['--a2ui-custom-accent']).toBe('#123456');
    expect(tokens.cssVars['--host-brand']).toBe('#abcdef');
    expect(tokens.fontFaces).toEqual(fontFaces);
  });

  it('omits fontFaces when none are configured', () => {
    const tokens = readThemeTokens(element);
    expect('fontFaces' in tokens).toBe(false);
  });

  it('detects dark colorScheme when only dark is allowed or dark is preferred', () => {
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({
      length: 0,
      item: () => '',
      getPropertyValue: () => '',
      colorScheme: 'dark',
    } as unknown as CSSStyleDeclaration);
    expect(readThemeTokens(element).colorScheme).toBe('dark');

    vi.spyOn(window, 'getComputedStyle').mockReturnValue({
      length: 0,
      item: () => '',
      getPropertyValue: () => '',
      colorScheme: 'light dark',
    } as unknown as CSSStyleDeclaration);
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: true,
    } as MediaQueryList);
    expect(readThemeTokens(element).colorScheme).toBe('dark');

    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: false,
    } as MediaQueryList);
    expect(readThemeTokens(element).colorScheme).toBe('light');
  });
});
