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

// Positions and instance keys whose names have equal lengths: their keys
// hash every name in full, so the runtime's maps of instances and positions
// stay hash maps rather than becoming lists.
import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:test/test.dart';

import 'redteam_support.dart';

String entries(int n) => <String>[
  for (int i = 0; i < n; i += 1) 'k${i.toString().padLeft(6, '0')}: S()',
].join(', ');

void main() {
  test('stateful templates under map keys of equal length', () {
    final CraftRuntime runtime = runtimeOf('''
import core;
widget S {n: 0} = Text(text: "x");
widget Root = Column(m: {${entries(16000)}});
''');
    final Expansion first = within(1000, runtime.expand);
    expect(first.errors, isEmpty);
    within(1000, runtime.expand);
  }, timeout: const Timeout(Duration(minutes: 5)));

  test('frames under map keys of equal length, after a tap', () {
    final CraftRuntime runtime = runtimeOf('''
import core;
widget S = Text(text: "x");
widget Root {f: true} = Column(
  b: Button(onPressed: set state.f = false),
  m: {k: switch state.f {true: S(), default: "no"}, ${entries(16000)}},
);
''');
    final Expansion first = runtime.expand();
    expect(first.errors, isEmpty);
    runtime.fire(handlersIn(first.root).single);
    expect(within(1000, runtime.expand).errors, isEmpty);
  }, timeout: const Timeout(Duration(minutes: 5)));
}
