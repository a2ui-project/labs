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

import 'dart:collection';
import 'dart:math';
import 'dart:typed_data';

// Template content chooses names (argument names, map keys, case keys), and
// some runtimes hash strings with an unseeded function: names chosen to
// share one hash would turn every map of them into a list, so that a load,
// an expansion or a tap does quadratic work (see the `craft_limits`
// blueprint, requirement 10). A name is hashed here with a key chosen at
// random for each process, once, when it enters a [NameMap]; copies and
// paths carry that hash along instead of hashing the name again.

final int _k0 = _seed();
final int _k1 = _seed();

int _seed() {
  try {
    return Random.secure().nextInt(0x40000000);
  } on Object {
    // No secure source here (some JavaScript hosts): the default generator
    // is seeded unpredictably too, which is all that keeps an author from
    // choosing names that collide.
    return Random().nextInt(0x40000000);
  }
}

int _rotl(int x, int b) => ((x << b) & 0xFFFFFFFF) | (x >>> (32 - b));

/// The keyed hash of [name]: HalfSipHash-1-3 of its UTF-16 code units, two
/// to a word, with this process's key. 32-bit arithmetic only, so that it
/// gives the same results compiled to JavaScript.
int nameHash(String name) {
  int v0 = _k0;
  int v1 = _k1;
  int v2 = 0x6c796765 ^ _k0;
  int v3 = 0x74656462 ^ _k1;
  void round() {
    v0 = (v0 + v1) & 0xFFFFFFFF;
    v1 = _rotl(v1, 5) ^ v0;
    v0 = _rotl(v0, 16);
    v2 = (v2 + v3) & 0xFFFFFFFF;
    v3 = _rotl(v3, 8) ^ v2;
    v0 = (v0 + v3) & 0xFFFFFFFF;
    v3 = _rotl(v3, 7) ^ v0;
    v2 = (v2 + v1) & 0xFFFFFFFF;
    v1 = _rotl(v1, 13) ^ v2;
    v2 = _rotl(v2, 16);
  }

  void absorb(int m) {
    v3 ^= m;
    round();
    v0 ^= m;
  }

  final int n = name.length;
  int i = 0;
  for (; i + 1 < n; i += 2) {
    absorb(name.codeUnitAt(i) | (name.codeUnitAt(i + 1) << 16));
  }
  absorb((i < n ? name.codeUnitAt(i) : 0) | ((n & 0xFFFF) << 16) | 0);
  absorb(n >>> 16);
  v2 ^= 0xFF;
  round();
  round();
  round();
  return (v1 ^ v3) & 0x3FFFFFFF;
}

/// The hash a [NameMap] uses for [key]: [nameHash] for a string, otherwise
/// its own hash code (numbers, booleans, null and nodes of a library, none
/// of which template content can make collide).
int keyHash(Object? key) => key is String ? nameHash(key) : key.hashCode;

/// A map in insertion order, like a map literal, that hashes its keys with
/// [keyHash] when they are added and keeps the hashes, so that copying and
/// merging it hashes nothing again. Frozen maps are unmodifiable.
final class NameMap<K, V> extends MapBase<K, V> {
  /// An empty map.
  NameMap();

  /// A copy of [other], keeping its hashes when it is a [NameMap].
  NameMap.of(Map<K, V> other) {
    addAll(other);
  }

  /// [other] with each value replaced by [convert] of it, keeping the
  /// hashes of a [NameMap].
  static NameMap<K, W> mapped<K, V, W>(Map<K, V> other, W Function(V) convert) {
    final NameMap<K, W> result = NameMap<K, W>();
    if (other is NameMap<K, V>) {
      for (int i = 0; i < other._keys.length; i += 1) {
        result.putWithHash(
          other._keys[i],
          other._hashes[i],
          convert(other._values[i]),
        );
      }
    } else {
      other.forEach((K k, V v) => result[k] = convert(v));
    }
    return result;
  }

