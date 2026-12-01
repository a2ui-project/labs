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

/** The prompt fragment that teaches a model to write React TSX `EmbeddedWebApp` components. */

import {ExpressDecompiler} from '@a2ui/agent';
import type {CatalogApi} from '@a2ui/web_core/catalog';
import type {AgentToRendererMessage} from '@a2ui/web_core/v1_0';

import type {ReactAppBindings} from './bindings.js';
import {
  EMBEDDED_WEB_APP_CATALOG_ID,
  EMBEDDED_WEB_APP_COMPONENT,
  exampleDocuments,
  reactAppCatalog,
  readTypings,
} from './catalog.js';
import {RETURN_TYPES, argsSchema, isRecord, selectFunctions, tsObject} from './schema_ts.js';

const PROMPT_EXAMPLE = 'Loan amortization explorer';
const PROTOCOL_VERSION = '1.0';

const RULES = [
  '## EmbeddedWebApp: custom interactive React apps',
  '',
  '`EmbeddedWebApp` runs a small React app that you write as one TSX file. It renders in an isolated frame inside the surface, next to the native components, and reaches the surface only through the `a2ui` module.',
  '',
  '### When to use it',
  '',
  "- Use `EmbeddedWebApp` only for interactive UI that the native components can't express: custom charts with interactions, drag and drop, brushing, canvases, timers, games, color pickers, and rich interactive data explorers.",
  '- Layouts are flexible and do not need to follow a rigid format of chips at the top and the app below:',
  '  * **Embedded widget within a native form**: A form can use native A2UI dropdowns or ChoicePickers for selections (e.g. typography, layout style), embed a specialized `EmbeddedWebApp` widget (e.g. a color palette picker or interactive swatch) that writes to data model paths (`setData`), and place a native A2UI call-to-action `Button` at the bottom (`action=Event("submitPlan", ...)`) that submits the combined form configuration.',
  '  * **Standalone interactive app**: When appropriate, the `EmbeddedWebApp` can contain all its own controls, sliders, and visualizations (e.g. multi-decade retirement planners, interactive physics playgrounds, or calculators) without outer controls.',
  '  * **Data explorer with drill-down**: The app calls agent functions (`queryCompanies`, `querySales`) to slice/sort large datasets and renders row action buttons (`dispatchAction`) to drill down.',
  '- Build standard static headings, labels, and form controls from native components when suitable, and use `EmbeddedWebApp` for the dynamic parts.',
  '- Connect the app and the native components through shared data model paths. A native component bound to `$/website/font` and an app reading or writing `/website/font` share the same data model. Give those paths initial values in the data model.',
  "- Put data you already have, such as tool results, lists and chart series, in the data model (for example `$/sales/points = [...]`) and read it in the app with `useData`. Don't copy large datasets into the source.",
  '- List the paths the app reads and writes in `dataPaths`, the functions it calls in `functions`, and the actions it dispatches in `actions`. Never set `compiled`.',
  '',
  '### Writing the source',
  '',
  '- `source` is one React TSX file that default-exports a component named `App`, which takes no props: `export default function App() { ... }`.',
  '- Import only from `react` and `a2ui`. The app has no network access, no other packages and no access to the host page.',
  "- Never call `fetch`, `XMLHttpRequest`, `WebSocket` or `EventSource`, and never navigate the frame: the browser blocks them. Get outside data through an agent function or put it in the data model. If the user asks for live or external data, or a library, that you can't provide, say so in your text; never simulate it with made-up or random values.",
  '- Write `EmbeddedWebApp` with keyword arguments only: `EmbeddedWebApp(source=r"""...""", title="...", height=360, dataPaths=[...], functions=[...])`.',
  '- Write `source` inline in the `EmbeddedWebApp(...)` call as a raw triple-quoted string: `source=r"""` directly followed by the code, then `"""` to close it. Nothing inside a raw string is escaped, so write the code exactly as it should run.',
  "- Never put three double quotes in a row inside the code, and don't end the code with a double quote. Use single quotes or template literals for strings in the code instead.",
  '- Keep values that the surface or the agent needs in the data model with `useData`. Keep purely visual state, such as hover or drag state, in React state.',
  '- Call hooks (`useData`, `useFunction`, `useState`, `useEffect` and the others) only at the top level of a component, never inside effects, event handlers, loops or conditions. To write a value from an effect or a handler, call the setter of a top-level `useData`.',
  '- Each value the app writes with `setData`, and the `args` of each function call, must stay under 64 KB. Keep big data in the data model and write ids or small changes.',
  '',
  '### Dispatching actions to prompt the agent: `dispatchAction`',
  '',
  'When the user asks for buttons on rows, cards, or tables to explore, view details, book, or trigger an agent action:',
  "- Call `dispatchAction(name, context)` from the button's `onClick` handler:",
  '  ```tsx',
  '  import { Button, dispatchAction } from "a2ui";',
  '',
  '  <Button onClick={() => dispatchAction("exploreOrder", { orderId: order.id })}>',
  '    Explore',
  '  </Button>',
  '  ```',
  '- List the action names in `EmbeddedWebApp(..., actions=["exploreOrder"])`.',
  '- Calling `dispatchAction` dispatches an A2UI action to the agent and starts a new conversation turn, prompting the agent to provide the requested drill-down view or follow-up response.',
  '- Do not use `setData` alone when the user asks for a button to explore or drill down. `setData` only alters local text on the existing surface; `dispatchAction` triggers the agent to respond.',
  '',
  '### Changing a surface in a later turn',
  '',
  'Surfaces from earlier turns are still on screen, and creating one again fails. To change one, write `surface("<id>", update=true)` and then only what changes: components under their existing ids (each replaces the component with that id), and `$/path = value` lines for data. Write `root = ...` only when the root itself changes. To change an app, write its `EmbeddedWebApp` again under the same id with the whole new source; the frame reloads with it. Use a new surface id for a new, unrelated UI.',
  '',
  '```',
  'surface("loan", update=true)',
  'chart = EmbeddedWebApp(source=r"""...the whole new source...""", title="Loan balance", height=360, dataPaths=["/loan/rate", "/loan/years"])',
  '$/loan/years = 15',
  '```',
  '',
  '### Modules',
  '',
  '- `react`: React 19, with hooks such as `useState`, `useEffect`, `useMemo` and `useRef`.',
  '- `a2ui`: data model access, function calls, actions, the theme, `VegaChart` charts and styled primitives. Its full typings follow.',
  '',
  '### The `a2ui` module',
  '',
  '```ts',
  '{typings}',
  '```',
  '',
  '### Styling',
  '',
  '- Use the `a2ui` primitives (`Card`, `Button`, `Text`, `Slider`, `Stack`) and `theme`, so the app looks like the native components.',
  "- For custom CSS, use the theme variables, `var(--a2ui-*)`. Never hard-code colors or fonts: no `'#ccc'`, `'rgb(...)'` or font names in the code. Use `var(--a2ui-color-border)` for borders, `<Text tone=\"muted\">` for secondary text and `var(--a2ui-color-primary)` for highlights.",
  '- Leave colors and fonts out of `VegaChart` specs, including `scale.range`: the chart takes them, and a palette for series, from the theme. Where a spec needs a literal color, use `theme.colors.primary` or `theme.colors.secondary`.',
  '- Avoid nested vertical scrollbars inside the app: never put fixed heights with `overflow-y: scroll` or `auto` inside cards or panels. Let the app flow naturally so the frame resizes to fit, wrap items (`wrap`), or paginate. For horizontal collections, use modern hidden-scrollbar carousels with `className="a2ui-carousel"` or `className="a2ui-scroll-x a2ui-scroll-hidden"`.',
  "- Native `ChoicePicker` in the data model stores values as string arrays (e.g. `[\"All\"]` or `[\"EMEA\"]`). Normalize array values before passing to functions or logic: `const [val] = useData<any>('/path', 'All'); const picked = Array.isArray(val) ? (val[0] || 'All') : val;`.",
  '',
  '### Functions the app can call',
  '',
  '{functions}',
].join('\n');

