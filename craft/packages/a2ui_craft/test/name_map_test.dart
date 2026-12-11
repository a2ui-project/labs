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

import 'package:a2ui_craft/src/name_map.dart';
import 'package:test/test.dart';

import 'fuzz/fuzz_support.dart' show equalHashNames;

void main() {
  test('a name map keeps insertion order, as a map literal does', () {
    final Map<String, int> expected = <String, int>{};
    final NameMap<String, int> map = NameMap<String, int>();
    for (int i = 0; i < 100; i += 1) {
      final String key = 'k${(i * 37) % 50}';
      expected[key] = i;
      map[key] = i;
    }
    expect(map.keys.toList(), expected.keys.toList());
    expect(map.values.toList(), expected.values.toList());
    expect(map.length, expected.length);
    expect(map['k3'], expected['k3']);
    expect(map['absent'], isNull);
    expect(map.remove('k3'), expected.remove('k3'));
    expect(map.keys.toList(), expected.keys.toList());
    expect(map['k4'], expected['k4']);
  });

  test('copies and merges keep the hashes and the order', () {
    final NameMap<String, int> a = NameMap<String, int>()
      ..['x'] = 1
      ..['y'] = 2;
    final NameMap<String, int> b = NameMap<String, int>()
      ..['y'] = 3
      ..['z'] = 4;
    final NameMap<String, int> merged = NameMap<String, int>.merged(
      <Map<String, int>>[a, b],
    );
    expect(merged, <String, int>{'x': 1, 'y': 3, 'z': 4});
    expect(merged.keys.toList(), <String>['x', 'y', 'z']);
    for (int i = 0; i < merged.length; i += 1) {
      expect(merged.hashAt(i), nameHash(merged.keys.elementAt(i)));
    }
  });

  test('a frozen name map is unmodifiable', () {
    final NameMap<String, int> map = NameMap<String, int>()..['a'] = 1;
    map.freeze();
    expect(() => map['b'] = 2, throwsUnsupportedError);
    expect(() => map.remove('a'), throwsUnsupportedError);
    expect(map['a'], 1);
  });

  test('names that share one VM hash spread over the keyed hash', () {
    final List<String> names = equalHashNames(10);
    final Set<int> hashes = <int>{for (final String n in names) nameHash(n)};
    // 1,024 names: a few collisions at most in 30 bits.
    expect(hashes.length, greaterThan(names.length - 4));
    final NameMap<String, int> map = NameMap<String, int>();
    for (int i = 0; i < names.length; i += 1) {
      map[names[i]] = i;
    }
    for (int i = 0; i < names.length; i += 1) {
      expect(map[names[i]], i);
    }
  });

  test('numbers keep map equality: 1 and 1.0 are one key', () {
    final NameMap<Object?, int> map = NameMap<Object?, int>()
      ..[1] = 1
      ..[1.0] = 2
      ..[null] = 3;
    expect(map.length, 2);
    expect(map[1], 2);
    expect(map[null], 3);
  });

  test('hashed lookups agree on name maps and plain maps', () {
    final Map<String, int> plain = <String, int>{'a': 1, 'b': 2};
    final NameMap<String, int> named = NameMap<String, int>.of(plain);
    for (final Map<String, int> map in <Map<String, int>>[plain, named]) {
      expect(containsWithHash(map, 'a', keyHash('a')), isTrue);
      expect(containsWithHash(map, 'c', keyHash('c')), isFalse);
      final List<String> seen = <String>[];
      expect(
        everyWithHash(map, (String k, int v, int hash) {
          seen.add(k);
          return hash == keyHash(k) && v < 2;
        }),
        isFalse,
      );
      expect(seen, <String>['a', 'b']);
      expect(everyWithHash(map, (String k, int v, int hash) => v > 0), isTrue);
    }
  });
}
