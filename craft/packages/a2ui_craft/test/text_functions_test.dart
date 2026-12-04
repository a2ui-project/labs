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

// Unit tests of the standard functions on text, numbers in text and dates
// (craft_functions, requirements 11 and 14 to 18) beyond the conformance
// cases: generated inputs checked against reference implementations, inputs
// that a naive implementation takes quadratic time on, loops on long strings,
// and calls outside an evaluation.

import 'dart:math';

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:test/test.dart';

/// Calls the standard function [name] outside an evaluation.
Object? _call(String name, Map<String, Object?> arguments) {
  final LocalFunction function = standardFunctions[name]!;
  return function.implementation(<String, Object?>{
    for (final String parameter in function.arguments.keys)
      parameter: arguments[parameter] ?? missing,
  });
}

const LibraryName _main = LibraryName(<String>['main']);

/// Compiled for the web, tests run several times slower.
const bool _web =
    identical(1, 1.0) || bool.fromEnvironment('dart.tool.dart2wasm');

class _Core extends PrimitiveLibrary {
  @override
  Iterable<String> get widgetNames => const <String>['Text', 'Column'];

  @override
  Map<String, Map<String, Object?>> get widgetMeta =>
      <String, Map<String, Object?>>{
        for (final String name in widgetNames) name: const <String, Object?>{},
      };
}

