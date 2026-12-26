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

// Paths of 15 names of 64,000 characters: keys of positions and instances
// combine hashes computed once per name, so on JavaScript and Wasm, where
// strings do not cache their hash, no key reads its path's characters.
import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:test/test.dart';

import 'redteam_support.dart';

String source(int n, {required bool stateful}) {
  String inner = '[...for i in ${itemsOf(n)}: S()]';
  for (int l = 0; l < 15; l += 1) {
    inner = 'Column(${String.fromCharCode(0x61 + l) * 64000}: $inner)';
  }
  return '''
import core;
widget S ${stateful ? '{n: 0} ' : ''}= Text(text: "x");
widget Root {f: 0} = Column(
  b: Button(onPressed: set state.f = add(a: state.f, b: 1)),
  t: Text(text: state.f),
  c: $inner,
);
''';
}

void main() {
  test('2,000 stateful instances under 15 long names', () {
    final CraftRuntime runtime = runtimeOf(source(2000, stateful: true));
    expect(within(1000, runtime.expand).errors, isEmpty);
  }, timeout: const Timeout(Duration(minutes: 10)));

  test('2,000 frames under 15 long names, after a tap', () {
    final CraftRuntime runtime = runtimeOf(source(2000, stateful: false));
    final Expansion first = runtime.expand();
    expect(first.errors, isEmpty);
    runtime.fire(handlersIn(first.root).single);
    expect(within(1000, runtime.expand).errors, isEmpty);
  }, timeout: const Timeout(Duration(minutes: 10)));
}
