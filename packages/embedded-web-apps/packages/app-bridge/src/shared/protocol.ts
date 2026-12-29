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
 * Wire-level constants, error codes, and theme descriptors shared by the host and client entry
 * points of `@a2ui-labs/app-bridge`. Kept dependency-free so `./client` stays standalone.
 */

/** Version of the bridge protocol spoken by host and client. */
export const BRIDGE_PROTOCOL_VERSION = '1';

/** JSON-RPC method name for the initial bridge handshake (section 3.1). */
export const APP_INITIALIZE_METHOD = 'app/initialize';

/** Host/wire JSON-RPC error codes of bridge protocol section 7. */
export const AppBridgeErrorCode = {
  InvalidRequest: -32600,
  MethodNotFound: -32601,
  InvalidParams: -32602,
  InternalError: -32603,
  PayloadRejected: -32001,
  NotInitialized: -32002,
  FunctionFailed: -32010,
  PathNotAllowed: -32011,
  FunctionNotAllowed: -32012,
  ActionFailed: -32014,
  ActionNeedsUserGesture: -32015,
  TooManyRequests: -32016,
  ActionNotAllowed: -32017,
} as const;

/** Most `ui/log` or `ui/error` notifications sent or accepted per second per channel (section 8). */
export const MAX_DIAGNOSTICS_PER_SECOND = 50;

/** A font face of a theme font (bridge protocol section 3.1). */
export interface ThemeFontFace {
  /** Family name, as the `--a2ui-font-family*` variables use it. */
  readonly family: string;
  /** A CSS `src` value, for example `url(data:font/woff2;base64,...) format("woff2")`, or a URL. */
  readonly src: string;
  /** CSS `font-weight` descriptor, for example `400` or `100 900`. */
  readonly weight?: string;
  /** CSS `font-style` descriptor, for example `italic`. */
  readonly style?: string;
}

/** Theme tokens sent to the app in `app/initialize` and `theme/changed` (bridge protocol 3.1). */
export interface ThemeTokens {
  readonly colorScheme: 'light' | 'dark';
  readonly cssVars: Readonly<Record<string, string>>;
  readonly fontFaces?: readonly ThemeFontFace[];
}