  /// [maps] merged in order, later ones winning, as `{...a, ...b}` does.
  factory NameMap.merged(Iterable<Map<K, V>> maps) {
    final NameMap<K, V> result = NameMap<K, V>();
    for (final Map<K, V> map in maps) {
      result.addAll(map);
    }
    return result;
  }

  final List<K> _keys = <K>[];
  final List<V> _values = <V>[];
  final List<int> _hashes = <int>[];

  /// Slot index + 1 for each hash bucket, or 0; built beyond [_scan] keys.
  Int32List? _index;
  bool _frozen = false;

  static const int _scan = 8;

  /// Makes it unmodifiable; returns it.
  NameMap<K, V> freeze() {
    _frozen = true;
    return this;
  }

  void _checkMutable() {
    if (_frozen) throw UnsupportedError('Cannot modify an unmodifiable map');
  }

  /// The hash of the [i]th key.
  int hashAt(int i) => _hashes[i];

  /// The index of [key], whose [keyHash] is [hash], or -1.
  int indexOf(Object? key, int hash) => _find(key, hash);

  int _find(Object? key, int hash) {
    final Int32List? index = _index;
    if (index == null) {
      for (int i = 0; i < _keys.length; i += 1) {
        if (_hashes[i] == hash && _keys[i] == key) return i;
      }
      return -1;
    }
    final int mask = index.length - 1;
    for (int b = hash & mask; ; b = (b + 1) & mask) {
      final int slot = index[b];
      if (slot == 0) return -1;
      if (_hashes[slot - 1] == hash && _keys[slot - 1] == key) return slot - 1;
    }
  }

  void _indexSlot(int slot) {
    final Int32List index = _index!;
    final int mask = index.length - 1;
    int b = _hashes[slot] & mask;
    while (index[b] != 0) {
      b = (b + 1) & mask;
    }
    index[b] = slot + 1;
  }

  void _reindex() {
    if (_keys.length <= _scan) {
      _index = null;
      return;
    }
    int size = 16;
    while (size < _keys.length * 2) {
      size *= 2;
    }
    _index = Int32List(size);
    for (int i = 0; i < _keys.length; i += 1) {
      _indexSlot(i);
    }
  }

  /// Sets [key], whose [keyHash] is [hash], to [value].
  void putWithHash(K key, int hash, V value) {
    _checkMutable();
    final int i = _find(key, hash);
    if (i >= 0) {
      _values[i] = value;
      return;
    }
    _keys.add(key);
    _values.add(value);
    _hashes.add(hash);
    final Int32List? index = _index;
    if (index == null) {
      if (_keys.length > _scan) _reindex();
    } else if (_keys.length * 2 > index.length) {
      _reindex();
    } else {
      _indexSlot(_keys.length - 1);
    }
  }

  /// The value of [key], whose [keyHash] is [hash], or null.
  V? getWithHash(Object? key, int hash) {
    final int i = _find(key, hash);
    return i < 0 ? null : _values[i];
  }

  @override
  V? operator [](Object? key) {
    final int i = _find(key, keyHash(key));
    return i < 0 ? null : _values[i];
  }

  @override
  void operator []=(K key, V value) => putWithHash(key, keyHash(key), value);

  @override
  bool containsKey(Object? key) => _find(key, keyHash(key)) >= 0;

  @override
  void addAll(Map<K, V> other) {
    if (other is NameMap<K, V>) {
      for (int i = 0; i < other._keys.length; i += 1) {
        putWithHash(other._keys[i], other._hashes[i], other._values[i]);
      }
    } else {
      other.forEach((K k, V v) => this[k] = v);
    }
  }

  @override
  V? remove(Object? key) {
    _checkMutable();
    final int i = _find(key, keyHash(key));
    if (i < 0) return null;
    _keys.removeAt(i);
    _hashes.removeAt(i);
    final V value = _values.removeAt(i);
    _reindex();
    return value;
  }

