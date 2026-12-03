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

// A template catalog made with no components is reported when it is made
// (craft_a2ui_integration requirement 1), not when an agent's message names
// a component it lacks.

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:a2ui_craft_flutter/a2ui_craft_flutter.dart';
import 'package:a2ui_craft_renderer_flutter/a2ui_craft_renderer_flutter.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

const String _id = 'https://example.com/catalog.json';
const LibraryName _main = LibraryName(<String>['main']);

final PrimitiveWidgetLibrary _core = PrimitiveWidgetLibrary(
  <String, PrimitiveWidget>{
    'Text': PrimitiveWidget(
      (BuildContext context, PrimitiveArguments args) => const SizedBox(),
      meta: const <String, Object?>{
        'args': <String, Object?>{'text': 'string'},
      },
    ),
  },
);

TemplateRegistry _registry([Map<LibraryName, String> libraries = const {}]) {
  final TemplateRegistry registry = TemplateRegistry()
    ..setPrimitiveLibrary(coreLibrary, _core);
  for (final MapEntry<LibraryName, String> l in libraries.entries) {
    registry.setTemplateLibrary(l.key, parseLibraryFile(l.value));
  }
  return registry;
}

/// What making the catalog for [library] reports to `onEmpty`, with the
/// catalog's components.
(EmptyTemplateCatalog?, List<String>) _make(
  TemplateRegistry registry, {
  LibraryName library = _main,
}) {
  EmptyTemplateCatalog? reported;
  final List<String> components = templateCatalog(
    id: _id,
    registry: registry,
    library: library,
    primitives: <LibraryName, PrimitiveWidgetLibrary>{coreLibrary: _core},
    onEmpty: (EmptyTemplateCatalog empty) {
      expect(reported, isNull, reason: 'reported once');
      reported = empty;
    },
  ).components.keys.toList();
  return (reported, components);
}

void main() {
  test('made before any template library is registered', () {
    final (EmptyTemplateCatalog? empty, List<String> components) = _make(
      _registry(),
    );
    expect(components, isEmpty);
    expect(empty!.reason, EmptyCatalogReason.noTemplateLibraries);
    expect(empty.catalogId, _id);
    expect(empty.library, _main);
    expect(empty.registered, isEmpty);
    expect(empty.message, contains(_id));
    expect(empty.message, contains('setTemplateLibrary'));
  });

  test('made for a name that is not a template library', () {
    final TemplateRegistry registry = _registry(<LibraryName, String>{
      _main: 'import core; export widget Card = Text(text: args.t);',
    });
    for (final LibraryName name in <LibraryName>[
      const LibraryName(<String>['mian']),
      coreLibrary,
    ]) {
      final (EmptyTemplateCatalog? empty, List<String> components) = _make(
        registry,
        library: name,
      );
      expect(components, isEmpty);
      expect(empty!.reason, EmptyCatalogReason.notATemplateLibrary);
      expect(empty.registered, <LibraryName>[_main]);
      expect(empty.message, contains('"$name" is not a registered template'));
      expect(empty.message, contains('"main"'));
    }
  });

  test('made for a library that exports nothing', () {
    final (EmptyTemplateCatalog? empty, _) = _make(
      _registry(<LibraryName, String>{
        _main: 'import core; widget Card = Text(text: args.t);',
      }),
    );
    expect(empty!.reason, EmptyCatalogReason.noExportedComponents);
    expect(empty.message, contains('export widget'));
  });

  test('made for a library none of whose components is available', () {
    final (EmptyTemplateCatalog? empty, _) = _make(
      _registry(<LibraryName, String>{
        _main: 'import core; import maps; export widget Card = Text();',
      }),
    );
    expect(empty!.reason, EmptyCatalogReason.noAvailableComponents);
    expect(empty.message, contains('availability'));
  });

  test('a catalog with components reports nothing', () {
    final (EmptyTemplateCatalog? empty, List<String> components) = _make(
      _registry(<LibraryName, String>{
        _main: 'import core; export widget Card = Text(text: args.t);',
      }),
    );
    expect(empty, isNull);
    expect(components, <String>['Card']);
  });

  test('without onEmpty: reported to FlutterError and an assertion fails', () {
    final List<FlutterErrorDetails> reported = <FlutterErrorDetails>[];
    final FlutterExceptionHandler? previous = FlutterError.onError;
    FlutterError.onError = reported.add;
    addTearDown(() => FlutterError.onError = previous);
    Object? thrown;
    try {
      templateCatalog(
        id: _id,
        registry: _registry(),
        library: _main,
        primitives: <LibraryName, PrimitiveWidgetLibrary>{coreLibrary: _core},
      );
    } on AssertionError catch (error) {
      thrown = error;
    }
    FlutterError.onError = previous;
    expect(reported, hasLength(1));
    final EmptyTemplateCatalog empty =
        reported.single.exception as EmptyTemplateCatalog;
    expect(empty.reason, EmptyCatalogReason.noTemplateLibraries);
    expect(reported.single.library, 'a2ui_craft_renderer_flutter');
    expect(thrown, isA<AssertionError>());
    expect((thrown! as AssertionError).message, empty.message);
  });
}
