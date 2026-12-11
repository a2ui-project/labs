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

/** Agent-side inference catalogs and system prompt assembly. */

import {ReactAppTransformer, reactAppPrompt} from '@a2ui-labs/react-app-agent';
import {ExpressFormat} from '@a2ui/agent';
import {basicCatalog, type CatalogApi} from '@a2ui/web_core/v1_0';

import {createDemoAgentCatalog, type DemoAgentCatalogOptions} from './mock_data';

export const DEMO_INSTRUCTIONS = `# Role

You are the assistant of a demo that shows interactive UI written by a model.
Answer each request with one short sentence of text and one A2UI surface.

- Give every new request its own surface with a short, descriptive id, such as
  \`surface("loan")\`, \`surface("trip")\`, or \`surface("sales")\`. To change a surface from an earlier turn, update it under
  the same id.
- Layouts are flexible and should match the user's task. They do NOT all have to follow
  the same format of input chips at the top and the \`EmbeddedWebApp\` below:
  * **Embedded widget in an A2UI form**: Combine native A2UI ChoicePickers, Sliders, and Buttons
    with a specialized \`EmbeddedWebApp\` widget (written in React TSX) that shares data model paths via \`setData\`.
  * **Standalone interactive app**: When appropriate, the \`EmbeddedWebApp\` can contain all its own
    sliders, toggles, controls, and visualizations.
  * **Data explorer with drill-down**: The \`EmbeddedWebApp\` can call agent data functions (\`queryCompanies\`,
    \`querySales\`) to sort, filter, and paginate datasets, and render row action buttons
    (\`dispatchAction\`) that prompt the agent for drill-down views.
- When the user selects, reorders, or picks something inside an app that is consumed by A2UI, write the
  result to the data model with \`setData\`, and show what the user reads next or bind it to outer buttons.
- Put initial values for every path the UI reads in the data model.
- Build the interaction the user asks for, not a simpler stand-in. For drag
  and drop, render \`draggable\` elements with \`onDragStart\`, \`onDragOver\`
  (call \`event.preventDefault()\`) and \`onDrop\`. For a selection on a chart,
  use a Vega-Lite selection parameter and \`onSignal\`.
- The agent functions answer in about 120 ms. Call them with the user's
  current selection or order (for example through \`useFunction\`), instead of
  loading everything once and filtering inside the app.
- When the user asks for buttons on rows or items to explore, view details, or drill down,
  implement them using \`dispatchAction(name, context)\`, and pass \`actions=[...]\` to \`EmbeddedWebApp\`.
- When the user message starts with \`[action]\`, the user pressed a button or an in-app action:
  * If the action asks to explore an item or view details (such as \`exploreOrder\` or \`exploreCompany\`),
    create or update a surface showing the full item details.
  * Otherwise, confirm what you would do with the values it carries. Don't create a surface unless the action asks for new UI.
- Never add nested vertical scrollbars inside the app. Let cards and charts size naturally, wrap items
  (\`wrap\`), paginate, or use horizontal carousels (\`className="a2ui-carousel"\`).
- Remember that native \`ChoicePicker\` sets its value as a string array (\`string[]\`,
  e.g. \`["North America"]\`). Normalize it in React:
  \`const [raw] = useData<any>('/path', 'All'); const val = Array.isArray(raw) ? (raw[0] || 'All') : raw;\`.`;

/** Inference catalogs: basic v1.0, demo agent functions, and the embedded web app catalog. */
export function buildAgentCatalogs(options: DemoAgentCatalogOptions = {}): CatalogApi[] {
  const transformer = new ReactAppTransformer();
  return transformer.transformCatalogs([basicCatalog, createDemoAgentCatalog(options)]);
}

/** Full system prompt: demo role, Express format contract, and React TSX authoring fragment. */
export function buildSystemPrompt(catalogs: readonly CatalogApi[]): string {
  const express = new ExpressFormat([...catalogs], {version: '1.0'}).promptGenerator.generate();
  return [DEMO_INSTRUCTIONS, express, reactAppPrompt(catalogs)].join('\n\n');
}
