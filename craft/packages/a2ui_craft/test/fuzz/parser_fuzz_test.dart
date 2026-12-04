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

// Fuzzes the text parser with mutations of the conformance sources: tokens
// dropped, repeated, swapped or replaced by keywords, symbols, numbers at
// the edges of their ranges and odd strings; characters changed; and splices
// of two sources. Parsing must give a library or a data file, or fail with a
// ParserException (the `craft_text_format` and `craft_limits` blueprints),
// in a bounded time; a library that parses must encode and decode back to
// itself (`craft_binary_format`, requirement 11).

import 'dart:math';
import 'dart:typed_data';

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:test/test.dart';

import 'corpus.dart';
import 'fuzz_support.dart';

final RegExp _token = RegExp(
  r'[A-Za-z_][A-Za-z0-9_]*|0[xX][0-9a-fA-F]+|-?[0-9]+(\.[0-9]+)?([eE][-+]?[0-9]+)?'
  r'|"(\\.|[^"\\])*"|'
  "'"
  r"(\\.|[^'\\])*'"
  r'|\.\.\.|//[^\n]*|/\*|\*/|\s+|.',
);

const List<String> _vocabulary = <String>[
  'import',
  'widget',
  'export',
  'set',
  'state',
  'event',
  'call',
  'args',
  'data',
  'theme',
  'media',
  'switch',
  'default',
  'for',
  'in',
  'let',
  'if',
  'absent',
  'true',
  'false',
  'null',
  'core',
  'Text',
  'x',
  '...',
  '{',
  '}',
  '[',
  ']',
  '(',
  ')',
  ':',
  ';',
  ',',
  '.',
  '=',
  ' ',
  '\n',
  '\r',
  '\t',
  '//',
  '/*',
  '*/',
  '0',
  '-0',
  '1.5',
  '1e400',
  '-1e-400',
  '0x7FFFFFFFFFFFFFFF',
  '0x8000000000000000',
  '0xFFFFFFFFFFFFFFFFF',
  '9223372036854775807',
  '9223372036854775808',
  '-9223372036854775808',
  '-9223372036854775809',
  '99999999999999999999999',
  '""',
  '"\\u0000"',
  '"\\uD800"',
  '"\\uDC00x"',
  '"\\u{10FFFF}"',
  "'\\''",
  '"\\x"',
  '"\u{1F600}"',
  '\u0000',
  '\uFEFF',
];

/// [source] mutated once or twice.
String mutateSource(Random random, String source, List<String> corpus) {
  List<String> tokens = <String>[
    for (final Match m in _token.allMatches(source)) m[0]!,
  ];
  for (int n = 1 + random.nextInt(3) ~/ 2; n > 0; n -= 1) {
    tokens = _mutateOnce(random, tokens, corpus);
  }
  return tokens.join();
}

List<String> _mutateOnce(
  Random random,
  List<String> tokens,
  List<String> corpus,
) {
  final int length = tokens.length;
  int at() => random.nextInt(max(1, length));
  String word() => _vocabulary[random.nextInt(_vocabulary.length)];
  switch (random.nextInt(10)) {
    case 0 when length > 0:
      return tokens..removeAt(at());
    case 1 when length > 0:
      return tokens..[at()] = word();
    case 2:
      return tokens..insert(random.nextInt(length + 1), word());
    case 3 when length > 1:
      final int i = at();
      final int j = at();
      final String t = tokens[i];
      tokens[i] = tokens[j];
      tokens[j] = t;
      return tokens;
    case 4 when length > 0:
      // A span repeated: more of the same, and deeper nesting.
      final int start = at();
      final int end = min(length, start + 1 + random.nextInt(6));
      final List<String> span = tokens.sublist(start, end);
      return <String>[
        ...tokens.sublist(0, end),
        for (int k = random.nextInt(random.nextBool() ? 4 : 200); k > 0; k -= 1)
          ...span,
        ...tokens.sublist(end),
      ];
    case 5:
      final String other = corpus[random.nextInt(corpus.length)];
      return <String>[
        ...tokens.sublist(0, at()),
        other.substring(random.nextInt(max(1, other.length))),
      ];
    case 6 when length > 0:
      final int i = at();
      final String t = tokens[i];
      if (t.isEmpty) return tokens;
      final int c = random.nextInt(t.length);
      final String ch = String.fromCharCode(
        random.nextBool()
            ? 0x20 + random.nextInt(0x60)
            : random.nextInt(0x10000),
      );
      return tokens..[i] = '${t.substring(0, c)}$ch${t.substring(c + 1)}';
    case 7 when length > 0:
      return tokens.sublist(0, at());
    case 8 when length > 0 && random.nextInt(20) == 0:
      // A token made long: a long identifier, number or string.
      final int i = at();
      return tokens..[i] = _inflate(tokens[i], random);
    default:
      return tokens..insert(random.nextInt(length + 1), word() * 2);
  }
}

