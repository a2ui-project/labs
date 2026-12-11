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

// Unit tests of the regex dialect's matcher (craft_functions, requirements 15
// and 16) beyond the conformance cases: agreement with the platform's
// ECMAScript engine on generated patterns, and linear time.

import 'dart:math';
import 'dart:typed_data';

import 'package:a2ui_craft/src/regex.dart';
import 'package:test/test.dart';

/// Whether this is dart2js, whose `RegExp` is the JavaScript engine's.
const bool _javaScript = identical(1, 1.0);

/// Compiled to JavaScript or WebAssembly, tests run several times slower.
const bool _web = _javaScript || bool.fromEnvironment('dart.tool.dart2wasm');

void main() {
  group('agrees with ECMAScript', () {
    // The Dart VM's RegExp mishandles values with surrogate pairs (it finds
    // `[\s\S]{1,3}?$` one code point too late after one), so there the values
    // are BMP-only; under dart2js it is the JavaScript engine itself.
    final List<String> characters = <String>[
      'a', 'b', 'c', '1', ' ', '-', '.', '\n', 'é', '_', //
      if (_javaScript) ...<String>['\u{1F600}', '\uD800'],
    ];
    test('on generated patterns and values', () {
      final _Generator generate = _Generator(Random(7), characters);
      int compared = 0;
      for (int i = 0; i < 3000; i += 1) {
        final String pattern = generate.pattern();
        final CraftRegex regex;
        try {
          regex = CraftRegex(pattern);
        } on RegexSyntaxException {
          continue;
        }
        final RegExp native = RegExp(pattern, unicode: true);
        for (int j = 0; j < 6; j += 1) {
          final String value = generate.value();
          final String? replaced = _nativeReplace(native, value);
          if (replaced == null) continue;
          expect(
            _groups(regex, value),
            _nativeGroups(native, value),
            reason: '$pattern on ${value.codeUnits}',
          );
          expect(
            _replace(regex, value),
            replaced,
            reason: '$pattern on ${value.codeUnits}',
          );
          compared += 1;
        }
      }
      expect(compared, greaterThan(10000));
    });
  });

  group('takes linear time', () {
    // Each takes exponential time in a backtracking engine.
    for (final String pattern in <String>[
      r'(a+)+$',
      r'(a|aa)+$',
      r'(?:a|a)*b',
      r'^(\w+\s?)*$',
    ]) {
      test(pattern, () {
        final RegexInput input = RegexInput('${'a' * 20000}!');
        final Stopwatch stopwatch = Stopwatch()..start();
        expect(
          CraftRegex(pattern).search(input, 0, RegexCaptures.groups),
          isNull,
        );
        expect(stopwatch.elapsed, lessThan(const Duration(seconds: 5)));
      });
    }
  });

  test('reports the size and the capturing groups', () {
    final CraftRegex regex = CraftRegex(r'(a)(?:b|c)*(d{2})');
    expect(regex.groupCount, 2);
    // (a): 2; (?:b|c)*: (3 + 1) * 1 + 1 = 5; (d{2}): (1 * 2 + 1) + 1 = 4.
    expect(regex.size, 11);
  });

  test('reports where a pattern is rejected', () {
    expect(
      () => CraftRegex('ab(?=c)'),
      throwsA(
        isA<RegexSyntaxException>().having(
          (RegexSyntaxException e) => e.position,
          'position',
          2,
        ),
      ),
    );
  });

  test('rejects huge patterns before compiling or decoding them', () {
    // The size of each overflows 64-bit integers: it once wrapped to a
    // negative size, and compiling ran out of memory.
    for (final String pattern in <String>[
      '(?:(?:(?:a{55109}){55109}){55109}){55109}',
      '(?:(?:(?:(?:(?:a{99999}){99999}){99999}){99999}){99999})+',
      '(?:${'(?:a|b{99999})' * 14})+',
    ]) {
      expect(
        () => CraftRegex(pattern),
        throwsA(isA<RegexSyntaxException>()),
        reason: pattern,
      );
    }
    // A long pattern is rejected by its length, without decoding it.
    final String long = 'a' * 65000;
    final Stopwatch stopwatch = Stopwatch()..start();
    for (int i = 0; i < 10000; i += 1) {
      expect(
        () => CraftRegex(long),
        throwsA(
          isA<RegexSyntaxException>().having(
            (RegexSyntaxException e) => e.position,
            'position',
            maxRegexPatternCodePoints,
          ),
        ),
      );
    }
    expect(
      stopwatch.elapsed,
      lessThan(Duration(milliseconds: _web ? 2500 : 500)),
    );
  });

  test('rejects nested quantifiers whose size overflows 64-bit int', () {
    expect(
      () => CraftRegex('(((a{100000}){100000}){100000}){10000}'),
      throwsA(isA<RegexSyntaxException>()),
    );
  });
}

