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

// Reusing frames after a tap compares the arguments they read; a template
// argument shared at each level (a DAG that doubles) must not be walked
// whole at each frame (`craft_runtime`, requirement 15).
import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:test/test.dart';

import 'redteam_support.dart';

String source(int k) {
  final StringBuffer out = StringBuffer('import core;\n')
    ..writeln(
      'widget Root {n: 0} = Column(children: [Button(onPressed: set state.n = '
      'add(a: state.n, b: 1)), T1(x: [1], n: state.n)]);',
    );
  for (int i = 1; i < k; i += 1) {
    out.writeln(
      'widget T$i = Column(children: [Text(text: args.x${'.0' * i}), '
      'Text(text: args.n), T${i + 1}(x: [args.x, args.x], n: args.n)]);',
    );
  }
  out.writeln('widget T$k = Text(text: args.n);');
  return out.toString();
}

void main() {
  test('re-expanding after a tap does not walk shared arguments', () {
    final CraftRuntime runtime = runtimeOf(source(28));
    final Expansion first = runtime.expand();
    expect(first.errors, isEmpty);
    expect(first.steps, lessThan(400));
    runtime.fire(handlersIn(first.root).single, const <String, Object?>{});
    final Expansion second = within(1000, runtime.expand);
    expect(second.errors, isEmpty);
  }, timeout: const Timeout(Duration(minutes: 5)));
}
