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

import 'package:a2ui_craft/a2ui_craft.dart' show WidthClass;

/// A frame width that the renders and the preview offer.
class FrameSize {
  const FrameSize(this.id, this.width);

  /// A frame of exactly [width] logical pixels, such as a device's.
  FrameSize.custom(this.width) : id = '$width';

  /// A named size (`compact`, ...) or a width in pixels (`412`); null when
  /// [id] is neither.
  static FrameSize? parse(String id) {
    for (final FrameSize f in frameSizes) {
      if (f.id == id) return f;
    }
    final int? px = int.tryParse(id);
    return px != null && px >= 120 && px <= 4096 ? FrameSize.custom(px) : null;
  }

  /// The CLI's and the file names' id, such as `compact`.
  final String id;

  /// The width of the frame, in logical pixels.
  final int width;

  /// The width class templates see in this frame (`media.width`).
  WidthClass get widthClass => WidthClass.of(width.toDouble());
}

/// The named frame sizes, narrowest first: one per width class up to
/// `expanded`.
const List<FrameSize> frameSizes = <FrameSize>[
  FrameSize('compact', 380),
  FrameSize('medium', 680),
  FrameSize('expanded', 960),
];

/// The theme modes, by id.
const List<String> themeModes = <String>['light', 'dark'];

/// One render: a sample state at a frame size in a theme mode.
class Cell {
  const Cell(this.state, this.size, this.mode, {this.stateSlug});

  final String state;

  /// The state's part of [id], when not `slug(state)`.
  final String? stateSlug;
  final FrameSize size;

  /// One of [themeModes].
  final String mode;

  /// A file-name-safe id, such as `notes-open__compact__dark`.
  String get id => '${stateSlug ?? slug(state)}__${size.id}__$mode';

  Map<String, Object?> toJson() => <String, Object?>{
    'id': id,
    'state': state,
    'size': size.id,
    'width': size.width,
    'mode': mode,
  };
}

/// Which cells to render. A null list means all (custom widths only when
/// asked for).
class CellFilter {
  const CellFilter({this.states, this.sizes, this.modes});

  /// Reads comma-separated CLI values. Throws a [FormatException] for an
  /// unknown size or mode.
  factory CellFilter.parse({String? states, String? sizes, String? modes}) {
    List<String>? split(String? v) => v == null || v.trim().isEmpty
        ? null
        : <String>[
            for (final String s in v.split(','))
              if (s.trim().isNotEmpty) s.trim(),
          ];
    final List<FrameSize>? frames = split(sizes)
        ?.map(
          (String s) =>
              FrameSize.parse(s) ??
              (throw FormatException(
                'Unknown size "$s": expected '
                '${frameSizes.map((FrameSize f) => f.id).join(', ')}, or a '
                'width in pixels such as 412.',
              )),
        )
        .toList();
    final List<String>? modeIds = split(modes);
    for (final String m in modeIds ?? const <String>[]) {
      if (!themeModes.contains(m)) {
        throw FormatException(
          'Unknown mode "$m": expected ${themeModes.join(', ')}.',
        );
      }
    }
    return CellFilter(states: split(states), sizes: frames, modes: modeIds);
  }

  /// State names, or their slugs (`on-time` for "on time").
  final List<String>? states;
  final List<FrameSize>? sizes;
  final List<String>? modes;

  /// The cells of [allStates], by state, then mode, then size. States whose
  /// slugs collide get distinct ids (`on-time`, `on-time-2`). Throws a
  /// [FormatException] when a state asked for doesn't exist.
  List<Cell> cells(Iterable<String> allStates) {
    bool matches(String wanted, String state) =>
        wanted == state || wanted == slug(state);
    for (final String s in states ?? const <String>[]) {
      if (!allStates.any((String state) => matches(s, state))) {
        throw FormatException(
          'Unknown state "$s": the project has ${allStates.join(', ')}.',
        );
      }
    }
    final Map<String, int> seen = <String, int>{};
    final Map<String, String> slugs = <String, String>{
      for (final String state in allStates)
        state: switch (seen[slug(state)] = (seen[slug(state)] ?? 0) + 1) {
          1 => slug(state),
          final int n => '${slug(state)}-$n',
        },
    };
    return <Cell>[
      for (final String state in allStates)
        if (states == null || states!.any((String s) => matches(s, state)))
          for (final String mode in modes ?? themeModes)
            for (final FrameSize size in sizes ?? frameSizes)
              Cell(state, size, mode, stateSlug: slugs[state]),
    ];
  }
}

/// [s] as a file name: lower case letters, digits and dashes.
String slug(String s) {
  final String slug = s
      .toLowerCase()
      .replaceAll(RegExp('[^a-z0-9]+'), '-')
      .replaceAll(RegExp(r'^-+|-+$'), '');
  return slug.isEmpty ? 'state' : slug;
}