/// [token] made about 1,000, 30,000 or 300,000 characters long: the inside
/// of a quoted string, or the token repeated.
String _inflate(String token, Random random) {
  final int target = <int>[1000, 30000, 300000][random.nextInt(3)];
  final bool quoted =
      token.length >= 2 && (token.startsWith('"') || token.startsWith("'"));
  final String body = quoted ? token.substring(1, token.length - 1) : token;
  if (body.isEmpty) return token;
  final String long = body * (target ~/ body.length + 1);
  return quoted ? '${token[0]}$long${token[0]}' : long;
}

/// Parses [source] both ways and checks what each gives; returns how many
/// ways it parsed.
int checkParsing(String source, String reason) {
  int parsed = 0;
  for (final bool library in <bool>[true, false]) {
    final Stopwatch watch = Stopwatch()..start();
    try {
      if (library) {
        _checkRoundTrip(parseLibraryFile(source), reason);
      } else {
        final DynamicMap data = parseDataFile(source);
        if (exactNumbers(canonicalValue(data))) {
          expect(
            canonical(decodeDataBlob(encodeDataBlob(data))),
            canonical(data),
            reason: reason,
          );
        }
      }
      parsed += 1;
    } on ParserException {
      // The documented failure.
    } on StateError catch (error) {
      // A string with an unpaired surrogate has no encoding.
      expect(error.message, contains('surrogate'), reason: reason);
    } on Object catch (error, stack) {
      fail(
        '${library ? 'parseLibraryFile' : 'parseDataFile'} threw '
        '${error.runtimeType}: $error\n$stack\n$reason',
      );
    }
    // Sources of up to a megabyte, under the load of parallel tests.
    expect(watch.elapsed, lessThan(operationBound(1000)), reason: reason);
  }
  return parsed;
}

void _checkRoundTrip(RemoteWidgetLibrary library, String reason) {
  final Uint8List blob = encodeLibraryBlob(library);
  final List<Object?> want = <Object?>[
    for (final WidgetDeclaration w in library.widgets)
      <String, Object?>{
        'name': w.name,
        if (w.exported) 'exported': true,
        // An empty initial state encodes as none.
        if (w.initialState case final DynamicMap state when state.isNotEmpty)
          'state': canonicalValue(state),
        'root': canonicalValue(w.root),
      },
  ];
  if (!exactNumbers(want)) return;
  expect(
    canonical(canonicalLibrary(decodeLibraryBlob(blob))['widgets']),
    canonical(want),
    reason: reason,
  );
}

void main() {
  test('the corpus has sources', () {
    expect(sourceCorpus.length, greaterThan(500));
    for (final String source in sourceCorpus) {
      checkParsing(source, source);
    }
  }, timeout: const Timeout(Duration(minutes: 5)));

  test('mutated sources parse or fail with a ParserException', () {
    final List<String> corpus = sourceCorpus;
    final int iterations = fuzzIterations(onTheWeb ? 10000 : 60000);
    final Stopwatch watch = Stopwatch()..start();
    int parsed = 0;
    for (int seed = fuzzSeed; seed < fuzzSeed + iterations; seed += 1) {
      final Random random = Random(seed);
      final String source = mutateSource(
        random,
        corpus[random.nextInt(corpus.length)],
        corpus,
      );
      parsed += checkParsing(source, 'seed $seed:\n$source');
    }
    print(
      'parser fuzz: $iterations sources, $parsed parses, in ${watch.elapsed}',
    );
    expect(parsed, greaterThan(iterations ~/ 20));
  }, timeout: const Timeout(Duration(minutes: 30)));
}
