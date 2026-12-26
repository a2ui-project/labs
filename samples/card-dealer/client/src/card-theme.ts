/*
 * Copyright 2024 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *      https://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

const CARD_THEME_CSS = `
:root,
:host {
  --_cd-shadow-1: light-dark(rgba(15, 23, 42, 0.05), rgba(0, 0, 0, 0.30));
  --_cd-shadow-2: light-dark(rgba(15, 23, 42, 0.04), rgba(0, 0, 0, 0.22));

  /* Typography aligned with tokens.css */
  --a2ui-font-family-title: var(--display, 'Manrope', system-ui, sans-serif);
  --a2ui-font-family-monospace: var(--mono, 'IBM Plex Mono', ui-monospace, Menlo, monospace);
  --a2ui-line-height-headings: 1.25;
  --a2ui-line-height-body: 1.5;
  --a2ui-text-caption-color: var(--mute, light-dark(#5a6478, #98a3ba));

  /* Surface & border tokens */
  --a2ui-color-background: var(--bg, light-dark(#f4f6fa, #0e1320));
  --a2ui-color-surface: var(--panel, light-dark(#ffffff, #161d2e));
  --a2ui-color-on-surface: var(--ink, light-dark(#131a2a, #e8ecf6));
  --a2ui-color-on-background: var(--ink, light-dark(#131a2a, #e8ecf6));
  --a2ui-color-border: var(--line, light-dark(#d9dee8, #2a3449));
  --a2ui-color-primary: var(--accent, light-dark(#1f4fd8, #8fb0ff));

  /* Card styling */
  --a2ui-card-background: var(--panel, light-dark(#ffffff, #161d2e));
  --a2ui-card-border: 1px solid var(--line, light-dark(#d9dee8, #2a3449));
  --a2ui-card-box-shadow: 0 1px 3px var(--_cd-shadow-1), 0 4px 12px var(--_cd-shadow-2);
  --a2ui-card-border-radius: 12px;
  --a2ui-card-padding: 16px 18px;
  --a2ui-card-margin: 0;

  /* Spacing tokens */
  --a2ui-column-gap: 12px;
  --a2ui-row-gap: 10px;
  --a2ui-list-gap: 8px;
  --a2ui-list-padding: 0;

  /* Divider styling */
  --a2ui-divider-spacing: 6px;
  --a2ui-divider-border: 1px solid var(--line, light-dark(#d9dee8, #2a3449));
}

a2ui-surface {
  display: block;
  width: 100%;
  font-variant-numeric: tabular-nums;
  color: var(--a2ui-color-on-surface);
}

a2ui-surface a2ui-card {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

a2ui-surface a2ui-card > .a2ui-card {
  flex: 1;
  box-sizing: border-box;
}

a2ui-surface .a2ui-text-caption {
  font-size: 0.8125rem;
  line-height: 1.4;
  color: var(--a2ui-text-caption-color);
}

a2ui-surface .a2ui-text-caption em {
  font-style: normal;
}

a2ui-surface .a2ui-icon {
  overflow: hidden;
}
`;

/** Constructable stylesheet aligned with `tokens.css` for A2UI Light DOM surfaces. */
export const cardDealerThemeSheet: CSSStyleSheet | null = createThemeSheet();

function createThemeSheet(): CSSStyleSheet | null {
  if (typeof CSSStyleSheet === 'undefined') {
    return null;
  }
  const sheet = new CSSStyleSheet();
  if (typeof sheet.replaceSync !== 'function') {
    return null;
  }
  sheet.replaceSync(CARD_THEME_CSS);
  return sheet;
}

/**
 * Adopts `cardDealerThemeSheet` onto `document` or a `ShadowRoot` if supported.
 *
 * Safely no-ops in test environments (such as jsdom) lacking constructable
 * `adoptedStyleSheets` support, and avoids duplicate entries on repeated calls.
 */
export function adoptThemeSheet(target: Document | ShadowRoot | null | undefined): void {
  if (!target || !cardDealerThemeSheet) {
    return;
  }
  const existing = target.adoptedStyleSheets;
  if (!Array.isArray(existing) || existing.includes(cardDealerThemeSheet)) {
    return;
  }
  try {
    target.adoptedStyleSheets = [...existing, cardDealerThemeSheet];
  } catch {
    // Ignore read-only adoptedStyleSheets implementations in minimal DOM environments.
  }
}
