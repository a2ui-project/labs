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

import {Catalog, type WebComponentImplementation} from '@a2ui/web_core/v1_0';

import {
  A2uiEmbeddedWebApp,
  createEmbeddedWebAppComponent,
  type EmbeddedWebAppComponentOptions,
} from './embedded_web_app.js';

/** Identifier of the default embedded web app catalog. */
export const EMBEDDED_WEB_APP_CATALOG_ID = 'https://a2ui.org/labs/embedded_web_app/v1/catalog.json';

/** Options for {@link createEmbeddedWebAppCatalog}. */
export interface EmbeddedWebAppCatalogOptions extends EmbeddedWebAppComponentOptions {
  /**
   * Unique catalog URI registered with an A2UI `MessageProcessor`.
   * Defaults to {@link EMBEDDED_WEB_APP_CATALOG_ID}.
   */
  readonly catalogId?: string;
}

/**
 * Builds an A2UI v1.0 `Catalog` for an embedded web app runtime by binding its catalog id
 * (defaulting to {@link EMBEDDED_WEB_APP_CATALOG_ID}), component name, runtime directory URL, and
 * `source` schema description to the shared host element and bridge.
 */
export function createEmbeddedWebAppCatalog(
  options: EmbeddedWebAppCatalogOptions = {},
): Catalog<WebComponentImplementation> {
  const {catalogId = EMBEDDED_WEB_APP_CATALOG_ID, ...componentOptions} = options;
  const resolvedCatalogId = catalogId.trim();
  if (resolvedCatalogId === '') {
    throw new Error('catalogId must be a non-empty string.');
  }
  const component = createEmbeddedWebAppComponent(componentOptions);
  return new Catalog<WebComponentImplementation>(resolvedCatalogId, '1.0', [component], []);
}

/**
 * Default embedded web app catalog registering `EmbeddedWebApp` (`<a2ui-embedded-web-app>`), ready
 * to pass to a `MessageProcessor` alongside the host's other catalogs.
 */
export const embeddedWebAppCatalog = new Catalog<WebComponentImplementation>(
  EMBEDDED_WEB_APP_CATALOG_ID,
  '1.0',
  [A2uiEmbeddedWebApp],
  [],
);
