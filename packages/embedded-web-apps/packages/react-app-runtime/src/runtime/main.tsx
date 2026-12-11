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
 * Entry point of the runtime (`a2ui-runtime` in the import map). The app document's bootstrap
 * script imports it and calls {@link start}, which runs the lifecycle of bridge protocol
 * section 2: initialize, transpile, import, render, report.
 */

import type {ComponentType} from 'react';
import {createRoot} from 'react-dom/client';

import {
  APP_INITIALIZE_METHOD,
  BRIDGE_PROTOCOL_VERSION,
  BridgeClient,
  DEFAULT_REQUEST_TIMEOUT_MS,
  applyTheme,
  forwardConsole,
  linkBindings,
  loadFontFaces,
  toErrorDetails,
  watchContentHeight,
  watchCspViolations,
  watchUncaughtErrors,
  type BridgeEventSource,
  type BridgePeer,
  type ErrorPhase,
  type ThemeTokens,
} from '@a2ui-labs/app-bridge/client';

import {AppRoot, ErrorCard, isComponentType, type ErrorCardProps} from './app_root.js';
import {decodeReactError, unavailableModuleMessage, unresolvedImport} from './error_messages.js';
import {RuntimeSession, setSession} from './session.js';
import {findDataPaths} from './source_scan.js';

/** Version of the bridge protocol this runtime speaks. */
export const PROTOCOL_VERSION = BRIDGE_PROTOCOL_VERSION;

/** Version of the runtime package, sent in `app/initialize`. */
export const RUNTIME_VERSION = '0.1.0';

/** Primary id of the JSON script element that carries the app config in the app document. */
export const APP_CONFIG_ELEMENT_ID = 'a2ui-embedded-app-config';

/** Fallback config element id for earlier ReactApp host documents. */
export const LEGACY_APP_CONFIG_ELEMENT_ID = 'a2ui-react-app-config';

/** What the host puts in the app document. */
export interface AppConfig {
  readonly source: string;
  readonly compiled?: string;
  readonly title?: string;
}

/** Optional overrides for {@link start}, primarily for tests. */
export interface StartOptions {
  readonly peer?: BridgePeer;
  readonly events?: BridgeEventSource;
  readonly doc?: Document;
  readonly win?: Window;
  readonly console?: Console;
  readonly loadModule?: (code: string) => Promise<Record<string, unknown>>;
}

interface InitializeResult {
  readonly protocolVersion?: string;
  readonly theme?: ThemeTokens;
  readonly dataSnapshot?: Record<string, unknown>;
  readonly deniedPaths?: string[];
}

