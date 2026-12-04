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
  APP_CONFIG_ELEMENT_ID,
  buildAppDocument,
  jsonForScript,
  type AppDocumentContent,
} from './app_document.js';
export {
  EMBEDDED_WEB_APP_CATALOG_ID,
  createEmbeddedWebAppCatalog,
  embeddedWebAppCatalog,
  type EmbeddedWebAppCatalogOptions,
} from './catalog.js';
export {
  A2uiEmbeddedWebApp,
  DEFAULT_EMBEDDED_WEB_APP_HEIGHT,
  DEFAULT_EMBEDDED_WEB_APP_TITLE,
  EMBEDDED_WEB_APP_BRIDGE_EVENT,
  EMBEDDED_WEB_APP_ERROR_EVENT,
  EMBEDDED_WEB_APP_INNER_SANDBOX,
  EMBEDDED_WEB_APP_RENDERED_EVENT,
  EmbeddedWebAppApi,
  EmbeddedWebAppElement,
  createEmbeddedWebAppComponent,
  type EmbeddedWebAppComponentOptions,
  type EmbeddedWebAppProps,
  type EmbeddedWebAppRenderedDetail,
} from './embedded_web_app.js';
export {
  DEFAULT_RUNTIME_BASE_URL,
  configureEmbeddedWebApp,
  getEmbeddedWebAppConfig,
  inlineRuntimeAsDataUrls,
  loadRuntime,
  resetEmbeddedWebAppConfig,
  resolveRuntimeBaseUrl,
  type EmbeddedWebAppConfig,
  type EmbeddedWebAppRuntimeManifest,
  type InlineRuntimeOptions,
  type LoadRuntimeOptions,
  type LoadedRuntime,
  type ResolveRuntimeBaseUrlOptions,
} from './runtime_config.js';
