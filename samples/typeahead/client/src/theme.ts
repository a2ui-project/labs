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

/**
 * CSS source of {@link typeaheadThemeSheet}.
 *
 * Every color and font comes from a `tokens.css` variable. The dark theme
 * therefore needs no rules of its own: it follows the tokens.
 *
 * The basic catalog elements render in the Light DOM and adopt their own
 * scoped sheets after this one. Rules here start with `a2ui-surface` so that
 * they outrank those sheets wherever a custom property is not enough.
 */
export const typeaheadThemeCss = `
:root,
:host {
  /* Typography */
  --a2ui-font-family-title: var(--display);
  --a2ui-font-family-monospace: var(--mono);
  --a2ui-line-height-headings: 1.2;
  --a2ui-line-height-body: 1.5;
  --a2ui-label-font-size: 13px;
  --a2ui-label-font-weight: 500;
  --a2ui-text-caption-color: var(--mute);

  /* Surfaces and borders */
  --a2ui-color-background: var(--bg);
  --a2ui-color-on-background: var(--ink);
  --a2ui-color-surface: var(--panel);
  --a2ui-color-on-surface: var(--ink);
  --a2ui-color-border: var(--line);
  --a2ui-border: 1px solid var(--line);
  --a2ui-color-input: var(--panel);
  --a2ui-color-on-input: var(--ink);

  /* Accent */
  --a2ui-color-primary: var(--accent);
  --a2ui-color-primary-hover: color-mix(in srgb, var(--accent) 86%, var(--ink));
  --a2ui-color-on-primary: var(--accent-ink);
  --a2ui-color-on-secondary: var(--ink);
  --a2ui-color-secondary-hover: var(--accent-soft);

  /* Card */
  --a2ui-card-background: var(--bg);
  --a2ui-card-border: 1px solid var(--line);
  --a2ui-card-border-radius: 12px;
  --a2ui-card-box-shadow: none;
  --a2ui-card-padding: 16px 18px;
  --a2ui-card-margin: 0;

  /* Layout */
  --a2ui-column-gap: 9px;
  --a2ui-row-gap: 10px;

  /* Button */
  --a2ui-button-background: var(--panel);
  --a2ui-button-border: 1px solid var(--line);
  --a2ui-button-border-radius: 9px;
  --a2ui-button-box-shadow: none;
  --a2ui-button-font-weight: 700;
  --a2ui-button-margin: 0;
  --a2ui-button-padding: 7px 14px;

  /* Text field */
  --a2ui-textfield-border: 1px solid var(--line);
  --a2ui-textfield-border-radius: 7px;
  --a2ui-textfield-padding: 4px 9px;
  --a2ui-textfield-color-border-focus: var(--accent);
  --a2ui-textfield-color-error: var(--bad);

  /* Choice picker */
  --a2ui-choicepicker-gap: 5px;
  --a2ui-choicepicker-color-error: var(--bad);
  --a2ui-choicepicker-chip-background: transparent;
  --a2ui-choicepicker-chip-background-selected: var(--accent);
  --a2ui-choicepicker-chip-border: 1px solid var(--line);
  --a2ui-choicepicker-chip-border-radius: 7px;
  --a2ui-choicepicker-chip-font-size: 13px;
  --a2ui-choicepicker-chip-padding: 4px 0;
}

a2ui-surface {
  display: block;
  color: var(--ink);
  font-family: var(--display);
  font-size: 14.5px;
  font-variant-numeric: tabular-nums;
}

a2ui-surface :focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

/* Card */
a2ui-surface a2ui-card {
  display: block;
  min-width: 0;
}

a2ui-surface a2ui-card > .a2ui-card {
  box-sizing: border-box;
  animation: typeahead-card-rise 0.35s ease;
}

@keyframes typeahead-card-rise {
  from {
    opacity: 0;
    transform: translateY(10px);
  }
}

/* Text */
a2ui-surface a2ui-basic-text .a2ui-text {
  font-variant-numeric: tabular-nums;
}

a2ui-surface a2ui-basic-text .a2ui-text h1,
a2ui-surface a2ui-basic-text .a2ui-text h2,
a2ui-surface a2ui-basic-text .a2ui-text h3,
a2ui-surface a2ui-basic-text .a2ui-text h4,
a2ui-surface a2ui-basic-text .a2ui-text h5 {
  font-family: var(--display);
  font-weight: 800;
  letter-spacing: -0.01em;
}

a2ui-surface a2ui-basic-text .a2ui-text h3 {
  font-size: 17px;
}

a2ui-surface a2ui-basic-text .a2ui-text code {
  font-family: var(--mono);
  font-size: 0.9em;
}

a2ui-surface a2ui-basic-text .a2ui-text.a2ui-text-caption {
  color: var(--mute);
  font-size: 13px;
}

a2ui-surface a2ui-basic-text .a2ui-text.a2ui-text-caption em {
  font-style: normal;
}

/* Slot values: in a label and value row, the value is the body text that
   follows a caption. It is outlined like an empty form slot. */
a2ui-surface
  a2ui-basic-row
  > a2ui-basic-text:has(> .a2ui-text-caption)
  + a2ui-basic-text
  > .a2ui-text-body {
  display: inline-block;
  box-sizing: border-box;
  min-width: 8ch;
  min-height: 30px;
  border: 1px dashed var(--line);
  border-radius: 7px;
  padding: 4px 9px;
  font-weight: 600;
  transition:
    border-color 0.25s,
    background-color 0.25s;
}

/* A filled slot holds rendered markdown, or the plain text shown until the
   markdown renderer answers. An empty slot holds neither. */
a2ui-surface
  a2ui-basic-row
  > a2ui-basic-text:has(> .a2ui-text-caption)
  + a2ui-basic-text
  > .a2ui-text-body:has(> p, > .no-markdown-renderer:not(:empty)) {
  border: 1px solid var(--accent);
  background-color: var(--accent-soft);
}

/* Text field */
a2ui-surface a2ui-basic-textfield > label,
a2ui-surface a2ui-choicepicker > label {
  color: var(--mute);
}

a2ui-surface a2ui-basic-textfield .a2ui-textfield {
  min-height: 30px;
  font-size: inherit;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  transition:
    border-color 0.25s,
    background-color 0.25s,
    box-shadow 0.25s;
}

a2ui-surface a2ui-basic-textfield .a2ui-textfield::placeholder {
  color: var(--mute);
  font-weight: 400;
}

a2ui-surface a2ui-basic-textfield .a2ui-textfield:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

/* A field that holds text is a filled slot. The placeholder attribute is
   required because :placeholder-shown never matches without one. */
a2ui-surface
  a2ui-basic-textfield
  .a2ui-textfield[placeholder]:not(:placeholder-shown):not(.a2ui-invalid) {
  border-color: var(--accent);
  background-color: var(--accent-soft);
}

/* Valid: the primary button is enabled only while its checks pass, so an
   enabled button means the agenda was accepted. */
a2ui-surface:has(a2ui-basic-button .a2ui-button-primary:not(:disabled))
  a2ui-basic-textfield
  .a2ui-textfield:not(.a2ui-invalid) {
  border-color: var(--ok);
}

/* Invalid */
a2ui-surface a2ui-basic-textfield .a2ui-textfield.a2ui-invalid {
  border-color: var(--bad);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--bad) 22%, transparent);
}

a2ui-surface .a2ui-validation-errors,
a2ui-surface .a2ui-error-message {
  color: var(--bad);
  font-size: 13px;
}

/* Choice picker: the Mon to Fri chips share one row of five columns. */
a2ui-surface a2ui-choicepicker .a2ui-chips-group {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 5px;
}

a2ui-surface a2ui-choicepicker .a2ui-chip {
  min-width: 0;
  color: var(--mute);
  text-align: center;
  font-variant-numeric: tabular-nums;
  transition:
    background-color 0.2s,
    border-color 0.2s,
    color 0.2s;
}

a2ui-surface a2ui-choicepicker .a2ui-chip:hover {
  border-color: var(--accent);
  color: var(--ink);
}

a2ui-surface a2ui-choicepicker .a2ui-chip.a2ui-chip-selected {
  background-color: var(--accent);
  border-color: var(--accent);
  color: var(--accent-ink);
  font-weight: 700;
}

a2ui-surface a2ui-choicepicker [aria-invalid='true'] .a2ui-chip {
  border-color: var(--bad);
}

@media (max-width: 360px) {
  a2ui-surface a2ui-choicepicker .a2ui-chips-group {
    gap: 3px;
  }

  a2ui-surface a2ui-choicepicker .a2ui-chip {
    font-size: 12px;
  }
}

/* Button */
a2ui-surface a2ui-basic-button .a2ui-button {
  font-family: inherit;
  font-size: 14px;
  transition:
    background-color 0.15s,
    opacity 0.15s;
}

a2ui-surface a2ui-basic-button .a2ui-button:disabled {
  cursor: default;
  opacity: 0.35;
}

@media (prefers-reduced-motion: reduce) {
  a2ui-surface,
  a2ui-surface *,
  a2ui-surface *::before,
  a2ui-surface *::after {
    animation: none !important;
    transition: none !important;
  }
}
`;

function createThemeSheet(cssText: string): CSSStyleSheet {
  const sheet = new CSSStyleSheet();
  // Some DOM implementations used in tests construct style sheets without
  // supporting replaceSync. The sheet then stays empty and can still be
  // adopted. typeaheadThemeCss is exported for a <style> element in that case.
  if (typeof sheet.replaceSync === 'function') {
    sheet.replaceSync(cssText);
  }
  return sheet;
}

/**
 * Style sheet that gives the A2UI basic catalog the look of the demo.
 *
 * Adopt it on the document and on every shadow root that hosts an
 * `<a2ui-surface>`, after the `tokens.css` variables are in place:
 *
 * ```ts
 * document.adoptedStyleSheets = [...document.adoptedStyleSheets, typeaheadThemeSheet];
 * ```
 */
export const typeaheadThemeSheet = createThemeSheet(typeaheadThemeCss);
