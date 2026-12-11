---
codebase_path: packages/a2ui_craft_building_blocks
associated_module: craft_engine
module_blueprint_commit: null
implemented_features:
  craft_building_blocks: null
local_development:
  test_command: 'flutter test'
  lint_command: 'dart analyze --fatal-infos'
  format_command: '../../../scripts/fix_format.sh'
---

# **Flutter Building Blocks Codebase Blueprint**

## **Architecture & Ecosystem Map**

The core building blocks as Flutter widgets (`a2ui_craft_building_blocks`), implementing `craft_building_blocks` as primitives of the Flutter adapter (`a2ui_craft_flutter`).

- **Library**: `lib/src/library.dart`. `buildingBlocks` maps each block's name to its build function and the kinds of its arguments; `craftBuildingBlocks()` makes the `PrimitiveWidgetLibrary` of them, with the metadata `{args: kinds}`.
- **Arguments**: `lib/src/block_args.dart`. A build function is `Widget Function(BuildContext, BlockArgs)`: it reads values (Craft values with everything that is no value as null), children, handlers (null when not runnable) and builders, and reports problems with its arguments (`reportError`, which the Flutter adapter turns into a `PrimitiveArgumentError` for `CraftView.onError`), through the `BlockArgs` interface, never through the Craft expansion, so another adapter (an A2UI component's properties) can implement `BlockArgs` and reuse the functions unchanged. `CraftBlockArgs` implements it over `PrimitiveArguments`.
- **Value formats**: `lib/src/values.dart` decodes lengths, sizes, insets (four sides as `EdgeInsetsDirectional`), colors, names, counts, dates and display text, null meaning "take the default". Alignments are `AlignmentDirectional`s, so start and end follow the ambient `Directionality`.
- **Sizing**: `lib/src/layout.dart`. `SizedBlock` is the one render object for hug, fill (with a natural size where the parent sets no maximum), fixed sizes (laid out at that size whatever the constraints, reporting the nearest allowed size to the parent, the content at the start edge) and the min and max clamps; every block that has a size uses it. A growing Box's `SizedBlock` (`growing`) finds, through the Box's own wrappers, the `BlockFlex` that gives it a share, and fills that share along its main axis instead of a fixed size. `GridLayout` lays out the auto-fit grid, columns from the start edge.
- **Row and Column**: `lib/src/flex.dart`. `BlockFlex` is a flex layout of its own rather than Flutter's `Flex`, whose flexible children share the space left equally whatever their width. Each child has a `FlexRole` in its parent data, set by the blocks with `FlexItem` (`rowWidth` marks a fixed width): `shrink` (the default, so host widgets and error placeholders shrink too; it takes effect only in a horizontal `BlockFlex`), `fixed`, or `grow` with its flex and clamps (margin included). Shrinking children are measured by their max intrinsic width; shrinking with minimums and growing with clamps both use `_resolve`, CSS's freeze-and-redistribute loop for flexible lengths. Layout, dry layout and the intrinsic sizes share one allocation (`_allocate`). A right-to-left `Directionality` runs a Row from the right and puts a Column's children at the right.
- All of these answer intrinsic size queries, which `IntrinsicWidth`/`IntrinsicHeight` (used for a stretching `Row` or `Column` whose cross size is not given by its parent) need.
- **Blocks**: one file per block, in `lib/src/blocks/layout/` (`Row` and `Column` on `BlockFlex` inside a `SizedBlock`, `Stack`, `Box`, `ScrollView` on `SingleChildScrollView`, `Grid`, `LazyList` on `ListView.builder` with each item under a `ValueKey` of its key and `findChildIndexCallback`), `lib/src/blocks/content/` (`Text`, `Image` on `Image.network`, `Icon` with the glyph table of `lib/src/icons.dart`, `Divider`) and `lib/src/blocks/control/` (Material controls configured to the specified sizes: `FilledButton`, `FilledButton.tonal`, `OutlinedButton`, `TextButton`, `TextField`, `Checkbox`, `Switch`, `Radio` in a single-member `RadioGroup`, toggles followed by their label in a `Row` with a `GestureDetector`, `Slider` with a semantic formatter that announces its value, `DropdownButton` in an `InputDecorator`, and an `InkWell` field that opens `showDatePicker`, so that it is focusable and activates with the keyboard and assistive technology). Fields have a minimum height, so they grow with the text scale. A control without a `Material` ancestor gets a transparent one. Each file holds its block's own helpers; what several blocks share is in `blocks/shared.dart`, `layout/flex_block.dart` (`Row` and `Column`), `control/control.dart` (the `Material` ancestor and the name), `control/field.dart` (the fields' footprint and style) and `control/toggle.dart` (the toggles' footprint and label).

## **Local Technical Decisions & Overrides**

- **Flutter's defaults are not passed through**: Flutter lays out differently from the blueprint in several places (a `Column` centers across, `SizedBox(width: double.infinity)` fails without a maximum, `Flex` shares the space left equally among flexible children, a `TextField` without a maximum width fails). The blocks configure Flutter to the blueprint's rules, or lay out themselves (`SizedBlock`, `BlockFlex`, `GridLayout`), so that a CSS implementation can follow the same rules.
- **Material controls from `material_ui`**: Flutter's own `material.dart` is deprecated on the current stable channel, and the controls are taken from the `material_ui` package; their colors are the host theme's.
- **Builder keys**: a `LazyList` item's key is both the key its builder output is expanded for (so template state follows it in the runtime) and the Flutter key of its widget (so element state, such as a text field's, follows it too).
- **Numbers on the web**: under dart2js an integral double is an `int`, so integer-only arguments (`flex`, `level`, `steps`, `maxLines`, integer LazyList ids) also accept `2.0` there, and a Slider's integer rule sees `0.0` as an integer, as the engine's codebase blueprint says for values in general.
- **Tests use the test font**: widget tests run with Flutter's test font, whose glyphs are one font size wide, so text sizes are exact.

## **Validation & Execution Recipes**

- **Test execution**: `flutter test` runs the widget tests: `metadata_test.dart` (the blocks and kinds against the blueprint's table, icon names against its list, derived schemas), `values_test.dart` (value formats), `layout_test.dart` (the sizing rules and `Row`'s shrinking across blocks, in logical pixels, left to right and right to left), and in `test/blocks/`, mirroring `lib/src/blocks/`, one test file per block (sizes and positions, events and their arguments, disabled without a handler, semantics, labels), `layout/lazy_list_test.dart` (only visible items built, counted offstage too, keys and their reports, state following ids), `content/image_loading_test.dart` (the placeholder while a picture loads, with an HTTP client that never answers), `control/toggle_test.dart` (what the toggles share), `control/control_test.dart` (keyboard focus order and scaled text), `control/field_test.dart` (the fields' visible labels) and `template_catalog_test.dart` (a flight card and a settings form through `templateCatalog` on an A2UI surface). No golden images.
- **Web tests**: `flutter test --platform chrome --wasm` runs the same tests compiled with dart2wasm in Chrome, except the two that read the blueprint from disk; CI runs it. Value decoders test a value's type before matching string constants, because dart2wasm 3.14 traps when a string constant is matched against a number.
- **Static analysis**: `dart analyze --fatal-infos`.
- **Formatting**: `scripts/fix_format.sh` from the repository root, as CI checks it (it formats Dart with a fixed language version, unlike `dart format .` in the package).
