# Getting started with Craft in Flutter

Craft lets you write UI components ahead of time, as templates in a small
declarative language, and offer them to an agent as A2UI catalog components.
The agent uses them with regular A2UI messages; your app renders them with
native Flutter widgets.

This guide adds Craft to a Flutter app that renders A2UI surfaces with
[`a2ui_flutter`](https://pub.dev/packages/a2ui_flutter). It takes about
fifteen minutes. The [example app](../examples/flutter_app/) does the same
with three realistic screens.

> **Experimental.** Craft is a developer preview: the language, the formats
> and the APIs will change, and Flutter is the only platform so far. See
> [status.md](status.md) before you depend on it.

## 1. Add the packages

Craft isn't published to pub.dev yet. Depend on its packages from this
repository with git dependencies, next to the A2UI packages:

```yaml
environment:
  sdk: ^3.13.0
  flutter: '>=3.47.0'

dependencies:
  flutter:
    sdk: flutter
  a2ui_core: ^0.8.0
  a2ui_flutter: ^0.4.0
  material_ui: ^1.11.1
  a2ui_craft:
    git:
      url: https://github.com/a2ui-project/labs.git
      ref: <commit>
      path: craft/packages/a2ui_craft
  a2ui_craft_flutter:
    git:
      url: https://github.com/a2ui-project/labs.git
      ref: <commit>
      path: craft/packages/a2ui_craft_flutter
  a2ui_craft_building_blocks:
    git:
      url: https://github.com/a2ui-project/labs.git
      ref: <commit>
      path: craft/packages/a2ui_craft_building_blocks
  a2ui_craft_renderer_flutter:
    git:
      url: https://github.com/a2ui-project/labs.git
      ref: <commit>
      path: craft/packages/a2ui_craft_renderer_flutter
```

Replace every `<commit>` with the same **full 40-character hash** of a commit
on the repository's `main` branch. A branch name such as `main`, or a short
hash, doesn't resolve: the Craft packages depend on each other by path, so pub
resolves those dependencies at the exact commit it checked out, and a
dependency of your app that names a branch counts as a different source.
List all four packages, even those you don't import, so that they come from
the same commit. The example app's tests resolve this snippet against the
repository on every change.

| Package                       | What you use it for                                                                     |
| ----------------------------- | --------------------------------------------------------------------------------------- |
| `a2ui_craft`                  | Parsing and decoding template libraries, the `TemplateRegistry`, limits and errors      |
| `a2ui_craft_flutter`          | `PrimitiveWidgetLibrary`, the type of the widgets that templates draw with              |
| `a2ui_craft_building_blocks`  | `craftBuildingBlocks()`: the 19 core blocks (`Row`, `Text`, `Button`, `TextInput`, ...) |
| `a2ui_craft_renderer_flutter` | `templateCatalog()`: a template library as an A2UI catalog for `a2ui_flutter`           |

The building blocks are Material widgets from `package:material_ui`; step 4
says how to set up the app around them.

## 2. Write a first template

A template library is a text file. Save this one as
`assets/templates/greetings.craft` in your app. It offers one component,
`Greeting`:

```craft
import core;

export widget Greeting { waves: 0 } = Column(gap: 8, children: [
  Text(text: concat(a: "Hello, ", b: concat(a: args.name, b: "!")), variant: "title"),
  TextInput(label: "Name", value: args.name, onChanged: args.setName),
  Row(gap: 8, crossAxisAlignment: "center", children: [
    Button(child: Text(text: "Wave"), onPressed: [set state.waves = add(a: state.waves, b: 1), args.onWave]),
    Text(text: concat(a: state.waves, b: " waves")),
  ]),
]);
```

- `import core;` makes the building blocks available by their bare names.
- `export` makes `Greeting` a component of the catalog. Declarations without
  it are private helpers.
- `args.name` and `args.onWave` are what the agent passes. `{ waves: 0 }` is
  local state, which `set state.waves = ...` changes.
- `args.setName` is supplied by A2UI when the agent binds `name` to its data
  model: typing writes the new text there.
- `label: "Name"` is shown above the field and names it for assistive
  technology.

The app reads the file from its assets, so list the folder in
`pubspec.yaml` (with the agent's messages of step 4, which let you try the
app without an agent):

```yaml
flutter:
  assets:
    - assets/templates/
    - assets/agent/
```

[language.md](language.md) describes the whole language.

## 3. Register the building blocks and the library

The code of steps 3 and 4 makes up `lib/main.dart`, starting with these
imports:

```dart main.dart
import 'dart:convert';

import 'package:a2ui_core/a2ui_core.dart';
import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:a2ui_craft_building_blocks/a2ui_craft_building_blocks.dart';
import 'package:a2ui_craft_flutter/a2ui_craft_flutter.dart';
import 'package:a2ui_craft_renderer_flutter/a2ui_craft_renderer_flutter.dart';
import 'package:a2ui_flutter/a2ui_flutter.dart';
import 'package:a2ui_flutter/basic_catalog.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
```

A `TemplateRegistry` holds the libraries that templates use. Register the
building blocks under `core` and your library under a name of its own, then
make an A2UI catalog of the library's components. `greetingsSource` is the
text of `greetings.craft`, which `main` in step 4 loads from the assets:

```dart main.dart
const LibraryName greetings = LibraryName(<String>['greetings']);

MessageProcessor<ComponentImplementation> createProcessor(
  String greetingsSource,
) {
  final PrimitiveWidgetLibrary blocks = craftBuildingBlocks();
  final TemplateRegistry registry = TemplateRegistry()
    ..setPrimitiveLibrary(coreLibrary, blocks)
    ..setTemplateLibrary(greetings, parseLibraryFile(greetingsSource));

  final CatalogImplementation catalog = templateCatalog(
    id: 'https://example.com/greetings/catalog.json',
    registry: registry,
    library: greetings,
    primitives: <LibraryName, PrimitiveWidgetLibrary>{coreLibrary: blocks},
    functions: basicCatalog().functions.values.toList(),
    onError: (String componentId, Object error) =>
        debugPrint('Template $componentId failed: $error'),
  );

  return MessageProcessor<ComponentImplementation>(
    catalogs: <CatalogImplementation>[catalog, basicCatalog()],
  );
}
```

- Register the libraries before you make the catalog: its components and
  their schemas are those the registry offers when `templateCatalog` runs. A
  catalog that would have no components (made too early, or for a library
  name that isn't registered) fails an assertion in debug builds and is
  reported to `FlutterError.onError`; pass `onEmpty` to handle it yourself.
- `functions` are the functions that the agent's dynamic values and `@checks`
  on these components may call; here, those of A2UI's basic catalog.
- The basic catalog sits next to the template catalog, so a surface can mix
  both (with `@catalogId` on each component from the other catalog).

`templateCatalog` derives each component's JSON schema from how the template
uses its arguments. The agent sees this for `Greeting`:

```json
{
  "type": "object",
  "allOf": [
    {
      "type": "object",
      "properties": {
        "component": {"const": "Greeting"},
        "name": {"$ref": "common_types.json#/$defs/DynamicString"},
        "onWave": {"$ref": "common_types.json#/$defs/Action"}
      },
      "required": ["component"]
    }
  ]
}
```

`name` is a string because the template passes it to `TextInput`'s `value`,
and `onWave` an action because it is in `onPressed`. `setName` is no
property: A2UI's two-way binding supplies it.

## 4. Render the agent's surface

The agent creates a surface with your catalog and sends components, as with
any A2UI catalog. To try the app without an agent, save these messages as
`assets/agent/greeting.json`:

```json
[
  {
    "version": "1.0",
    "createSurface": {
      "surfaceId": "greeting",
      "catalogId": "https://example.com/greetings/catalog.json",
      "dataModel": {"user": {"name": "Ada"}}
    }
  },
  {
    "version": "1.0",
    "updateComponents": {
      "surfaceId": "greeting",
      "components": [
        {
          "id": "root",
          "component": "Greeting",
          "name": {"@path": "/user/name"},
          "onWave": {
            "event": {
              "name": "wave",
              "context": {"to": {"@path": "/user/name"}}
            }
          }
        }
      ]
    }
  }
]
```

The rest of `lib/main.dart` gives the messages to the processor, sends the
actions that the surface raises back to the agent, and renders the surface:

```dart main.dart
Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final MessageProcessor<ComponentImplementation> processor = createProcessor(
    await rootBundle.loadString('assets/templates/greetings.craft'),
  );
  processor.processMessages(await messagesFromAgent());
  processor.model.onAction.subscribe(sendToAgent);
  runApp(greetingApp(processor));
}

Widget greetingApp(MessageProcessor<ComponentImplementation> processor) =>
    MaterialApp(
      home: Scaffold(
        body: A2uiSurface(surface: processor.model.getSurface('greeting')!),
      ),
    );

/// Stands in for your connection to the agent.
Future<List<Map<String, Object?>>> messagesFromAgent() async {
  final String json = await rootBundle.loadString('assets/agent/greeting.json');
  return (jsonDecode(json) as List<Object?>).cast<Map<String, Object?>>();
}

void sendToAgent(A2uiRendererAction action) =>
    debugPrint('To the agent: ${action.name} ${jsonEncode(action.context)}');
```

The card says "Hello, Ada!". Typing in the field writes `/user/name`, and the
greeting follows. Each tap on Wave counts in the template's local state and
raises the agent's `wave` action, with `{"to": "Ada"}` as its context.

**Use `material_ui`'s `MaterialApp`.** The building blocks are widgets of
`package:material_ui`, and its text fields, selects and date pickers look up
`material_ui`'s localizations, which its `MaterialApp` provides. Under the
`MaterialApp` of `package:flutter/material.dart` (deprecated in recent
Flutter versions in favor of `material_ui`) they fail with "No
MaterialLocalizations found". An app that keeps Flutter's `MaterialApp` adds
`material_ui`'s localizations to it:

```dart mixed.dart
import 'package:flutter/material.dart';
import 'package:material_ui/material_ui.dart' as mui;

Widget appWithFlutterMaterial(Widget home) => MaterialApp(
  localizationsDelegates: const <LocalizationsDelegate<Object?>>[
    mui.DefaultMaterialLocalizations.delegate,
    DefaultMaterialLocalizations.delegate,
    DefaultWidgetsLocalizations.delegate,
  ],
  home: home,
);
```

## 5. Ship templates with the app, or download them

**As assets**, as above. To load a library yourself, keep source positions
with a `sourceIdentifier`, so that errors point at the line of the template
that failed:

```dart
Future<RemoteWidgetLibrary> loadLibrary(String asset) async => parseLibraryFile(
  await rootBundle.loadString(asset),
  sourceIdentifier: asset,
);
```

**As binary blobs.** A server can compile a library when it publishes it, so
that mistakes in the source are caught there, and send the bytes. Compile
with `encodeLibraryBlob`:

```dart
final Uint8List bytes = encodeLibraryBlob(parseLibraryFile(greetingsSource));
```

and decode what you downloaded, under the registry's limits:

```dart
registry.setTemplateLibrary(
  greetings,
  decodeLibraryBlob(bytes, limits: registry.limits),
);
```

Registering a library again replaces it: components on screen render the new
version, and templates of that library start from their initial state. A new
component, or a component with new properties, needs a new catalog, and with
it a new `MessageProcessor`.

## 6. Handle errors and limits

Templates are untrusted input: a template can never crash your app or run
forever, but it can fail to load or to render.

**Loading** throws. A text source with a mistake throws a `ParserException`
with the position, and a corrupt or truncated blob a `BlobFormatException`
with the byte offset. A library beyond the limits fails in the parser or the
decoder with one of those, naming the limit (`limit`), or, when it was
parsed under larger limits than the registry's, in the registry with a
`CraftLimitException`:

```dart
try {
  registry.setTemplateLibrary(
    greetings,
    parseLibraryFile(source, sourceIdentifier: 'greetings.craft'),
  );
} on ParserException catch (e) {
  debugPrint('greetings.craft:${e.line}:${e.column}: ${e.message}');
} on CraftLimitException catch (e) {
  debugPrint('greetings.craft is beyond the ${e.limit.name} limit');
}
```

```dart
try {
  registry.setTemplateLibrary(
    greetings,
    decodeLibraryBlob(bytes, limits: registry.limits),
  );
} on BlobFormatException catch (e) {
  debugPrint('Bad library blob: ${e.kind.name} at byte ${e.offset}');
}
```

A failed registration leaves the registry as it was, so the previous version
keeps working.

**Rendering** doesn't throw. A part of a template that fails (an unknown
widget, a function given a widget, a value beyond the limits) renders as an
error placeholder in its place, and the rest of the surface renders as usual.
The catalog's `onError` receives the error with the component's id: an
`ExpansionError` names the template and, with source positions, the line;
a `FireError` reports a handler that failed when tapped. `templateCatalog`'s
`errorBuilder` replaces the placeholder. Errors don't reach the agent.

**Limits** bound what a library and an expansion may cost: the size of a
source, the length of a string, the number of declarations, the nesting
depth, the number of nodes, the evaluation steps of one expansion, and the
text it gives the building blocks to lay out. The
defaults are generous (100,000 steps and nodes); a host can lower them for a
slower device:

```dart
final TemplateRegistry registry = TemplateRegistry(
  limits: CraftLimits(maxSteps: 20000, maxNodes: 20000),
);
```

The text limits bound what the building blocks lay out: `maxTextLength`
(8,192 UTF-16 code units) for one string, and `maxTextUnits` (200,000) for
all the text of one expansion. A host that shows less text can lower them,
and one that shows long documents can raise them:

```dart
final TemplateRegistry registry = TemplateRegistry(
  limits: CraftLimits(maxTextLength: 2000, maxTextUnits: 50000),
);
```

An expansion that runs out of steps renders one placeholder for the whole
component and reports `stepsExceeded`; one that has too much text reports
`textExceeded`, and a string longer than `maxTextLength` makes its block a
placeholder with `textTooLong`. A `TextInput` never accepts more than
`maxTextLength`. The
[`craft_limits`](../blueprints/features/craft_limits.blueprint.md) blueprint
has the exact rules.

## 7. Test your templates

Nothing checks a template until it renders: a misspelled widget renders as a
placeholder, and a building block ignores an argument it doesn't take. Test
each library like the example does in
[`templates_test.dart`](../examples/flutter_app/test/templates_test.dart):
parse it, register it with the building blocks, check that every name
resolves and every argument is one the block takes, and render each
component in a widget test with the messages your agent sends.
[Craft Studio](../studio/)'s `craft-studio check` runs such checks, and more,
on a directory of libraries.

## Next steps

- [language.md](language.md): the template language.
- [The example app](../examples/flutter_app/): a flight status card, a
  settings page and a form with cross-field rules, with tests.
- [status.md](status.md): what the preview has and what's coming.
- [`craft_building_blocks`](../blueprints/features/craft_building_blocks.blueprint.md):
  every building block, its arguments and its events.
