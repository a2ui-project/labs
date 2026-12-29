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

export {
  BINDINGS_MODULE,
  bindingNames,
  bindingsModuleSource,
  isBindingName,
  linkBindings,
} from './bindings.js';
export {
  APP_INITIALIZE_METHOD,
  BRIDGE_PROTOCOL_VERSION,
  BridgeClient,
  BridgeError,
  BridgeErrorCode,
  DEFAULT_FUNCTION_CALL_TIMEOUT_MS,
  DEFAULT_REQUEST_TIMEOUT_MS,
  type BridgeEventSource,
  type BridgePeer,
  type BridgeTraffic,
} from './bridge_client.js';
export {
  DataStore,
  findNonJson,
  jsonEqual,
  type DataTransport,
  type WriteErrorHandler,
} from './data_store.js';
export {
  MAX_CSP_ERRORS_PER_SECOND,
  MAX_DIAGNOSTICS_PER_SECOND,
  RateLimiter,
  cspViolationMessage,
  forwardConsole,
  toErrorDetails,
  toLoggable,
  watchCspViolations,
  watchUncaughtErrors,
  type ErrorDetails,
  type ErrorPhase,
  type ErrorReporter,
} from './diagnostics.js';
export {
  FONT_LOAD_TIMEOUT_MS,
  fontSrc,
  loadFontFaces,
  whenFontsReady,
  type ThemeFontFace,
} from './fonts.js';
export {watchContentHeight} from './resize.js';
export {
  applyTheme,
  getThemeVersion,
  subscribeTheme,
  theme,
  type Theme,
  type ThemeTokens,
} from './theme.js';
