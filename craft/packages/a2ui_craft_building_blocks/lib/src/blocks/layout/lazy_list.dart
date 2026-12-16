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

import 'package:flutter/widgets.dart';

import '../../block_args.dart';
import '../../flex.dart';
import '../../layout.dart';
import '../../values.dart';
import '../shared.dart';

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
  final Map<Object, int> indexes = <Object, int>{
    for (int i = 0; i < keys.length; i++) keys[i]: i,
  };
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
              scrollDirection: direction,
              itemCount: items.length,
              findChildIndexCallback: (Key key) => switch (key) {
                ValueKey<Object>(:final Object value) => indexes[value],
                _ => null,
              },
              itemBuilder: (BuildContext context, int index) {
                final Widget item = builder(keys[index], items[index]);
                final Key key = ValueKey<Object>(keys[index]);
                if (index == 0 || gap == 0) {
                  return KeyedSubtree(key: key, child: item);
                }
                return Padding(
                  key: key,
                  padding: switch (direction) {
                    Axis.horizontal => EdgeInsetsDirectional.only(start: gap),
                    Axis.vertical => EdgeInsets.only(top: gap),
                  },
                  child: item,
                );
              },
            ),
    ),
  );
}

/// The keys of a LazyList's [items]: their `id` entries when every item is a
/// map whose `id` is a string or an integer and no two are equal, otherwise
/// their indexes, with the problem to report when some item has an id but
/// they can't be used.
(List<Object>, String?) lazyListKeys(List<Object?> items) {
  final int length = items.length;
  List<Object>? ids;
  Set<Object>? seen;
  int? firstMissing;
  Object? firstDup;
  for (int i = 0; i < length; i++) {
    final Object? id = switch (items[i]) {
      {'id': final Object value} when value is String || value is int => value,
      _ => null,
    };
    if (id == null) {
      firstMissing ??= i;
      if (ids != null) {
        return (
          List<Object>.generate(length, (int j) => j, growable: false),
          'LazyList item $i has no string or integer id, so items are '
              'keyed by index',
        );
      }
      continue;
    }
    if (firstMissing != null) {
      return (
        List<Object>.generate(length, (int j) => j, growable: false),
        'LazyList item $firstMissing has no string or integer id, so items are '
            'keyed by index',
      );
    }
    ids ??= <Object>[];
    seen ??= <Object>{};
    if (!seen.add(id)) {
      firstDup ??= id;
    } else if (firstDup == null) {
      ids.add(id);
    }
  }
  if (firstDup != null) {
    return (
      List<Object>.generate(length, (int j) => j, growable: false),
      'LazyList items repeat the id ${displayText(firstDup)}, so items are '
          'keyed by index',
    );
  }
  if (ids == null) {
    return (
      List<Object>.generate(length, (int j) => j, growable: false),
      null,
    );
  }
  return (ids, null);
}
