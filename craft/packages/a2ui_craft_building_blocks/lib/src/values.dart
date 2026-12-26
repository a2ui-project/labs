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

// The value formats of the building blocks' arguments (see the
// `craft_building_blocks` blueprint, requirement 2). A value that does not
// match its format decodes to null, and the block uses its default.

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:flutter/painting.dart';

/// How a block is sized along one axis.
sealed class Extent {
  const Extent();
}

/// Sized by its content.
final class Hug extends Extent {
  /// Sizes by content.
  const Hug();
}

/// As large as the parent allows; by content (or a block's natural size)
/// where the parent sets no maximum.
final class Fill extends Extent {
  /// Fills.
  const Fill();
}

/// An exact size in logical pixels.
final class Fixed extends Extent {
  /// Sizes at [pixels].
  const Fixed(this.pixels);

  /// The size.
  final double pixels;
}

/// A length: a finite number of at least zero, in logical pixels.
double? decodeLength(Object? value) => switch (value) {
  final num n when n.isFinite && n >= 0 => n.toDouble(),
  _ => null,
};

/// A length greater than 0.
double? decodePositiveLength(Object? value) => switch (decodeLength(value)) {
  final double l when l > 0 => l,
  _ => null,
};

/// A size: a length, `"fill"` or `"hug"`.
Extent? decodeExtent(Object? value) => switch (value) {
  // The type test first: dart2wasm 3.14 traps when string constants are
  // matched against a number.
  final String keyword => switch (keyword) {
    'fill' => const Fill(),
    'hug' => const Hug(),
    _ => null,
  },
  _ => switch (decodeLength(value)) {
    final double pixels => Fixed(pixels),
    null => null,
  },
};

/// Insets: a length for every side, `[vertical, horizontal]` or
/// `[top, end, bottom, start]`, each a length; start and end follow the
/// reading direction.
EdgeInsetsGeometry? decodeInsets(Object? value) {
  if (decodeLength(value) case final double all) return EdgeInsets.all(all);
  if (value is! List<Object?>) return null;
  final List<double?> sides = <double?>[
    for (final Object? side in value) decodeLength(side),
  ];
  if (sides.contains(null)) return null;
  return switch (sides) {
    [final double? v, final double? h] => EdgeInsets.symmetric(
      vertical: v!,
      horizontal: h!,
    ),
    [final double? t, final double? e, final double? b, final double? s] =>
      EdgeInsetsDirectional.fromSTEB(s!, t!, e!, b!),
    _ => null,
  };
}

final RegExp _hexColor = RegExp(r'^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$');

/// A color: `"#RRGGBB"` (opaque) or `"#AARRGGBB"`, hexadecimal digits in
/// either case.
Color? decodeColor(Object? value) {
  if (value is! String || !_hexColor.hasMatch(value)) return null;
  final String digits = value.substring(1);
  return Color(int.parse(digits.length == 6 ? 'FF$digits' : digits, radix: 16));
}

/// One of [names] (exactly, case-sensitive), or null.
T? decodeName<T>(Object? value, Map<String, T> names) => names[value];

/// An integer of at least one.
int? decodePositiveInt(Object? value) => switch (value) {
  final int n when n >= 1 => n,
  _ => null,
};

/// A number (finite).
double? decodeNumber(Object? value) => switch (value) {
  final num n when n.isFinite => n.toDouble(),
  _ => null,
};

/// A boolean.
bool? decodeBool(Object? value) => value is bool ? value : null;

/// A string.
String? decodeString(Object? value) => value is String ? value : null;

/// Text to show: a string as is, a number as `concat` shows it
/// (`craft_functions`), a boolean as `true` or `false`; nothing otherwise.
String displayText(Object? value) => switch (value) {
  final String s => s,
  final num n => numberToDisplayString(n),
  final bool b => b ? 'true' : 'false',
  _ => '',
};

final RegExp _isoDate = RegExp(r'^(\d{4})-(\d{2})-(\d{2})$');

/// A calendar date `"YYYY-MM-DD"` that exists (`"2026-02-30"` does not).
DateTime? decodeDate(Object? value) {
  if (value is! String) return null;
  final RegExpMatch? match = _isoDate.firstMatch(value);
  if (match == null) return null;
  final int year = int.parse(match[1]!);
  final int month = int.parse(match[2]!);
  final int day = int.parse(match[3]!);
  final DateTime date = DateTime(year, month, day);
  return date.year == year && date.month == month && date.day == day
      ? date
      : null;
}

/// [date] as `"YYYY-MM-DD"`.
String encodeDate(DateTime date) =>
    '${date.year.toString().padLeft(4, '0')}-'
    '${date.month.toString().padLeft(2, '0')}-'
    '${date.day.toString().padLeft(2, '0')}';