/** Milliseconds since the document's time origin. */
function now(): number {
  return Math.round(performance.now());
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Reads the app config from the host's JSON script element. */
export function readConfig(doc: Document): AppConfig {
  const element =
    doc.getElementById(APP_CONFIG_ELEMENT_ID) ?? doc.getElementById(LEGACY_APP_CONFIG_ELEMENT_ID);
  const raw = element?.textContent?.trim();
  const parsed: unknown = JSON.parse(raw || '{}');
  const record = (
    typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed : {}
  ) as Record<string, unknown>;
  return {
    source: typeof record['source'] === 'string' ? record['source'] : '',
    compiled: typeof record['compiled'] === 'string' ? record['compiled'] : undefined,
    title: typeof record['title'] === 'string' ? record['title'] : undefined,
  };
}

function moduleUrl(code: string): string {
  return URL.createObjectURL(new Blob([code], {type: 'text/javascript'}));
}

/**
 * Imports the app module from source text. Bare imports resolve through the import map, and an
 * `a2ui:bindings` import gets a bindings module made for the names the app imports.
 */
async function importModule(code: string): Promise<Record<string, unknown>> {
  const urls: string[] = [];
  const track = (source: string) => {
    const url = moduleUrl(source);
    urls.push(url);
    return url;
  };
  const url = track(linkBindings(code, track));
  try {
    return (await import(/* @vite-ignore */ url)) as Record<string, unknown>;
  } finally {
    for (const created of urls) {
      URL.revokeObjectURL(created);
    }
  }
}

/**
 * Starts the app in this document. Resolves once the app rendered or its error card is shown.
 */
export async function start(options: StartOptions = {}): Promise<void> {
  const doc = options.doc ?? document;
  const win = options.win ?? window;
  const peer = options.peer ?? win.parent;
  const events = options.events ?? win;
  const targetConsole = options.console ?? console;
  const loadModule = options.loadModule ?? importModule;

  const timings: Record<string, number> = {runtimeReady: now()};
  const rootElement = doc.getElementById('root') ?? doc.body;
  const root = createRoot(rootElement);
  const client = new BridgeClient(peer, events);
  const session = new RuntimeSession(client);
  setSession(session);
  forwardConsole(client, targetConsole);
  watchUncaughtErrors(session, win, decodeReactError);
  watchCspViolations(session, doc);

  let title = 'App';
  let watchingHeight = false;
  const startResizeWatch = () => {
    if (!watchingHeight) {
      watchingHeight = true;
      watchContentHeight(rootElement, height => client.notify('ui/resize', {height}));
    }
  };

  const fail = (phase: ErrorPhase, card: Omit<ErrorCardProps, 'title'>, error?: unknown) => {
    const message = decodeReactError(card.message);
    const details = toErrorDetails(error ?? new Error(message), undefined, decodeReactError);
    session.reportError(phase, {
      ...details,
      message,
      ...(card.line !== undefined ? {line: card.line} : {}),
      ...(card.column !== undefined ? {column: card.column} : {}),
    });
    root.render(<ErrorCard title={title} {...card} message={message} />);
    startResizeWatch();
  };

  let config: AppConfig;
  try {
    config = readConfig(doc);
  } catch (error) {
    fail(
      'load',
      {
        heading: 'The app could not be loaded.',
        message: `Invalid app configuration: ${errorMessage(error)}`,
      },
      error,
    );
    return;
  }
  title = config.title ?? 'App';
  const requestedPaths = findDataPaths(config.compiled ?? config.source);

  let init: InitializeResult;
  try {
    init = await client.request<InitializeResult>(
      APP_INITIALIZE_METHOD,
      {
        protocolVersion: PROTOCOL_VERSION,
        runtimeVersion: RUNTIME_VERSION,
        paths: requestedPaths,
      },
      DEFAULT_REQUEST_TIMEOUT_MS,
    );
  } catch (error) {
    fail(
      'bridge',
      {heading: 'The app could not connect to the page.', message: errorMessage(error)},
      error,
    );
    return;
  }
  if (init.protocolVersion !== undefined && init.protocolVersion !== PROTOCOL_VERSION) {
    fail('bridge', {
      heading: 'The app could not connect to the page.',
      message: `Unsupported protocol version ${init.protocolVersion}; the runtime speaks ${PROTOCOL_VERSION}.`,
    });
    return;
  }
  timings['initialized'] = now();
  client.onNotification('theme/changed', params => {
    // Fonts first: charts re-embed on the theme change and wait for them.
    void loadFontFaces(params['fontFaces'], doc.fonts);
    applyTheme(params as Partial<ThemeTokens>, doc.documentElement);
  });
  // The fonts load while the source is transpiled and imported; the first render waits for them.
  const fontsLoaded = loadFontFaces(init.theme?.fontFaces, doc.fonts);
  applyTheme(init.theme ?? {}, doc.documentElement);
  const snapshot = init.dataSnapshot ?? {};
  const denied = new Set(init.deniedPaths ?? []);
  session.store.seed(
    snapshot,
    requestedPaths.filter(path => !denied.has(path)),
  );

  let code = config.compiled;
  let transpileMs = 0;
  if (code === undefined) {
    let transpileApp: (source: string) => string;
    try {
      // Sucrase is its own chunk, so apps that arrive compiled never load it.
      ({transpileApp} = await import('./transpile.js'));
    } catch (error) {
      fail(
        'load',
        {heading: 'The app compiler could not be loaded.', message: errorMessage(error)},
        error,
      );
      return;
    }
    const started = performance.now();
    try {
      code = transpileApp(config.source);
    } catch (error) {
      const position = error as {line?: number; column?: number};
      fail(
        'compile',
        {
          heading: 'The app has a syntax error.',
          message: errorMessage(error),
          line: position.line,
          column: position.column,
          source: config.source,
        },
        error,
      );
      return;
    }
    transpileMs = Math.round(performance.now() - started);
  }

  let app: ComponentType;
  try {
    const module = await loadModule(code);
    if (!isComponentType(module['default'])) {
      throw new Error('The app must default-export a component: export default function App() {…}');
    }
    app = module['default'];
  } catch (error) {
    const specifier = unresolvedImport(error);
    if (specifier !== undefined) {
      fail(
        'load',
        {
          heading: 'The app imports a module that is not available.',
          message: unavailableModuleMessage(specifier),
        },
        error,
      );
      return;
    }
    fail(
      'load',
      {
        heading: 'The app could not be loaded.',
        message: errorMessage(error),
      },
      error,
    );
    return;
  }
  timings['compiled'] = now();
  await fontsLoaded;

  await new Promise<void>(resolve => {
    root.render(
      <AppRoot
        app={app}
        title={title}
        onError={error => {
          session.reportError('render', toErrorDetails(error, undefined, decodeReactError));
          resolve();
        }}
        onCommit={() => {
          // Two animation frames: the first runs before the paint, the second after it.
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              timings['rendered'] = now();
              client.notify('ui/rendered', {timings: {...timings, transpileMs}});
              resolve();
            }),
          );
        }}
      />,
    );
  });
  startResizeWatch();
}
