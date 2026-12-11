# Status of the Craft developer preview

**Craft is experimental.** This preview is for trying Craft in a Flutter app
and telling us what works and what doesn't. The language, the binary format,
the Dart APIs and the components' schemas will change, with no deprecation
period; pin a commit in your `pubspec.yaml` (see
[getting-started.md](getting-started.md)). Don't ship it to production users
yet.

## In the preview

- **The language**: libraries with imports, `export` and qualified names;
  values, `args`, `state`, `data`, `media` and `event` references; `switch`,
  `...for` and `...if` (nested), `let`; handlers (`set`, `event`, `call`,
  handler lists) with event arguments read when a handler fires; standard
  functions for numbers, comparisons, logic, text, regex (linear time),
  numbers from strings, dates and lists; host functions and introspection.
  See [language.md](language.md).
- **Formats**: the text format, and a binary format for compiled libraries,
  both checked against [limits](../blueprints/features/craft_limits.blueprint.md)
  as they load.
- **The engine** (`a2ui_craft`): parsing, name resolution, the template
  registry with dependency declarations, and a runtime that expands a
  template into a framework-independent tree, keeps local state and fires
  handlers, within limits on steps, nodes, depth and string length.
- **Flutter**: the adapter that renders that tree (`a2ui_craft_flutter`), 19
  core building blocks (`a2ui_craft_building_blocks`), and template libraries
  as A2UI v1.0 catalogs for `a2ui_flutter` (`a2ui_craft_renderer_flutter`),
  with schemas derived from the templates, two-way binding, `@checks` and
  actions.
- **Specs and tests**: a blueprint per feature in [`blueprints/`](../blueprints/),
  shared conformance cases in [`conformance/`](../conformance/), and the
  [example app](../examples/flutter_app/) with end-to-end tests.

## Not in the preview

- **Platforms other than Flutter.** There is no web (TypeScript), Android
  (Compose) or iOS (SwiftUI) engine yet. A Flutter web build runs Craft in a
  browser.
- **A published package.** Depend on this repository with git dependencies.
- **A command-line compiler.** `encodeLibraryBlob` compiles a library.
  [Craft Studio](../studio/), an early prototype, checks templates, renders
  them to PNGs and previews them live, but doesn't compile them.
- **Schema annotations.** Components' schemas have no descriptions, enums,
  defaults or required properties, and an argument that a template only
  passes to functions or reads with parts is a `DynamicValue`.
- **Errors for the agent.** Template errors go to the host's `onError`
  callback; nothing reports them to the agent.

## Known limitations

- **Theme references are undefined.** `theme.color.primary` parses, but no
  feature gives it a value, so it renders an error placeholder. Use literal
  colors (`"#FF1A73E8"`) or a host function. The building blocks' colors
  come from the host's Material theme.
- **No reactive write-back.** A template writes to the data model only when
  a handler fires (a tap, an edit). It can't react to a value the agent
  writes, such as clearing a field when the agent changes a mode, or keeping
  a derived value up to date in the data model; it can only show derived
  values. Rules that run on a user's change work today with handler lists
  (see the [form example](../examples/flutter_app/assets/templates/forms.craft)).
- **State follows position.** A stateful template inside a `...for` keeps its
  state by its index: when an item is inserted before it, the state stays at
  that index. There is no key syntax; `LazyList` keys items by their `id`.
- **The absent trap.** Comparisons and logic functions give absent when an
  operand is absent, so a check can silently pass; wrap checks in `orElse`
  ([language.md](language.md#functions)).
- **Catalogs don't follow new components.** A library registered again
  updates the components on screen, but a catalog keeps the components and
  schemas it had when it was made: a new component or property needs a new
  catalog and `MessageProcessor`.
- **Re-rendering is whole-component.** Each change expands the component's
  template again. Large templates (hundreds of fields or thousands of list
  items) can be slow on low-end devices.
- **Field labels are for assistive technology.** The `label` of `TextInput`,
  `Select` and `DatePicker` isn't drawn; templates show a `Text` above the
  field. `Select` shows its options as they are, so values double as labels.
- **Numbers on the web.** Under dart2js, integers are exact only up to 2⁵³.

## The upcoming Node API change (a2ui#4484)

[a2ui-project/a2ui#4484](https://github.com/a2ui-project/a2ui/issues/4484)
is the Node API proposal: whether Craft templates should build on A2UI's
Catalog and Node APIs. It also proposed the fire-time event arguments
(`event.<parts>`) that this preview already implements. Its main change
would have Craft render through A2UI's own `ComponentNode` and
`ComponentImplementation` APIs, instead of the separate adapter it has today
(`CraftView`, `PrimitiveWidget`, `PrimitiveArguments`). The building blocks
would become component implementations in a catalog that agents don't see,
and every A2UI renderer (Flutter, Angular, React, Lit, SwiftUI) could render
templates with its existing adapters. The discussion is open; this preview
ships the current design.

**For hosts**, it would change the Flutter-side API:

- Registering the building blocks (`craftBuildingBlocks()`,
  `PrimitiveWidgetLibrary`) and making a catalog (`templateCatalog`'s
  `primitives` argument) would change shape.
- Custom building blocks written against `PrimitiveWidget` and
  `PrimitiveArguments` would be rewritten as A2UI component implementations.
- `CraftView`, for rendering a template outside an A2UI surface, would be
  replaced.

Parsing, decoding, the `TemplateRegistry`, limits and error types are
framework-independent and aren't part of the proposal.

**For template authors**, little would change: the language, the building
blocks' names and arguments, the binary format and the schemas that agents
see would stay as they are, so templates written for this preview, and the
agent's messages, are expected to keep working.
