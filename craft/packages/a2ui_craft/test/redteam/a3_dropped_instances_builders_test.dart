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

// After an expansion, instances not seen are dropped unless they are under
// a builder: each is checked against the builders whose paths are its
// prefixes, not against every builder.
import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:test/test.dart';

import 'redteam_support.dart';

void main() {
  test('24,000 dropped instances against 24,000 builders', () {
    final CraftRuntime runtime = runtimeOf('''
import core;
widget S {n: 0} = Text(text: "x");
widget Root {f: true} = Column(
  b: Button(onPressed: set state.f = not(value: state.f)),
  children: switch state.f {
    true: [...for i in ${itemsOf(24000)}: S()],
    default: [...for i in ${itemsOf(24000)}: (x) => Text()],
  },
);
''');
    final Expansion first = runtime.expand();
    expect(first.errors, isEmpty);
    expect(first.states, hasLength(24001));
    runtime.fire(handlersIn(first.root).single);
    expect(within(1000, runtime.expand).errors, isEmpty);
  }, timeout: const Timeout(Duration(minutes: 5)));
}
