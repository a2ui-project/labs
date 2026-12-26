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

// Exported templates that call each other in a cycle: deriving the catalog
// takes time in proportion to the library (`craft_a2ui_integration`).
import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:test/test.dart';

import 'redteam_support.dart';

void main() {
  // 999 templates and the call cycle make the most declarations a library
  // may have.
  for (final int n in <int>[18, 26, 999]) {
    test('deriving the catalog of $n templates with a call cycle', () {
      final StringBuffer source = StringBuffer('import core;\n');
      for (int i = 0; i < n; i += 1) {
        source.writeln(
          'export widget T$i = Column(children: '
          '[T${i + 1}(a: args.a), T${i + 1}(b: args.b), '
          'T${(i * 7 + 3) % n}(c: [args.c])]);',
        );
      }
      source.writeln('export widget T$n = Column(children: [T0(a: 1)]);');
      final TemplateRegistry registry = within(
        1000,
        () => registryOf('$source'),
      );
      within(500, () => templateCatalogSchemas(registry, mainLibrary));
    }, timeout: const Timeout(Duration(minutes: 5)));
  }
}
