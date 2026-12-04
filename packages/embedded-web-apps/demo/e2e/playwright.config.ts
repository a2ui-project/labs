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
 * Playwright configuration for the pure-browser Margin demo end-to-end tests.
 * Serves the production build via `vite preview` in Recorded demo mode (zero API key needed).
 */

import {defineConfig, devices} from '@playwright/test';

const CLIENT_PORT = Number(process.env['DEMO_E2E_CLIENT_PORT'] ?? 5397);

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  timeout: 90_000,
  expect: {timeout: 15_000},
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${CLIENT_PORT}`,
    viewport: {width: 1280, height: 900},
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {...devices['Desktop Chrome'], viewport: {width: 1280, height: 900}},
    },
  ],
  webServer: {
    command: 'yarn preview',
    cwd: '..',
    url: `http://127.0.0.1:${CLIENT_PORT}/`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      DEMO_CLIENT_HOST: '127.0.0.1',
      DEMO_CLIENT_PORT: String(CLIENT_PORT),
    },
  },
});
