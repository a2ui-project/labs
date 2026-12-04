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

// Deriving the catalog of a template with many action and value arguments
// takes time in proportion to them: setter names are built once.
import 'package:a2ui_craft/a2ui_craft.dart' hide coreLibrary;
import 'package:test/test.dart';

import 'redteam_support.dart';

void main() {
  test('12,000 action and 12,000 value arguments (390 KB)', () {
    const int n = 12000;
    final String actions = <String>[
      for (int i = 0; i < n; i += 1) 'call args.h$i {}',
    ].join(', ');
    final String values = <String>[
      for (int i = 0; i < n; i += 1) 'args.v$i',
    ].join(', ');
    final TemplateRegistry registry = registryOf(
      'import core;\nexport widget W = Column(a: [$actions], b: [$values]);\n',
    );
    final Map<String, Map<String, Object?>> schemas = within(
      1500,
      () => templateCatalogSchemas(registry, mainLibrary),
    );
    expect(schemas, hasLength(1));
  }, timeout: const Timeout(Duration(minutes: 5)));
}