  @override
  void clear() {
    _checkMutable();
    _keys.clear();
    _values.clear();
    _hashes.clear();
    _index = null;
  }

  @override
  int get length => _keys.length;

  @override
  bool get isEmpty => _keys.isEmpty;

  @override
  bool get isNotEmpty => _keys.isNotEmpty;

  @override
  Iterable<K> get keys => UnmodifiableListView<K>(_keys);

  @override
  Iterable<V> get values => UnmodifiableListView<V>(_values);

  @override
  Iterable<MapEntry<K, V>> get entries sync* {
    for (int i = 0; i < _keys.length; i += 1) {
      yield MapEntry<K, V>(_keys[i], _values[i]);
    }
  }

  @override
  void forEach(void Function(K key, V value) action) {
    for (int i = 0; i < _keys.length; i += 1) {
      action(_keys[i], _values[i]);
    }
  }
}

/// Calls [action] with each key of [map], its value and its [keyHash], in
/// order, hashing nothing again when [map] is a [NameMap].
void eachWithHash<K, V>(
  Map<K, V> map,
  void Function(K key, V value, int hash) action,
) {
  if (map is NameMap<K, V>) {
    for (int i = 0; i < map._keys.length; i += 1) {
      action(map._keys[i], map._values[i], map._hashes[i]);
    }
  } else {
    map.forEach((K k, V v) => action(k, v, keyHash(k)));
  }
}

/// Whether [test] holds for every key of [map], its value and its [keyHash],
/// stopping at the first that fails and hashing nothing again when [map] is
/// a [NameMap].
bool everyWithHash<K, V>(
  Map<K, V> map,
  bool Function(K key, V value, int hash) test,
) {
  if (map is NameMap<K, V>) {
    for (int i = 0; i < map._keys.length; i += 1) {
      if (!test(map._keys[i], map._values[i], map._hashes[i])) return false;
    }
    return true;
  }
  return map.entries.every(
    (MapEntry<K, V> e) => test(e.key, e.value, keyHash(e.key)),
  );
}

/// Whether [map] has [key], whose [keyHash] is [hash].
bool containsWithHash(Map<Object?, Object?> map, Object? key, int hash) =>
    map is NameMap<Object?, Object?>
    ? map.indexOf(key, hash) >= 0
    : map.containsKey(key);

/// [map]'s value for [key], whose [keyHash] is [hash].
V? lookupWithHash<V>(Map<Object?, V> map, Object? key, int hash) =>
    map is NameMap<Object?, V> ? map.getWithHash(key, hash) : map[key];

/// A path of an expansion (names and indexes) that keeps the [keyHash] of
/// each part, so that keys of positions, instances, builders and reported
/// errors hash no name again. It is unmodifiable.
final class NamePath extends ListBase<Object> {
  NamePath(this._parts, this.hashes);

  /// [path] with its hashes: itself, or with them computed once.
  factory NamePath.of(List<Object> path) => path is NamePath
      ? path
      : NamePath(List<Object>.of(path), <int>[
          for (final Object part in path) keyHash(part),
        ]);

  final List<Object> _parts;
  final List<int> hashes;

  NamePath child(Object part, int hash) =>
      NamePath(<Object>[..._parts, part], <int>[...hashes, hash]);

  @override
  int get length => _parts.length;

  @override
  set length(int value) => throw UnsupportedError('A path is unmodifiable');

  @override
  Object operator [](int index) => _parts[index];

  @override
  void operator []=(int index, Object value) =>
      throw UnsupportedError('A path is unmodifiable');
}

/// The [keyHash] of each of [parts], the parts of a reference of a library,
/// computed once.
List<int> partHashes(List<Object> parts) =>
    _partHashesOf[parts] ??= <int>[for (final Object p in parts) keyHash(p)];

final Expando<List<int>> _partHashesOf = Expando<List<int>>();

/// The [keyHash] of each part of [path]: those it keeps when it is a
/// [NamePath].
List<int> pathHashes(List<Object> path) => NamePath.of(path).hashes;
