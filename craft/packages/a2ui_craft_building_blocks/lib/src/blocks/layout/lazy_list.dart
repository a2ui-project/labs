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

// `LazyList` (see the `craft_building_blocks` blueprint, requirement 6).

import 'package:a2ui_craft/names.dart';
// Flutter 3.47 doesn't export ScrollCacheExtent from widgets.dart; later
// versions do.
// ignore: unnecessary_import
import 'package:flutter/rendering.dart' show ScrollCacheExtent;
import 'package:flutter/widgets.dart';

import '../../block_args.dart';
import '../../flex.dart';
import '../../layout.dart';
import '../../values.dart';
import '../shared.dart';

/// The least extent of a LazyList item along its axis, so that items of no
/// extent still fill the viewport and the items built stay bounded.
const double _minItemExtent = 1;

/// The extent, in pixels, built beyond each edge of the view.
const double _cacheExtent = 250;

/// Builds `LazyList`.
Widget buildLazyList(BuildContext context, BlockArgs args) {
  final List<Object?> items = switch (args['items']) {
    final List<Object?> list => list,
    _ => const <Object?>[],
  };
  final Widget Function(Object key, Object? item)? builder = args.builder(
    'builder',
  );
  final (List<Object> keys, String? problem) = lazyListKeys(items);
  if (problem != null) args.reportError(problem);
  // Ids that a template chooses: hashed as names (see NameMap).
  final NameMap<Object, int> indexes = NameMap<Object, int>();
  for (int i = 0; i < keys.length; i++) {
    indexes[keys[i]] = i;
  }
  final double gap = decodeLength(args['gap']) ?? 0;
  final Axis direction = decodeName(args['direction'], axes) ?? Axis.vertical;
  // A lazy list doesn't build all its items, so it can't hug them: it fills.
  Extent bounded(Object? raw) => switch (decodeExtent(raw)) {
    final Fixed fixed => fixed,
    _ => const Fill(),
  };
  final Extent width = bounded(args['width']);
  return rowWidth(
    width,
    SizedBlock(
      width: width,
      height: bounded(args['height']),
      natural: const Size(fallbackExtent, fallbackExtent),
      child: builder == null
          ? null
          : ListView.builder(
              // Not the framework default, which newer Flutter versions make
              // a fraction of the viewport.
              scrollCacheExtent: const ScrollCacheExtent.pixels(_cacheExtent),
              scrollDirection: direction,
              itemCount: items.length,
              findChildIndexCallback: (Key key) => switch (key) {
                _ItemKey(:final Object id, :final int hash) =>
                  indexes.getWithHash(id, hash),
                _ => null,
              },
              itemBuilder: (BuildContext context, int index) => Padding(
                key: _ItemKey(keys[index], indexes.hashAt(index)),
                padding: index == 0
                    ? EdgeInsets.zero
                    : switch (direction) {
                        Axis.horizontal => EdgeInsetsDirectional.only(
                          start: gap,
                        ),
                        Axis.vertical => EdgeInsets.only(top: gap),
                      },
                child: ConstrainedBox(
                  constraints: switch (direction) {
                    Axis.horizontal => const BoxConstraints(
                      minWidth: _minItemExtent,
                    ),
                    Axis.vertical => const BoxConstraints(
                      minHeight: _minItemExtent,
                    ),
                  },
                  child: builder(keys[index], items[index]),
                ),
              ),
            ),
    ),
  );
}

/// The keys of a LazyList's [items]: their `id` entries when every item is a
/// map whose `id` is a string or an integer and no two are equal, otherwise
/// their indexes, with the problem to report when some item has an id but
/// they can't be used.
(List<Object>, String?) lazyListKeys(List<Object?> items) {
  final List<Object?> ids = <Object?>[
    for (final Object? item in items)
      switch (item) {
        {'id': final Object id} when id is String || id is int => id,
        _ => null,
      },
  ];
  final List<Object> indexes = <Object>[
    for (int i = 0; i < items.length; i++) i,
  ];
  if (ids.every((Object? id) => id == null)) return (indexes, null);
  final int missing = ids.indexOf(null);
  if (missing >= 0) {
    return (
      indexes,
      'LazyList item $missing has no string or integer id, so items are '
          'keyed by index',
    );
  }
  final NameMap<Object?, bool> seen = NameMap<Object?, bool>();
  for (final Object? id in ids) {
    final int before = seen.length;
    seen[id] = true;
    if (seen.length == before) {
      return (
        indexes,
        'LazyList items repeat the id ${displayText(id)}, so items are keyed '
            'by index',
      );
    }
  }
  return (ids.cast<Object>(), null);
}

/// The key of a LazyList item: its id, with the hash it has as a name (see
/// NameMap), so that ids a template chooses cannot make keys collide.
final class _ItemKey extends LocalKey {
  const _ItemKey(this.id, this.hash);

  final Object id;
  final int hash;

  @override
  bool operator ==(Object other) =>
      other is _ItemKey && other.hash == hash && other.id == id;

  @override
  int get hashCode => hash;
}
