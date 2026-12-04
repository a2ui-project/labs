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

// Unit tests of Craft's changes to the text format that check more than the
// conformance cases can: error messages and parsed nodes.

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:a2ui_craft/model.dart';
import 'package:test/test.dart';

Matcher _rejected(String message) => throwsA(
  isA<ParserException>().having(
    (ParserException e) => e.message,
    'message',
    message,
  ),
);

/// The time bound of one parse: compiled for the web, tests run several
/// times slower.
final Duration _bound = Duration(
  seconds:
      identical(1, 1.0) || const bool.fromEnvironment('dart.tool.dart2wasm')
      ? 10
      : 2,
);

void main() {
  test('an integer literal of a million digits is rejected quickly', () {
    // Found by the red-team review: checking the range with BigInt took
    // 52 s; the digits beyond what 64 bits hold are rejected first, and the
    // message quotes only the start of the literal.
    for (final String literal in <String>[
      '1' * 1000000,
      '-${'9' * 1000000}',
      '0x${'f' * 1000000}',
      '${'0' * 1000000}1',
    ]) {
      final Stopwatch watch = Stopwatch()..start();
      Object? result;
      try {
        result = parseLibraryFile('widget root = Text(text: $literal);');
      } on ParserException catch (error) {
        result = error;
      }
      expect(watch.elapsed, lessThan(_bound));
      if (literal.endsWith('01')) {
        expect(result, isA<RemoteWidgetLibrary>(), reason: 'leading zeros');
      } else {
        expect(
          (result as ParserException).message,
          allOf(contains('64-bit'), hasLength(lessThan(200))),
        );
      }
      watch.reset();
      expect(
        () => parseDataFile('{a: $literal}'),
        literal.endsWith('01')
            ? returnsNormally
            : throwsA(isA<ParserException>()),
      );
      expect(watch.elapsed, lessThan(_bound));
    }
  });

  test('null.x is rejected alike in list, argument and map positions', () {
    const String message = 'null cannot be used as a symbol name';
    expect(
      () => parseLibraryFile('widget root = Box(a: [null.x]);'),
      _rejected(message),
    );
    expect(
      () => parseLibraryFile('widget root = Box(a: null.x);'),
      _rejected(message),
    );
    expect(
      () => parseLibraryFile('widget root = Box(a: {b: null.x});'),
      _rejected(message),
    );
    expect(
      () => parseLibraryFile('widget root = Box(\n  a: null\n  .x\n);'),
      _rejected(message),
    );
  });

  test('references are never duplicate switch keys', () {
    for (final String key in <String>['A.b', 'theme.a', 'media.w']) {
      expect(
        parseLibraryFile(
          'widget root = switch args.x { $key: Text(), $key: Text() };',
        ).widgets.single.root,
        isA<Switch>().having((Switch s) => s.outputs.length, 'cases', 2),
        reason: key,
      );
    }
  });
}
