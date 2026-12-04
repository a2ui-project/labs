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

// TemplateArgs.from (and the renderer's props map) key plain Dart maps by
// the template's argument names: when the agent supplies a value for each
// of 12,000 properties whose names share one VM hash, building the
// arguments of one component node is quadratic, at each update of it.
@TestOn('vm')
library;

import 'package:a2ui_craft/a2ui_craft.dart' hide coreLibrary;
import 'package:test/test.dart';

import '../fuzz/fuzz_support.dart' show equalHashNames;
import 'redteam_support.dart';

void main() {
  test('TemplateArgs.from over 12,000 properties of one hash', () {
    final List<String> names = equalHashNames(14).take(12000).toList();
    final TemplateRegistry registry = registryOf(
      'import core;\nexport widget W = Column(c: [${names.map((String n) => 'args.$n').join(', ')}]);\n',
    );
    final TemplateInterface interface = templateInterfaces(
      registry,
      mainLibrary,
    )['W']!;
    final Map<String, Object?> props = <String, Object?>{
      for (final String n in names) n: const BoundValue(1),
    };
    within(1000, () => TemplateArgs.from(interface, props));
  }, timeout: const Timeout(Duration(minutes: 5)));
}
