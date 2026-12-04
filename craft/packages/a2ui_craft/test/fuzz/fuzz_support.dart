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

// What the fuzz tests share: how many iterations they run, the primitives
// their templates call, and plain values (ints, strings, lists and maps),
// which they generate, write as source, measure and compare.
//
// Presubmit runs a fixed number of iterations from fixed seeds. For a long
// run, set CRAFT_FUZZ_ITERATIONS (iterations of each test) and
// CRAFT_FUZZ_SEED (the first seed), for example:
//   CRAFT_FUZZ_ITERATIONS=200000 CRAFT_FUZZ_SEED=1000000 dart test test/fuzz

import 'dart:convert';
import 'dart:math';

import 'package:a2ui_craft/a2ui_craft.dart';

import '../conformance/harness_io.dart';

/// The iterations of a fuzz test: [presubmit], or CRAFT_FUZZ_ITERATIONS.
int fuzzIterations(int presubmit) =>
    int.tryParse(environment('CRAFT_FUZZ_ITERATIONS') ?? '') ?? presubmit;

/// The first seed of a fuzz test: 0, or CRAFT_FUZZ_SEED.
final int fuzzSeed = int.tryParse(environment('CRAFT_FUZZ_SEED') ?? '') ?? 0;

/// Compiled to JavaScript, every number is a double.
const bool jsNumbers = identical(1, 1.0);

/// Compiled to JavaScript or WebAssembly, tests run several times slower.
const bool onTheWeb = jsNumbers || bool.fromEnvironment('dart.tool.dart2wasm');

/// Whether the canonical form [canonical] has the same numbers once encoded
/// and decoded: on JavaScript, integers beyond 2^53 are not exact (see
/// "Numbers on the web" in the codebase blueprint).
bool exactNumbers(Object? canonical) => switch (canonical) {
  _ when !jsNumbers => true,
  final num value => value.abs() < 9007199254740992,
  List<Object?>() => canonical.every(exactNumbers),
  Map<String, Object?>() => canonical.values.every(exactNumbers),
  _ => true,
};

/// The wall time one operation of a fuzz test may take, generously above
/// what the work allowed by its limits takes, so that only unbounded work
/// (a hang, or work that grows with a length or a count in the input)
/// fails it.
Duration operationBound(int milliseconds) =>
    Duration(milliseconds: onTheWeb ? milliseconds * 5 : milliseconds);

const LibraryName mainLibrary = LibraryName(<String>['main']);
const LibraryName coreLibrary = LibraryName(<String>['core']);

/// Primitives that take any arguments.
class FuzzPrimitives extends PrimitiveLibrary {
  const FuzzPrimitives();

  static const List<String> names = <String>['Column', 'Row', 'Button', 'Text'];

  @override
  Iterable<String> get widgetNames => names;

  @override
  Map<String, Map<String, Object?>> get widgetMeta =>
      <String, Map<String, Object?>>{
        for (final String name in names) name: const <String, Object?>{},
      };
}

/// A registry with [FuzzPrimitives] as `core` and [library] as `main`.
TemplateRegistry fuzzRegistry(
  RemoteWidgetLibrary library, {
  CraftLimits? limits,
}) => TemplateRegistry(limits: limits)
  ..setPrimitiveLibrary(coreLibrary, const FuzzPrimitives())
  ..setTemplateLibrary(mainLibrary, library);

/// The nodes of a value: one, plus those of a list's or map's elements.
int nodesOf(Object value) => switch (value) {
  List<Object>() => value.fold(1, (int n, Object e) => n + nodesOf(e)),
  Map<String, Object>() => value.values.fold(
    1,
    (int n, Object e) => n + nodesOf(e),
  ),
  _ => 1,
};

/// The depth of a value: 1, or one more than its deepest element.
int depthOf(Object value) => switch (value) {
  List<Object>() => 1 + value.fold(0, (int d, Object e) => max(d, depthOf(e))),
  Map<String, Object>() =>
    1 + value.values.fold(0, (int d, Object e) => max(d, depthOf(e))),
  _ => 1,
};

/// A random value at most [depth] deep, with lists and maps of up to [width]
/// elements.
Object randomValue(Random random, int depth, {int width = 4}) {
  if (depth <= 1 || random.nextInt(3) == 0) {
    return random.nextInt(5) == 0 ? 's${random.nextInt(3)}' : random.nextInt(3);
  }
  final int length = random.nextInt(width + 1);
  if (random.nextBool()) {
    return <Object>[
      for (int i = 0; i < length; i += 1)
        randomValue(random, depth - 1, width: width),
    ];
  }
  return <String, Object>{
    for (int i = 0; i < length; i += 1)
      'k$i': randomValue(random, depth - 1, width: width),
  };
}

/// [value] written in the text format.
String sourceOf(Object value) => switch (value) {
  List<Object>() => '[${value.map(sourceOf).join(', ')}]',
  Map<String, Object>() =>
    '{${value.entries.map((MapEntry<String, Object> e) => '${e.key}: ${sourceOf(e.value)}').join(', ')}}',
  String() => jsonEncode(value),
  _ => '$value',
};

/// The canonical JSON form of [value], with map keys sorted, so that values
/// that differ only in the order of map entries compare equal, and with
/// NaN and the infinities, which JSON has no numbers for, as strings.
String canonical(Object? value) => jsonEncode(_sorted(canonicalValue(value)));

Object? _sorted(Object? value) => switch (value) {
  List<Object?>() => value.map(_sorted).toList(),
  Map<String, Object?>() => <String, Object?>{
    for (final String key in value.keys.toList()..sort())
      key: _sorted(value[key]),
  },
  double() when !value.isFinite => '$value',
  _ => value,
};

int _step(int h, int c) {
  h = (h + c) & 0xffffffff;
  h = (h + (h << 10)) & 0xffffffff;
  return h ^ (h >> 6);
}

/// 2^[levels] names of 1 + 4·[levels] characters that share one hash in
/// the Dart VM's String.hashCode (unseeded Jenkins one-at-a-time): blocks of
/// four characters that reach the same internal state, chained. Elsewhere
/// they are merely names of equal length.
List<String> equalHashNames(int levels) {
  const String alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  int state = _step(0, 0x6B); // k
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
