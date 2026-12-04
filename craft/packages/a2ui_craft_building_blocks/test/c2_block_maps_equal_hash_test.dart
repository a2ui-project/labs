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

// The building blocks still key plain Dart maps and sets by template
// strings, which the VM hashes with its unseeded String.hashCode: LazyList
// item ids (lazyListKeys: seen, and indexes) and every map that BlockArgs
// copies for a block (BlockArgs._value). Names chosen to share one hash
// make each build quadratic. Goes in a2ui_craft_building_blocks/test/.
@TestOn('vm')
library;

import 'package:flutter_test/flutter_test.dart';

import 'harness.dart';
import 'time_bound.dart';

int _step(int h, int c) {
  h = (h + c) & 0xffffffff;
  h = (h + (h << 10)) & 0xffffffff;
  return h ^ (h >> 6);
}

/// 2^[levels] names that share one VM String.hashCode (see the engine's
/// test/fuzz/fuzz_support.dart equalHashNames).
List<String> equalHashNames(int levels) {
  const String alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  int state = _step(0, 0x6B);
  List<String> names = <String>['k'];
  for (int l = 0; l < levels; l += 1) {
    final Map<int, String> seen = <int, String>{};
    List<String>? pair;
    for (int i = 0; pair == null; i += 1) {
      final List<int> block = <int>[
        for (int j = 0, n = i; j < 4; j += 1, n ~/= alphabet.length)
          alphabet.codeUnitAt(n % alphabet.length),
      ];
      final int s = block.fold(state, _step);
      final String text = String.fromCharCodes(block);
      if (seen[s] case final String other) {
        pair = <String>[other, text];
        state = s;
      }
      seen[s] = text;
    }
    names = <String>[for (final String n in names) ...pair.map((p) => n + p)];
  }
  return names;
}

void main() {
  final List<String> names = equalHashNames(14).take(12000).toList();

  testWidgets('a LazyList of 12,000 items whose ids share one hash', (
    WidgetTester tester,
  ) async {
    final String items =
        '[${names.map((String k) => '{id: "$k"}').join(', ')}]';
    final Stopwatch watch = Stopwatch()..start();
    final Rendered r = await render(
      tester,
      'widget root = LazyList(items: $items, builder: (x) => Text(text: "a"));',
    );
    expect(watch.elapsed, lessThan(timeBound(2000)), reason: 'first render');
    watch.reset();
    r.runtime.refresh();
    await tester.pump();
    expect(watch.elapsed, lessThan(timeBound(290)), reason: 'rebuild');
  });

  testWidgets('a Box argument map of 12,000 keys that share one hash', (
    WidgetTester tester,
  ) async {
    final String map = '{${names.map((String k) => '$k: 1').join(', ')}}';
    final Stopwatch watch = Stopwatch()..start();
    await render(
      tester,
      'widget root = let m = $map in Box(padding: m, margin: m, border: m);',
    );
    expect(watch.elapsed, lessThan(timeBound(2000)));
  });
}
