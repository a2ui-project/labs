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

// How the blocks lay out text so that its lines are bounded
// (craft_building_blocks requirement 7).

import 'package:a2ui_craft_building_blocks/src/text_runs.dart';
import 'package:flutter_test/flutter_test.dart';

const String _zwsp = '\u200B';

/// The lengths of the runs of [text] between zero-width spaces.
List<int> _runs(String text) => <int>[
  for (final String run in text.split(_zwsp)) run.length,
];

void main() {
  group('breakLongRuns', () {
    test('gives the text itself when no run is longer than 64', () {
      final String prose = 'lorem ipsum dolor sit amet ' * 400;
      expect(identical(breakLongRuns(prose), prose), isTrue);
      final String atLimit = 'a' * 64;
      expect(identical(breakLongRuns(atLimit), atLimit), isTrue);
      final String runs = '${'a' * 64} ${'b' * 64}\n${'c' * 64}\u3000';
      expect(identical(breakLongRuns(runs), runs), isTrue);
    });

    test('breaks a run after each 64 code units', () {
      expect(_runs(breakLongRuns('W' * 200)), <int>[64, 64, 64, 8]);
      expect(_runs(breakLongRuns('x ${'W' * 65}')), <int>[66, 1]);
    });

    test('takes no-break spaces and joiners as part of a run', () {
      for (final String glue in <String>[
        '\u00A0',
        '\u2007',
        '\u202F',
        '\u2060',
        '\uFEFF',
      ]) {
        expect(_runs(breakLongRuns('x$glue' * 64)), <int>[
          64,
          64,
        ], reason: 'U+${glue.codeUnitAt(0).toRadixString(16)}');
      }
    });

    test('takes a space with a combining mark as part of a run', () {
      expect(_runs(breakLongRuns('x \u0301' * 32)), <int>[64, 32]);
    });

    test('never splits a grapheme cluster of up to 64 code units', () {
      // Surrogate pairs: each emoji is 2 code units.
      expect(_runs(breakLongRuns('\u{1F600}' * 40)), <int>[64, 16]);
      // A letter with a combining mark is 2 code units; 63 + 2 = 65.
      final String marked = '${'a' * 63}e\u0301${'a' * 10}';
      expect(_runs(breakLongRuns(marked)), <int>[65, 10]);
    });

    test('breaks a longer cluster between code points', () {
      // Each is one cluster: a letter with 100 marks, Hangul leading jamo,
      // and emoji joined by zero-width joiners.
      expect(_runs(breakLongRuns('a${'\u0301' * 100}')), <int>[64, 37]);
      expect(_runs(breakLongRuns('\u1100' * 100)), <int>[64, 36]);
      expect(_runs(breakLongRuns('\u2764\u200D' * 50)), <int>[64, 36]);
      // Without splitting a surrogate pair.
      final String pairs = 'a${'\u{1F468}\u200D' * 40}';
      for (final String run in breakLongRuns(pairs).split(_zwsp)) {
        expect(run.codeUnitAt(0) & 0xFC00, isNot(0xDC00));
      }
    });

    test('takes a space after a prepended mark as part of a run', () {
      // U+0600 prepends to the space after it, so the two are one cluster.
      expect(_runs(breakLongRuns('\u0600 a' * 30)), <int>[65, 25]);
    });
  });

  test('maxTextLines counts line breaks, 8 and one line per 4 code units', () {
    expect(maxTextLines(''), 8);
    expect(maxTextLines('a'), 9);
    expect(maxTextLines('abcd'), 9);
    expect(maxTextLines('abcde'), 10);
    expect(maxTextLines('W' * 8192), 8 + 2048);
    expect(maxTextLines('\n' * 100), 100 + 8 + 25);
    expect(maxTextLines('a\r\nb\u2028c\u2029d\u0085e'), 5 + 8 + 3);
  });
}