const BINDINGS_SECTION = [
  '### Typed functions: `a2ui:bindings`',
  '',
  "Import the functions the app calls from `a2ui:bindings` instead of naming them in `callFunction`. Each one takes the function's arguments as one object and returns a promise of its result, and a wrong name or argument fails the server's type check before the app ships. For results that follow app state, keep using `useFunction`.",
  '',
  '```ts',
  'import { formatCurrency } from "a2ui:bindings";',
  'const label = await formatCurrency({ value: 1200, currency: "USD" });',
  '```',
  '',
  '```ts',
  '{declarations}',
  '```',
].join('\n');

const FUNCTIONS_INTRO =
  'Call these with `callFunction(name, args)` or `useFunction(name, args)`,' +
  ' passing plain JSON values as `args`. Only the names below are functions:' +
  ' `setData`, `getData` and the rest of the `a2ui` module are imported and' +
  ' called directly, never through `callFunction`, and never listed in' +
  ' `functions`. Agent functions run on the' +
  ' server and can take a few seconds, so show a loading state while they' +
  ' run.';

const NO_FUNCTIONS = 'The catalogs declare no functions that the app can call.';

const LICENSE_HEADER_RE = /^\s*\/\*[\s\S]*?Copyright[\s\S]*?\*\/\s*/;

