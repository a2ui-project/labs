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

// Names that share one hash in the VM's unseeded String.hashCode (blocks of
// 4 characters that reach the same internal state, chained): the engine's
// maps of names hash them with a key chosen at random for each process, so
// a template cannot make its positions, instances, builders or map
// literals collide. (VM only: the names collide in the VM's hash.)
@TestOn('vm')
library;

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:test/test.dart';

import '../fuzz/fuzz_support.dart' show equalHashNames;
import 'redteam_support.dart';

void main() {
  final List<String> names = equalHashNames(14).take(13000).toList();
  test('the names collide', () {
    expect(names.map((String n) => n.hashCode).toSet(), hasLength(1));
  });

  test('13,000 stateful templates under keys of one hash', () {
    final CraftRuntime runtime = runtimeOf('''
import core;
widget S {n: 0} = Text(text: "x");
widget Root = Column(m: {${names.map((String k) => '$k: S()').join(', ')}});
''');
    expect(within(1000, runtime.expand).errors, isEmpty);
  }, timeout: const Timeout(Duration(minutes: 5)));

  test('13,000 builders under keys of one hash', () {
    final CraftRuntime runtime = runtimeOf('''
import core;
widget Root = Column(m: {${names.map((String k) => '$k: (x) => Text()').join(', ')}});
''');
    expect(within(1000, runtime.expand).errors, isEmpty);
  }, timeout: const Timeout(Duration(minutes: 5)));

  test('registering 13,000 string values of one hash', () {
    // The registry's check reads each string once, without keeping strings
    // in a map that hashes them by their characters.
    final String source =
        'import core;\nwidget Root = Column(c: [${names.map((String k) => '"$k"').join(', ')}]);\n';
    within(1000, () => registryOf(source));
  }, timeout: const Timeout(Duration(minutes: 5)));

  test('parsing and registering 13,000 map keys of one hash', () {
    final String source =
        'import core;\nwidget Root = Column(m: {${names.map((String k) => '$k: 1').join(', ')}});\n';
    within(1000, () => registryOf(source));
  }, timeout: const Timeout(Duration(minutes: 5)));
}