void main() {
  group('toNumber', () {
    test('rounds as a correctly rounding parser does', () {
      // double.parse rounds correctly on the VM and on JavaScript.
      final Random random = Random(3);
      for (int i = 0; i < 5000; i += 1) {
        final String digits = <String>[
          for (int d = 1 + random.nextInt(30); d > 0; d -= 1)
            '${random.nextInt(10)}',
        ].join();
        final int point = random.nextInt(digits.length + 1);
        final String text =
            '${digits.substring(0, point)}.${digits.substring(point)}'
            'e${random.nextInt(700) - 350}';
        final double expected = double.parse(text);
        expect(
          _call('toNumber', <String, Object?>{'value': text}),
          expected.isInfinite ? null : expected,
          reason: text,
        );
      }
    });
  });

  group('dates', () {
    test('every day number gives its date and back', () {
      // DateTime counts in the proleptic Gregorian calendar too.
      final List<String> wrong = <String>[];
      DateTime day = DateTime.utc(0);
      for (int n = -719528; n <= 2932896; n += 1) {
        final String date =
            '${day.year.toString().padLeft(4, '0')}-'
            '${day.month.toString().padLeft(2, '0')}-'
            '${day.day.toString().padLeft(2, '0')}';
        if (_call('daysToDate', <String, Object?>{'value': n}) != date ||
            _call('dateToDays', <String, Object?>{'value': date}) != n) {
          wrong.add('$n $date');
        }
        day = day.add(const Duration(days: 1));
      }
      expect(wrong, isEmpty);
      expect(day, DateTime.utc(10000));
    });
  });

  group('take linear time', () {
    // A naive search compares about half the search at each position.
    final String value = 'a' * 40000;
    final String search = '${'a' * 20000}b';

    test('split', () {
      final Stopwatch stopwatch = Stopwatch()..start();
      expect(
        _call('split', <String, Object?>{'value': value, 'separator': search}),
        <String>[value],
      );
      expect(stopwatch.elapsed, lessThan(const Duration(seconds: 5)));
    });

    test('replace', () {
      final Stopwatch stopwatch = Stopwatch()..start();
      expect(
        _call('replace', <String, Object?>{
          'value': value,
          'search': search,
          'replacement': 'x',
        }),
        value,
      );
      expect(stopwatch.elapsed, lessThan(const Duration(seconds: 5)));
    });
  });

  group('outside an evaluation', () {
    test('functions that count steps run under the default limits', () {
      expect(
        _call('regex', <String, Object?>{'value': 'a' * 60000, 'pattern': 'b'}),
        false,
      );
      expect(
        () => _call('join', <String, Object?>{
          'list': <Object?>['a' * 40000, 'b' * 40000],
          'separator': '',
        }),
        throwsA(
          isA<EvaluationException>().having(
            (EvaluationException e) => e.kind,
            'kind',
            EvaluationErrorKind.stringTooLong,
          ),
        ),
      );
    });

    test('invokeFunction counts the steps of a search', () {
      final List<int> charged = <int>[];
      expect(
        invokeFunction(
          'regex',
          standardFunctions['regex']!,
          <String, Object>{'value': 'a' * 15, 'pattern': 'b{14}'},
          CraftLimits.defaults,
          charge: charged.add,
        ),
        false,
      );
      // Compiling: size 15 + 1 = 16 units, 1 step, before the search: (15 +
      // 1) * (15 + 1) = 256 units, 272 in all, 17 steps.
      expect(charged, <int>[1, 16]);
    });
  });

  test('a template cannot keep an expansion busy within the limits', () {
    // 60 KB of source and no host data: each of 60,000 iterations replaces
    // in a 60 KB string. Without steps for that work, this took 13 s.
    final String s = 'a' * 60000;
    final TemplateRegistry registry = TemplateRegistry()
      ..setPrimitiveLibrary(coreLibrary, _Core())
      ..setTemplateLibrary(
        _main,
        parseLibraryFile(
          'import core;\n'
          'widget root = let s = "$s" in Column(children: [\n'
          '  ...for c in split(value: s, separator: ""): Text(t: length(\n'
          '    value: replace(value: s, search: "a", replacement: ""))),\n'
          ']);',
        ),
      );
    final Stopwatch stopwatch = Stopwatch()..start();
    final Expansion expansion = CraftRuntime(
      registry,
      library: _main,
      widget: 'root',
    ).expand();
    expect(stopwatch.elapsed, lessThan(const Duration(seconds: 3)));
    expect(
      <String>[for (final ExpansionError e in expansion.errors) e.kind.name],
      <String>['stepsExceeded'],
    );
  });

  test('concat and trim of long strings in a loop count their units', () {
    // Found by the work-bound fuzz test: when concat and trim counted one
    // step whatever their strings, these loops took 1.5 s and 2.5 s.
    final String s = 'a' * 30000;
    final String w = '${' ' * 30000}a${' ' * 30000}';
    for (final String call in <String>[
      'concat(a: s, b: 1)',
      'trim(value: w)',
    ]) {
      final TemplateRegistry registry = TemplateRegistry()
        ..setPrimitiveLibrary(coreLibrary, _Core())
        ..setTemplateLibrary(
          _main,
          parseLibraryFile(
            'import core;\n'
            'widget root = let s = "$s", w = "$w" in Column(children: [\n'
            '  ...for c in split(value: s, separator: ""): Text(t: $call),\n'
            ']);',
          ),
        );
      final Stopwatch stopwatch = Stopwatch()..start();
      final Expansion expansion = CraftRuntime(
        registry,
        library: _main,
        widget: 'root',
      ).expand();
      expect(
        stopwatch.elapsed,
        lessThan(Duration(milliseconds: _web ? 3750 : 750)),
        reason: call,
      );
      expect(
        <String>[for (final ExpansionError e in expansion.errors) e.kind.name],
        <String>['stepsExceeded'],
        reason: call,
      );
    }
  });

  test('comparing long strings in a loop counts their units', () {
    // When comparing counted one step whatever its strings, these loops
    // compared 30,000 pairs of equal 60 KB strings without running out.
    final String s = 'a' * 30000;
    final Map<String, Object?> data = <String, Object?>{
      's': 'b' * 60000,
      't': '${'b' * 59999}b',
    };
    for (final String call in <String>[
      'equals(a: data.s, b: data.t)',
      'contains(list: [data.s], value: data.t)',
      'listWithout(list: [data.s], value: data.t)',
    ]) {
      final TemplateRegistry registry = TemplateRegistry()
        ..setPrimitiveLibrary(coreLibrary, _Core())
        ..setTemplateLibrary(
          _main,
          parseLibraryFile(
            'import core;\n'
            'widget root = let s = "$s" in Column(children: [\n'
            '  ...for c in split(value: s, separator: ""): Text(t: $call),\n'
            ']);',
          ),
        );
      final Stopwatch stopwatch = Stopwatch()..start();
      final Expansion expansion = CraftRuntime(
        registry,
        library: _main,
        widget: 'root',
        data: data,
      ).expand();
      expect(
        stopwatch.elapsed,
        lessThan(Duration(milliseconds: _web ? 3750 : 750)),
        reason: call,
      );
      expect(
        <String>[for (final ExpansionError e in expansion.errors) e.kind.name],
        <String>['stepsExceeded'],
        reason: call,
      );
    }
  });

  test("the blueprint's example expands", () {
    final TemplateRegistry registry = TemplateRegistry()
      ..setPrimitiveLibrary(coreLibrary, _Core())
      ..setTemplateLibrary(
        _main,
        parseLibraryFile(r'''
import core;

widget OwnersField = let
  owners = split(value: orElse(value: args.owners, otherwise: ""), separator: ","),
  bad = [...for o in owners: ...if not(value: regex(value: trim(value: o), pattern: "^(?:user:[^\\s@]+@[a-z.]+|mdb:[a-z0-9-]+)$")): o],
  count = toInt(value: trim(value: orElse(value: args.count, otherwise: ""))),
  nights = daysBetween(from: orElse(value: args.start, otherwise: ""), to: orElse(value: args.end, otherwise: ""))
in Column(children: [
  ...if greaterThan(a: length(value: bad), b: 0): Text(text: concat(a: "Not owners: ", b: join(list: bad, separator: ", "))),
  ...if not(value: orElse(value: greaterThan(a: count, b: 0), otherwise: false)): Text(text: "The count must be a positive integer."),
  Text(text: switch isSet(value: nights) { true: concat(a: nights, b: " nights"), default: "Dates must be YYYY-MM-DD." }),
]);
'''),
      );
    List<Object?> texts(Map<String, Object?> args) {
      final Map<String, Object?> root =
          CraftRuntime(
                registry,
                library: _main,
                widget: 'OwnersField',
                args: args,
              ).expand().toJson()['root']!
              as Map<String, Object?>;
      return <Object?>[
        for (final Object? child
            in (root['args']! as Map<String, Object?>)['children']!
                as List<Object?>)
          ((child! as Map<String, Object?>)['args']!
              as Map<String, Object?>)['text'],
      ];
    }

    expect(
      texts(<String, Object?>{
        'owners': 'user:ann@x.com, mdb:team-1,bob',
        'count': '12 ',
        'start': '2026-12-01',
        'end': '2026-12-04',
      }),
      <Object?>['Not owners: bob', '3 nights'],
    );
    expect(
      texts(<String, Object?>{'owners': 'mdb:a', 'count': '1e3'}),
      <Object?>[
        'The count must be a positive integer.',
        'Dates must be YYYY-MM-DD.',
      ],
    );
  });
}
