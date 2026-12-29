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
  AGENT_REPORTED_PHASES,
  APP_ERROR_CODE,
  AgentErrorReporter,
  MAX_AGENT_ERRORS_PER_MINUTE,
  toAgentError,
  type AppAgentError,
  type AppErrorTarget,
} from './agent_errors.js';
export {hasForbiddenSegment, isNameAllowed, isPathAllowed} from './allowlist.js';
export {
  APP_INITIALIZE_METHOD,
  AppBridge,
  AppBridgeErrorCode,
  BRIDGE_PROTOCOL_VERSION,
  MAX_ACTIONS_PER_SECOND,
  MAX_DIAGNOSTICS_PER_SECOND,
  MAX_IN_FLIGHT_FUNCTION_CALLS,
  MAX_SUBSCRIPTIONS,
  createFrameTransport,
  type AppBridgeEvent,
  type AppBridgeOptions,
  type AppBridgeProps,
  type AppBridgeTransport,
  type AppDenialReason,
  type AppError,
  type AppTimings,
} from './app_bridge.js';
export {AppFrameHost} from './app_frame_host.js';
export {
  DEFAULT_THEME_VARIABLES,
  readThemeTokens,
  type ThemeFontFace,
  type ThemeOptions,
  type ThemeTokens,
} from './theme_tokens.js';
