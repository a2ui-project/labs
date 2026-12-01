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

import {afterEach, beforeEach, describe, expect, it} from 'vitest';

import {applyTheme, getThemeVersion, subscribeTheme, theme} from './theme.js';

describe('theme', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    applyTheme({}, root);
  });

  afterEach(() => {
    applyTheme({}, root);
  });

  it('applies safe --a2ui-* variables to root and updates the shared theme object in place', () => {
    const reference = theme;
    const versionBefore = getThemeVersion();

    applyTheme(
      {
        colorScheme: 'dark',
        cssVars: {
          '--a2ui-color-primary': '#c8553d',
          '--a2ui-color-background': '#111111',
          '--a2ui-font-family': '"IBM Plex Sans", sans-serif',
        },
      },
      root,
    );

    expect(theme).toBe(reference);
    expect(getThemeVersion()).toBe(versionBefore + 1);
    expect(root.style.colorScheme).toBe('dark');
    expect(root.style.getPropertyValue('--a2ui-color-primary')).toBe('#c8553d');
    expect(theme.colorScheme).toBe('dark');
    expect(theme.colors.primary).toBe('#c8553d');
    expect(theme.colors.background).toBe('#111111');
    expect(theme.colors.border).toBe('#dadce0');
    expect(theme.fontFamily).toBe('"IBM Plex Sans", sans-serif');
    expect(theme.cssVars).toEqual({
      '--a2ui-color-primary': '#c8553d',
      '--a2ui-color-background': '#111111',
      '--a2ui-font-family': '"IBM Plex Sans", sans-serif',
    });
  });

  it('accepts custom host CSS variables and rejects non-custom properties or unsafe values', () => {
    applyTheme(
      {
        cssVars: {
          '--a2ui-color-primary': '#123456',
          '--host-brand': '#abcdef',
          'color': '#ff0000',
          '--bad name': '#ff0000',
          '--a2ui-color-secondary': '#000; background: url(evil)',
          '--a2ui-color-surface': 'red} body {display:none',
          '--a2ui-color-border': '<script>',
        },
      },
      root,
    );

    expect(theme.cssVars).toEqual({
      '--a2ui-color-primary': '#123456',
      '--host-brand': '#abcdef',
    });
    expect(root.style.getPropertyValue('--host-brand')).toBe('#abcdef');
    expect(root.style.getPropertyValue('color')).toBe('');
    expect(root.style.getPropertyValue('--a2ui-color-secondary')).toBe('');
    expect(theme.colors.secondary).toBe('#9aa0a6');
  });

  it('removes previously applied custom properties absent from a subsequent theme', () => {
    applyTheme({cssVars: {'--a2ui-color-primary': '#111111', '--host-brand': '#222222'}}, root);
    expect(root.style.getPropertyValue('--host-brand')).toBe('#222222');

    applyTheme({cssVars: {'--a2ui-color-primary': '#333333'}}, root);
    expect(root.style.getPropertyValue('--a2ui-color-primary')).toBe('#333333');
    expect(root.style.getPropertyValue('--host-brand')).toBe('');
  });

  it('notifies subscribers on applyTheme and stops after unsubscribe', () => {
    let calls = 0;
    const unsubscribe = subscribeTheme(() => {
      calls++;
    });

    applyTheme({colorScheme: 'dark'}, root);
    expect(calls).toBe(1);

    unsubscribe();
    applyTheme({colorScheme: 'light'}, root);
    expect(calls).toBe(1);
  });
});