/** Options for {@link reactAppPrompt}. */
export interface ReactAppPromptOptions {
  /**
   * Function names to list. Omit to list every declared function callable by
   * default (not `agentOnly`, not requiring user activation, not a validation check).
   */
  readonly functions?: readonly string[] | undefined;
  /**
   * The `a2ui:bindings` declarations (`reactAppBindings`). Included only when
   * at least one function is bound.
   */
  readonly bindings?: ReactAppBindings | undefined;
}

function typingsForPrompt(): string {
  return readTypings().replace(LICENSE_HEADER_RE, '').trimEnd();
}

function indent(text: string, width = 2): string {
  const prefix = ' '.repeat(width);
  return text
    .trim()
    .split(/\r\n|\r|\n/)
    .map(line => (line.trim() ? `${prefix}${line}` : ''))
    .join('\n');
}

function describeFunction(name: string, definition: Readonly<Record<string, unknown>>): string {
  const args = argsSchema(definition);
  const hasProperties =
    args !== undefined &&
    isRecord(args['properties']) &&
    Object.keys(args['properties']).length > 0;
  const argsType = hasProperties && args ? tsObject(args) : '{}';
  const rawReturnType = String(definition['returnType']);
  const returnType = Object.hasOwn(RETURN_TYPES, rawReturnType)
    ? RETURN_TYPES[rawReturnType]
    : 'JsonValue';
  const lines = [`- \`${name}(args: ${argsType}): ${returnType}\``];
  const description = definition['description'];
  if (typeof description === 'string' && description) {
    lines.push(indent(description));
  }
  const properties = args && isRecord(args['properties']) ? args['properties'] : {};
  for (const [argName, argSchema] of Object.entries(properties)) {
    const argDescription = isRecord(argSchema) ? argSchema['description'] : undefined;
    if (typeof argDescription === 'string' && argDescription) {
      lines.push(`  - \`${argName}\`: ${indent(argDescription, 4).trimStart()}`);
    }
  }
  return lines.join('\n');
}

function functionsSection(
  catalogs: readonly CatalogApi[],
  functions?: readonly string[] | undefined,
): string {
  const {definitions, names} = selectFunctions(catalogs, functions);
  if (names.length === 0) {
    return NO_FUNCTIONS;
  }
  const entries = names.map(name => describeFunction(name, definitions.get(name)!));
  return `${FUNCTIONS_INTRO}\n\n${entries.join('\n')}`;
}

