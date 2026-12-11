// Copyright 2024 Google LLC
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     https://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import 'package:a2ui_core/a2ui_core.dart';
import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:a2ui_craft_building_blocks/a2ui_craft_building_blocks.dart';
import 'package:a2ui_craft_flutter/a2ui_craft_flutter.dart';
import 'package:a2ui_craft_renderer_flutter/a2ui_craft_renderer_flutter.dart';
import 'package:a2ui_flutter/a2ui_flutter.dart';
import 'package:a2ui_flutter/basic_catalog.dart';
import 'package:flutter/services.dart';

const LibraryName uiLibrary = LibraryName(<String>['ui']);
const LibraryName travelLibrary = LibraryName(<String>['travel']);
const LibraryName settingsLibrary = LibraryName(<String>['settings']);
const LibraryName formsLibrary = LibraryName(<String>['forms']);

/// The ids of the catalogs the agent names in `createSurface`, by library.
final Map<LibraryName, String> catalogIds = <LibraryName, String>{
  travelLibrary: 'https://example.com/craft/travel/catalog.json',
  settingsLibrary: 'https://example.com/craft/settings/catalog.json',
  formsLibrary: 'https://example.com/craft/forms/catalog.json',
};

/// Gives the compiled bytes of a template library, as a server would.
typedef DownloadLibrary = Future<Uint8List> Function(LibraryName library);

/// The libraries that the app registers, with where each one comes from:
/// the text sources in the assets, or bytes downloaded at startup.
final Map<LibraryName, String> assetLibraries = <LibraryName, String>{
  uiLibrary: 'assets/templates/ui.craft',
  travelLibrary: 'assets/templates/travel.craft',
  settingsLibrary: 'assets/templates/settings.craft',
};
const List<LibraryName> downloadedLibraries = <LibraryName>[formsLibrary];

/// Everything the app needs to render Craft templates on A2UI surfaces: the
/// registry with the building blocks and the template libraries, a template
/// catalog for each library the agent uses, and the message processor that
/// the agent's messages go to.
class CraftHost {
  /// Makes the catalogs and the message processor over [registry], whose
  /// libraries must be registered already: a catalog's components are those
  /// the registry offers when the catalog is made.
  CraftHost(this.registry, this.blocks, {this.onError}) {
    catalogs = <CatalogImplementation>[
      for (final MapEntry<LibraryName, String> c in catalogIds.entries)
        catalogFor(c.key, c.value),
      basicCatalog(),
    ];
    processor = MessageProcessor<ComponentImplementation>(
      catalogs: catalogs,
      validationConfig: ValidationConfig.strict,
    );
  }

  /// Registers the building blocks and the libraries, from [bundle] and
  /// [download], and makes a host over them.
  ///
  /// Throws what parsing, decoding or registering a library throws.
  static Future<CraftHost> load({
    required AssetBundle bundle,
    required DownloadLibrary download,
    TemplateErrorCallback? onError,
  }) async {
    final PrimitiveWidgetLibrary blocks = craftBuildingBlocks();
    final TemplateRegistry registry = TemplateRegistry(limits: limits)
      ..setPrimitiveLibrary(coreLibrary, blocks);
    for (final MapEntry<LibraryName, String> asset in assetLibraries.entries) {
      final String source = await bundle.loadString(asset.value);
      registry.setTemplateLibrary(
        asset.key,
        parseLibraryFile(source, sourceIdentifier: asset.value, limits: limits),
      );
    }
    for (final LibraryName name in downloadedLibraries) {
      final Uint8List bytes = await download(name);
      registry.setTemplateLibrary(
        name,
        decodeLibraryBlob(bytes, limits: limits),
      );
    }
    return CraftHost(registry, blocks, onError: onError);
  }

  /// The limits of every library and expansion: the defaults, except for a
  /// smaller source size, since these libraries are a few kilobytes.
  static final CraftLimits limits = CraftLimits(maxSourceBytes: 64 * 1024);

  final TemplateRegistry registry;
  final PrimitiveWidgetLibrary blocks;
  final TemplateErrorCallback? onError;
  late final List<CatalogImplementation> catalogs;
  late final MessageProcessor<ComponentImplementation> processor;

  CatalogImplementation catalogFor(LibraryName library, String id) =>
      templateCatalog(
        id: id,
        registry: registry,
        library: library,
        primitives: <LibraryName, PrimitiveWidgetLibrary>{coreLibrary: blocks},
        functions: basicCatalog().functions.values.toList(),
        onError: onError,
      );

  void dispose() => processor.model.dispose();
}