List<String?>? _groups(CraftRegex regex, String value) {
  final Int32List? match = regex.search(
    RegexInput(value),
    0,
    RegexCaptures.groups,
  );
  if (match == null) return null;
  return <String?>[
    for (int i = 0; i < match.length; i += 2)
      match[i] < 0 ? null : value.substring(match[i], match[i + 1]),
  ];
}

List<String?>? _nativeGroups(RegExp native, String value) {
  final RegExpMatch? match = native.firstMatch(value);
  if (match == null) return null;
  return <String?>[for (int i = 0; i <= match.groupCount; i += 1) match[i]];
}

/// Every match replaced by `<>`, as `regexReplace` searches.
String _replace(CraftRegex regex, String value) {
  final RegexInput input = RegexInput(value);
  final StringBuffer out = StringBuffer();
  int start = 0;
  int last = 0;
  while (start <= input.length) {
    final Int32List? match = regex.search(input, start, RegexCaptures.match);
    if (match == null) break;
    out
      ..write(value.substring(last, match[0]))
      ..write('<>');
    last = match[1];
    start = input.offsets.indexOf(match[1]) + (match[0] == match[1] ? 1 : 0);
  }
  return (out..write(value.substring(last))).toString();
}

/// ECMAScript's global replace with `<>`, or null when the engine reports a
/// match between the units of a surrogate pair, which the specification
/// (and the dialect) does not allow.
String? _nativeReplace(RegExp native, String value) {
  final StringBuffer out = StringBuffer();
  int start = 0;
  int last = 0;
  while (start <= value.length) {
    final Iterator<RegExpMatch> matches = native
        .allMatches(value, start)
        .iterator;
    if (!matches.moveNext()) break;
    final RegExpMatch match = matches.current;
    if (_insidePair(value, match.start) || _insidePair(value, match.end)) {
      return null;
    }
    out
      ..write(value.substring(last, match.start))
      ..write('<>');
    last = start = match.end;
    if (match.start == match.end) {
      start += _insidePair(value, start + 1) ? 2 : 1;
    }
  }
  return (out..write(value.substring(last))).toString();
}

bool _insidePair(String value, int offset) =>
    offset > 0 &&
    offset < value.length &&
    (value.codeUnitAt(offset - 1) & 0xFC00) == 0xD800 &&
    (value.codeUnitAt(offset) & 0xFC00) == 0xDC00;

/// Random patterns over the whole dialect (and some constructs outside it)
/// and random short values.
class _Generator {
  _Generator(this.random, this.characters);

  final Random random;
  final List<String> characters;

  static const List<String> _atoms = <String>[
    'a', 'b', 'c', '.', r'\d', r'\w', r'\s', r'\W', r'\D', r'\S', '[ab]', //
    '[^a]', '[a-c]', r'\.', '-', ' ', 'é', r'[\d-]', r'[\s\S]', r'[^\d_]',
    r'\x61', r'[a\-z]', r'\/', '[]', '[^]', r'\u{1F600}', '\u{1F600}',
    r'\uD83D', '{', r'[\b]', r'\1', '(?=a)', r'\0',
  ];
  static const List<String> _quantifiers = <String>[
    '', '', '', '', '*', '+', '?', '{2}', '{1,3}', '{0,}', '{0,1}', //
  ];

  T _pick<T>(List<T> list) => list[random.nextInt(list.length)];

  String pattern([int depth = 0]) => <String>[
    for (
      int i = 0;
      i < 1 + (random.nextInt(3) == 0 ? random.nextInt(3) : 0);
      i += 1
    )
      _sequence(depth),
  ].join('|');

  String _sequence(int depth) => <String>[
    for (int i = random.nextInt(4); i > 0; i -= 1) _term(depth),
  ].join();

  String _term(int depth) {
    switch (random.nextInt(12)) {
      case 0:
        return '^';
      case 1:
        return r'$';
      case 2:
        return r'\b';
      case 3:
        return r'\B';
    }
    final String atom = switch (random.nextInt(10)) {
      0 when depth < 3 => '(${pattern(depth + 1)})',
      1 when depth < 3 => '(?:${pattern(depth + 1)})',
      _ => _pick(_atoms),
    };
    final String quantifier = _pick(_quantifiers);
    if (quantifier.isEmpty) return atom;
    return '$atom$quantifier${random.nextInt(4) == 0 ? '?' : ''}';
  }

  String value() => <String>[
    for (int i = random.nextInt(9); i > 0; i -= 1) _pick(characters),
  ].join();
}
