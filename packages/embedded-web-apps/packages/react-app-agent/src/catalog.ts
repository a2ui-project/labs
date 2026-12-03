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

/** The embedded web app catalog, React examples, and typings bundled with this package. */

import {Catalog, type CatalogApi} from '@a2ui/web_core/catalog';
import type {AgentToRendererMessage} from '@a2ui/web_core/v1_0';

import {A2UI_TYPINGS} from './assets/a2ui_typings.js';
import catalogJson from './assets/catalog.json' with {type: 'json'};
import lapTimerExample from './assets/examples/lap_timer.json' with {type: 'json'};
import loanExplorerExample from './assets/examples/loan_explorer.json' with {type: 'json'};

/** The ID of the catalog that defines the `EmbeddedWebApp` component. */
export const EMBEDDED_WEB_APP_CATALOG_ID = 'https://a2ui.org/labs/embedded_web_app/v1/catalog.json';

/** The name of the component, as messages write it. */
export const EMBEDDED_WEB_APP_COMPONENT = 'EmbeddedWebApp';

const PROTOCOL_VERSION = '1.0';

/** One bundled embedded React app example document (`name`, `description`, and wire `messages`). */
export interface ReactAppExampleDocument {
  readonly name: string;
  readonly description: string;
  readonly messages: readonly AgentToRendererMessage[];
}

/** Returns the `a2ui` module typings (`a2ui.d.ts`) as shipped. */
export function readTypings(): string {
  return A2UI_TYPINGS;
}

/**
 * Returns the catalog that defines the `EmbeddedWebApp` component (with React TSX authoring
 * instructions for the agent).
 *
 * The catalog targets A2UI v1.0, where a surface mixes components from several
 * catalogs, so it goes next to the app's other catalogs rather than replacing
 * them.
 */
export function reactAppCatalog(): CatalogApi {
  return Catalog.fromJson(structuredClone(catalogJson), PROTOCOL_VERSION);
}

/** Returns the bundled example documents (`name`, `description`, `messages`), ordered by file name. */
export function exampleDocuments(): ReactAppExampleDocument[] {
  return structuredClone([lapTimerExample, loanExplorerExample]) as ReactAppExampleDocument[];
}

/**
 * Returns the embedded React app examples as message turns, ordered by file name.
 *
 * Each turn creates a surface on the v1.0 basic catalog and places an `EmbeddedWebApp`
 * next to native components that share its data model paths. Pass them to an
 * inference format's `examples` when the basic catalog is one of its catalogs.
 */
export function reactAppExamples(): AgentToRendererMessage[][] {
  return exampleDocuments().map(doc => [...doc.messages]);
}