function catalogIds(messages: readonly AgentToRendererMessage[]): Set<string> {
  const ids = new Set<string>();
  for (const raw of messages) {
    const message = raw as unknown as Record<string, unknown>;
    const created = isRecord(message['createSurface']) ? message['createSurface'] : undefined;
    if (created && typeof created['catalogId'] === 'string') {
      ids.add(created['catalogId']);
    }
    for (const envelope of ['createSurface', 'updateComponents'] as const) {
      const body = isRecord(message[envelope]) ? message[envelope] : undefined;
      const components = body && Array.isArray(body['components']) ? body['components'] : [];
      for (const component of components) {
        if (!isRecord(component)) {
          continue;
        }
        const cid = component['@catalogId'] ?? component['catalogId'];
        if (typeof cid === 'string') {
          ids.add(cid);
        }
      }
    }
  }
  return ids;
}

function promoteRawSources(dsl: string, messages: readonly AgentToRendererMessage[]): string {
  let out = dsl;
  for (const raw of messages) {
    const message = raw as unknown as Record<string, unknown>;
    for (const envelope of ['createSurface', 'updateComponents'] as const) {
      const body = isRecord(message[envelope]) ? message[envelope] : undefined;
      const components = body && Array.isArray(body['components']) ? body['components'] : [];
      for (const component of components) {
        if (
          !isRecord(component) ||
          component['component'] !== EMBEDDED_WEB_APP_COMPONENT ||
          typeof component['source'] !== 'string'
        ) {
          continue;
        }
        const source = component['source'];
        if (
          (source.includes('\n') || source.includes('\r')) &&
          !source.includes('"""') &&
          !source.endsWith('"')
        ) {
          // `@a2ui/agent` 0.2.1 emits `"""` rather than `r"""` for multiline strings without
          // backslashes; promote to `r"""` so the worked example matches the raw-string rule.
          const escaped = source.replaceAll('\\', '\\\\').replaceAll('\t', '\\t');
          const plainLiteral = `"""${escaped}"""`;
          const rawLiteral = `r"""${source}"""`;
          if (!out.includes(rawLiteral) && out.includes(plainLiteral)) {
            out = out.replace(plainLiteral, () => rawLiteral);
          }
        }
      }
    }
  }
  return out;
}

function exampleSection(catalogs: readonly CatalogApi[]): string | undefined {
  const document = exampleDocuments().find(doc => doc.name === PROMPT_EXAMPLE);
  if (!document) {
    return undefined;
  }
  const availableIds = new Set(catalogs.map(catalog => catalog.id));
  for (const requiredId of catalogIds(document.messages)) {
    if (!availableIds.has(requiredId)) {
      return undefined;
    }
  }
  const decompiler = new ExpressDecompiler([...catalogs], PROTOCOL_VERSION);
  const rawDsl = promoteRawSources(
    decompiler.decompile([...document.messages], true),
    document.messages,
  );
  const wrapped = decompiler.wrap([{type: 'a2ui', a2uiRaw: rawDsl, isFinal: true}]);
  return `### Example: ${document.name}\n\n${document.description}\n\n${wrapped}`;
}

/**
 * Returns the Markdown prompt fragment that teaches a model to write React TSX `EmbeddedWebApp` apps.
 *
 * Adds the embedded web app catalog automatically if `catalogs` does not include it.
 * Includes the worked Express example when `catalogs` covers every catalog the
 * example uses (including the v1.0 basic catalog).
 *
 * @throws {A2uiCatalogError} If `options.functions` names a function no catalog declares.
 */
export function reactAppPrompt(
  catalogs: readonly CatalogApi[],
  options: ReactAppPromptOptions = {},
): string {
  const effectiveCatalogs = catalogs.some(catalog => catalog.id === EMBEDDED_WEB_APP_CATALOG_ID)
    ? catalogs
    : [...catalogs, reactAppCatalog()];
  // Substitute typings last so nothing inside them is replaced.
  const rules = RULES.replace('{functions}', () =>
    functionsSection(effectiveCatalogs, options.functions),
  ).replace('{typings}', () => typingsForPrompt());
  const sections = [rules];
  if (options.bindings !== undefined && options.bindings.names.length > 0) {
    const declarations = options.bindings.declarations.trimEnd();
    sections.push(BINDINGS_SECTION.replace('{declarations}', () => declarations));
  }
  const example = exampleSection(effectiveCatalogs);
  if (example !== undefined) {
    sections.push(example);
  }
  return sections.join('\n\n');
}
