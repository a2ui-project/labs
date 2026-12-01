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

import {act, cleanup, fireEvent, render, screen} from '@testing-library/react';
import type * as Contract from 'a2ui';
import {afterEach, describe, expect, it, vi} from 'vitest';

import {applyTheme, theme} from '@a2ui-labs/app-bridge/client';

import * as a2ui from './a2ui_module.js';

// Compile-time check: the module implements every declaration of a2ui.d.ts with compatible types.
const implementsContract: typeof Contract = a2ui;

describe('the a2ui module', () => {
  afterEach(() => {
    cleanup();
    applyTheme({});
  });

  it('exports exactly the values a2ui.d.ts declares', () => {
    expect(Object.keys(implementsContract).sort()).toEqual([
      'Button',
      'Card',
      'Slider',
      'Stack',
      'Text',
      'VegaChart',
      'callFunction',
      'dispatchAction',
      'getData',
      'setData',
      'subscribe',
      'theme',
      'useData',
      'useFunction',
      'useTheme',
    ]);
  });

  it('renders the primitives with their classes and interactive callbacks', () => {
    const onClick = vi.fn();
    const onChange = vi.fn();
    render(
      <a2ui.Card title="Plan">
        <a2ui.Stack direction="horizontal" gap={3} align="center">
          <a2ui.Text variant="caption" tone="muted">
            note
          </a2ui.Text>
          <a2ui.Button variant="primary" onClick={onClick}>
            Go
          </a2ui.Button>
          <a2ui.Button disabled onClick={onClick}>
            Disabled
          </a2ui.Button>
          <a2ui.Slider label="Rate" value={5} onChange={onChange} format={v => `${v}%`} />
        </a2ui.Stack>
      </a2ui.Card>,
    );

    expect(screen.getByText('Plan').className).toBe('a2ui-card-title');
    expect(screen.getByText('note').className).toBe('a2ui-text a2ui-text-caption a2ui-tone-muted');

    const goButton = screen.getByRole('button', {name: 'Go'});
    expect(goButton.className).toBe('a2ui-button a2ui-button-primary');
    fireEvent.click(goButton);
    expect(onClick).toHaveBeenCalledOnce();

    const disabledButton = screen.getByRole('button', {name: 'Disabled'});
    expect(disabledButton.hasAttribute('disabled')).toBe(true);
    fireEvent.click(disabledButton);
    expect(onClick).toHaveBeenCalledOnce();

    const slider = screen.getByRole('slider', {name: /Rate/});
    expect(slider.getAttribute('value')).toBe('5');
    fireEvent.change(slider, {target: {value: '8'}});
    expect(onChange).toHaveBeenCalledWith(8);

    expect(screen.getByText('5%')).toBeTruthy();
    expect(screen.getByText('note').parentElement?.className).toBe(
      'a2ui-stack a2ui-stack-horizontal a2ui-gap-3 a2ui-align-center',
    );
  });

  it('shares the bridge theme object and re-renders useTheme on applyTheme', () => {
    expect(a2ui.theme).toBe(theme);

    function ThemeProbe() {
      const current = a2ui.useTheme();
      return (
        <p>
          {current.colorScheme}:{current.colors.primary}:{current.fontFamily}
        </p>
      );
    }

    render(<ThemeProbe />);
    expect(screen.getByText(/light:#1a73e8:/)).toBeTruthy();

    act(() => {
      applyTheme({
        colorScheme: 'dark',
        cssVars: {
          '--a2ui-color-primary': '#c8553d',
          '--a2ui-font-family': 'Inter Tight, sans-serif',
          '--a2ui-color-border': 'red; } body { display: none',
        },
      });
    });

    expect(screen.getByText('dark:#c8553d:Inter Tight, sans-serif')).toBeTruthy();
    expect(theme.colors.border).toBe('#dadce0');
    expect(document.documentElement.style.getPropertyValue('--a2ui-color-primary')).toBe('#c8553d');
    expect(document.documentElement.style.getPropertyValue('--a2ui-color-border')).toBe('');
  });
});
