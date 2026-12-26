# a2ui_craft_building_blocks

The core building blocks of Craft as Flutter widgets: the primitives that
templates compose. Layout (`Row`, `Column`, `Stack`, `Box`, `ScrollView`,
`Grid`, `LazyList`), content (`Text`, `Image`, `Icon`, `Divider`) and controls
(`Button`, `TextInput`, `Checkbox`, `Switch`, `Radio`, `Slider`, `Select`,
`DatePicker`).

Experimental: the blocks, their arguments and this API will change.

What each block does (arguments, value formats, defaults, sizes in logical
pixels, events and accessibility) is specified in
[`craft_building_blocks.blueprint.md`](../../blueprints/features/craft_building_blocks.blueprint.md);
[`codebase.blueprint.md`](../../blueprints/codebases/dart/a2ui_craft_building_blocks/codebase.blueprint.md)
describes the package.

## Registering the blocks

`craftBuildingBlocks()` returns a `PrimitiveWidgetLibrary` whose primitives
carry metadata with the kind of each argument, so that the A2UI schemas of
templates are derived from how they use the blocks. Register it under `core`,
both in the `TemplateRegistry` and where the templates are rendered:

```dart
final PrimitiveWidgetLibrary blocks = craftBuildingBlocks();
final TemplateRegistry registry = TemplateRegistry()
  ..setPrimitiveLibrary(coreLibrary, blocks)
  ..setTemplateLibrary(
    const LibraryName(<String>['travel']),
    parseLibraryFile(source),
  );

// As A2UI catalog components (package:a2ui_craft_renderer_flutter):
final CatalogImplementation catalog = templateCatalog(
  id: 'https://example.com/travel/catalog.json',
  registry: registry,
  library: const LibraryName(<String>['travel']),
  primitives: <LibraryName, PrimitiveWidgetLibrary>{coreLibrary: blocks},
);

// Or directly (package:a2ui_craft_flutter):
CraftView(
  runtime: runtime,
  libraries: <LibraryName, PrimitiveWidgetLibrary>{coreLibrary: blocks},
);
```

The controls are Material widgets (from `package:material_ui`), so render
them under a `MaterialApp` (or a `Theme` and Material localizations);
`DatePicker` needs a `Navigator` for its dialog.

Each block is a plain function of its arguments (`buildingBlocks`), read
through the `BlockArgs` interface; `CraftBlockArgs` reads them from a Craft
expansion, and another adapter can implement `BlockArgs` to reuse the blocks.

```sh
flutter test
dart analyze --fatal-infos
```
