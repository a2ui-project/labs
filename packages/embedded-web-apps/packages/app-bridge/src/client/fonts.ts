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
 * Loads the font faces the host sends in the theme. The frame has no access to the page's
 * `@font-face` rules, so without them a theme font family falls back to a system font.
 */

import type {ThemeFontFace} from '../shared/protocol.js';

export type {ThemeFontFace};

/** Longest time the first render and charts wait for fonts before using the fallback. */
export const FONT_LOAD_TIMEOUT_MS = 2000;

const loadedByFontSet = new WeakMap<FontFaceSet, Set<string>>();
const readyByFontSet = new WeakMap<FontFaceSet, Promise<void>>();

function toFontFace(value: unknown): ThemeFontFace | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const {family, src, weight, style} = value as Record<string, unknown>;
  if (typeof family !== 'string' || family === '' || typeof src !== 'string' || src === '') {
    return null;
  }
  return {
    family,
    src,
    ...(typeof weight === 'string' || typeof weight === 'number' ? {weight: String(weight)} : {}),
    ...(typeof style === 'string' ? {style} : {}),
  };
}

/** A `src` descriptor: kept when it is already `url(...)` or `local(...)`, else wrapped in `url()`. */
export function fontSrc(src: string): string {
  return /^\s*(?:url|local)\(/i.test(src) ? src : `url(${JSON.stringify(src)})`;
}

function withTimeout(promise: Promise<unknown>, timeoutMs: number): Promise<void> {
  return new Promise(resolve => {
    const timer = setTimeout(resolve, timeoutMs);
    void promise.finally(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/**
 * Adds the font faces of a theme to `fonts` and starts loading them. Faces added before are
 * skipped. Resolves when they have loaded or failed, or after `timeoutMs`; a face that fails is
 * logged and the fallback font is used.
 */
export function loadFontFaces(
  faces: unknown,
  fonts: FontFaceSet | undefined = globalThis.document?.fonts,
  timeoutMs: number = FONT_LOAD_TIMEOUT_MS,
): Promise<void> {
  const currentReady = (fonts && readyByFontSet.get(fonts)) ?? Promise.resolve();
  if (!Array.isArray(faces) || !fonts || typeof FontFace === 'undefined') {
    return currentReady;
  }
  let loaded = loadedByFontSet.get(fonts);
  if (!loaded) {
    loaded = new Set<string>();
    loadedByFontSet.set(fonts, loaded);
  }
  const loads: Array<Promise<unknown>> = [];
  for (const face of faces.map(toFontFace)) {
    if (!face) {
      continue;
    }
    const key = JSON.stringify([face.family, face.src, face.weight, face.style]);
    if (loaded.has(key)) {
      continue;
    }
    loaded.add(key);
    const warn = (error: unknown) => console.warn(`Font "${face.family}" failed to load:`, error);
    try {
      const fontFace = new FontFace(face.family, fontSrc(face.src), {
        ...(face.weight !== undefined ? {weight: face.weight} : {}),
        ...(face.style !== undefined ? {style: face.style} : {}),
      });
      fonts.add(fontFace);
      loads.push(
        fontFace.load().catch((error: unknown) => {
          loaded.delete(key);
          fonts.delete?.(fontFace);
          warn(error);
        }),
      );
    } catch (error) {
      loaded.delete(key);
      warn(error);
    }
  }
  if (loads.length > 0) {
    const current = withTimeout(Promise.all(loads), timeoutMs);
    const nextReady = Promise.all([currentReady, current]).then(() => undefined);
    readyByFontSet.set(fonts, nextReady);
    return nextReady;
  }
  return currentReady;
}

/** Resolves when the theme fonts requested so far have loaded, failed or timed out. */
export function whenFontsReady(
  fonts: FontFaceSet | undefined = globalThis.document?.fonts,
): Promise<void> {
  return (fonts && readyByFontSet.get(fonts)) ?? Promise.resolve();
}
