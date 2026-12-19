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

// The value formats (craft_building_blocks requirement 2).

import 'package:a2ui_craft_building_blocks/src/blocks/control/slider.dart'
    show sliderValue;
import 'package:a2ui_craft_building_blocks/src/values.dart';
import 'package:flutter/painting.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('length: a finite number of at least 0', () {
    expect(decodeLength(0), 0);
    expect(decodeLength(12), 12);
    expect(decodeLength(1.5), 1.5);
    for (final Object? v in <Object?>[
      -1,
      double.infinity,
      double.nan,
      '12',
      null,
      true,
    ]) {
      expect(decodeLength(v), isNull, reason: '$v');
    }
  });

  test('size: a length, "fill" or "hug"', () {
    expect(
      decodeExtent(10),
      isA<Fixed>().having((Fixed f) => f.pixels, 'pixels', 10),
    );
    expect(decodeExtent('fill'), isA<Fill>());
    expect(decodeExtent('hug'), isA<Hug>());
    expect(decodeExtent(2.5), isA<Fixed>());
    for (final Object? v in <Object?>[
      'Fill',
      'Hug',
      -3,
      null,
      '100',
      true,
      <Object?>['fill'],
    ]) {
      expect(decodeExtent(v), isNull, reason: '$v');
    }
  });

  test(
    'insets: all sides, [vertical, horizontal], [top, end, bottom, start]',
    () {
      expect(decodeInsets(4), const EdgeInsets.all(4));
      expect(
        decodeInsets(<Object?>[1, 2]),
        const EdgeInsets.symmetric(vertical: 1, horizontal: 2),
      );
      expect(
        decodeInsets(<Object?>[1, 2, 3, 4]),
        const EdgeInsetsDirectional.fromSTEB(4, 1, 2, 3),
      );
      for (final Object? v in <Object?>[
        <Object?>[1],
        <Object?>[1, 2, 3],
        <Object?>[1, -2],
        <Object?>[1, 'a', 3, 4],
        'md',
        -1,
        null,
      ]) {
        expect(decodeInsets(v), isNull, reason: '$v');
      }
    },
  );

  test('color: #RRGGBB or #AARRGGBB, either case', () {
    expect(decodeColor('#FF0000'), const Color(0xFFFF0000));
    expect(decodeColor('#80ff0000'), const Color(0x80FF0000));
    for (final Object? v in <Object?>[
      'red',
      'FF0000',
      '#F00',
      '#FF00000',
      '#GG0000',
      0xFF0000,
      null,
    ]) {
      expect(decodeColor(v), isNull, reason: '$v');
    }
  });

  test('names are exact', () {
    const Map<String, int> names = <String, int>{'start': 1};
    expect(decodeName('start', names), 1);
    expect(decodeName('Start', names), isNull);
    expect(decodeName(1, names), isNull);
  });

  test('positive length: greater than 0', () {
    expect(decodePositiveLength(0.5), 0.5);
    expect(decodePositiveLength(0), isNull);
    expect(decodePositiveLength(-1), isNull);
  });

  test('positive length: greater than 0', () {
    expect(decodePositiveLength(0.5), 0.5);
    expect(decodePositiveLength(0), isNull);
    expect(decodePositiveLength(-1), isNull);
  });

  test('count: an integer of at least 1', () {
    expect(decodePositiveInt(1), 1);
    for (final Object? v in <Object?>[0, -1, 1.0, 2.5, '2', null]) {
      expect(decodePositiveInt(v), isNull, reason: '$v');
    }
  });

  test('date: YYYY-MM-DD that exists', () {
    expect(decodeDate('2026-12-02'), DateTime(2026, 12, 2));
    expect(decodeDate('2024-02-29'), DateTime(2024, 2, 29));
    for (final Object? v in <Object?>[
      '2026-02-30',
      '2025-02-29',
      '2026-13-01',
      '2026-2-3',
      '2026-12-02T00:00',
      ' 2026-12-02',
      20261202,
      null,
    ]) {
      expect(decodeDate(v), isNull, reason: '$v');
    }
    expect(encodeDate(DateTime(987, 3, 4)), '0987-03-04');
  });

  test('text: strings, numbers as concat shows them, booleans', () {
    expect(displayText('a'), 'a');
    expect(displayText(3), '3');
    expect(displayText(2.0), '2');
    expect(displayText(0.1), '0.1');
    expect(displayText(false), 'false');
    expect(displayText(<Object?>[1]), '');
    expect(displayText(null), '');
  });

  test('slider values: exact steps, integers on integer steps', () {
    expect(sliderValue(0.37, 0, 1, null), 0.37);
    expect(sliderValue(0.37, 0, 1, 4), 0.25);
    expect(sliderValue(0.31, 0, 1, 10), 0.3);
    expect(sliderValue(0.69, 0, 1, 10), 0.7);
    expect(sliderValue(4.6, 0, 10, 10), 5);
    expect(sliderValue(4.6, 0, 10, 10), isA<int>());
    expect(sliderValue(4.6, 0, 10, 4), 5.0);
    expect(sliderValue(4.6, 0, 10, 4), isA<double>());
    expect(sliderValue(4.6, 0.0, 10, 10), isA<double>());
    expect(sliderValue(7.4, 2, 12, 5), 8);
  });

  test('slider values: ranges beyond the largest double or int', () {
    // max - min overflows to infinity.
    expect(sliderValue(0, -1e308, 1e308, 2), 0.0);
    expect(sliderValue(1e308, -1e308, 1e308, 2), 1e308);
    expect(sliderValue(-1e308, -1e308, 1e308, 4), -1e308);
    expect(sliderValue(1e307, 0, 1e308, 10), 1e307);
    // (v - min) * steps overflows.
    expect(sliderValue(1e308, 0, 1e308, 1099511627776), 1e308);
    // max - min wraps around as an int.
    const int big = 9000000000000000000;
    expect(sliderValue(0, -big, big, 2), 0);
    expect(sliderValue(0, -big, big, 2), isA<int>());
    expect(sliderValue(9e18, -big, big, 2), big);
    expect(sliderValue(-9e18, -big, big, 3), -big);
  });

  test('slider values: ranges that vanish as doubles, positions beyond', () {
    // Adjacent ints whose doubles are equal: the double range is 0.
    const int two53 = 9007199254740992;
    expect(sliderValue(two53.toDouble(), two53, two53 + 1, 1), two53);
    // A position far beyond a tiny range.
    expect(sliderValue(1e308, 0, 1e-308, 10), 1e-308);
    expect(sliderValue(-1e308, 0, 1e-308, 10), 0);
    // Whole doubles beyond 2^63 stay on the double path (ints on the web).
    expect(sliderValue(1e308, -1e308, 1e308, 2), 1e308);
  });
}
