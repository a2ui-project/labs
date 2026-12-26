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

// `vitest/config` re-exports Vite's `defineConfig` widened with the `test` block.
import {defineConfig} from 'vitest/config';

export default defineConfig({
  resolve: {
    dedupe: ['lit', '@lit/context'],
  },
  build: {
    target: 'esnext',
  },
  server: {
    port: 5173,
  },
  test: {
    // The host uses the A2UI data model and DOM-free logic; jsdom covers the custom elements.
    environment: 'jsdom',
    include: ['src/**/*.test.ts'],
  },
});
