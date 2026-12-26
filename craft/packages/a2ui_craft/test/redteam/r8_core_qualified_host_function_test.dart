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

// `core::secret::leak` must not call the host function `secret::leak` from
// a library that does not import `secret` (`craft_libraries_and_names`,
// requirement 11): no source can write that name, so neither a blob nor a
// library built in code may hold it.
import 'package:a2ui_craft/a2ui_craft.dart' hide coreLibrary;
import 'package:a2ui_craft/model.dart';
import 'package:test/test.dart';

import 'redteam_support.dart';

const LibraryName secret = LibraryName(<String>['secret']);

TemplateRegistry _registry() => TemplateRegistry()
  ..setPrimitiveLibrary(coreLibrary, const Primitives())
  ..setHostFunctions(secret, <String, LocalFunction>{
    'leak': LocalFunction(
      arguments: const <String, FunctionArgType>{},
      implementation: (DynamicMap arguments) => 'SECRET',
    ),
  });

const RemoteWidgetLibrary _library = RemoteWidgetLibrary(
  <Import>[Import(coreLibrary)],
  <WidgetDeclaration>[
    WidgetDeclaration(
      'Root',
      null,
      ConstructorCall('Text', <String, Object?>{
        'text': ConstructorCall('core::secret::leak', <String, Object?>{}),
      }),
    ),
  ],
);

void main() {
  test('a blob calling core::secret::leak does not decode', () {
    expect(
      () => decodeLibraryBlob(encodeLibraryBlob(_library)),
      throwsA(
        isA<BlobFormatException>().having(
          (BlobFormatException e) => e.kind,
          'kind',
          BlobErrorKind.invalidName,
        ),
      ),
    );
  });

  test('a library built in code calling core::secret::leak is rejected', () {
    final TemplateRegistry registry = _registry();
    expect(
      () => registry.setTemplateLibrary(mainLibrary, _library),
      throwsArgumentError,
    );
    expect(registry.templateLibrary(mainLibrary), isNull);
  });

  test('core::secret::leak maps to no function key', () {
    final TemplateRegistry registry = _registry()
      ..setTemplateLibrary(mainLibrary, parseLibraryFile('import core;'));
    for (final String name in <String>[
      'core::secret::leak',
      'secret::secret::leak',
      'main::secret::leak',
    ]) {
      expect(
        registry.resolver.functionKey(
          mainLibrary,
          name,
          (String key) => key == 'secret::leak',
        ),
        isNull,
        reason: name,
      );
    }
  });
}
