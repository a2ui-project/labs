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

// The text of an expansion (craft_limits requirement 11), beyond what the
// conformance cases express: the defaults, the counts an expansion reports,
// and amplified inputs at the default limits.

import 'dart:convert';

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:test/test.dart';

import 'support/time_bound.dart';

const LibraryName _main = LibraryName(<String>['main']);
const LibraryName _core = LibraryName(<String>['core']);

class _Core extends PrimitiveLibrary {
  _Core([this.textOfText = const <Object>['text']]);

  final Object textOfText;

  @override
  Map<String, Map<String, Object?>> get widgetMeta =>
      <String, Map<String, Object?>>{
        'Text': <String, Object?>{'text': textOfText},
        'Column': <String, Object?>{},
      };

  @override
  Iterable<String> get widgetNames => widgetMeta.keys;
}

/// A host whose metadata comes from JSON, so its lists are `List<dynamic>`.
class _JsonCore extends PrimitiveLibrary {
  @override
  Map<String, Map<String, Object?>> get widgetMeta =>
      (jsonDecode('{"Text": {"text": ["text"]}}') as Map<String, Object?>).map(
        (String name, Object? meta) => MapEntry<String, Map<String, Object?>>(
          name,
          meta! as Map<String, Object?>,
        ),
      );

  @override
  Iterable<String> get widgetNames => widgetMeta.keys;
}

CraftRuntime _runtime(
  String source, {
  Object? data,
  CraftLimits? limits,
  PrimitiveLibrary? core,
  bool incremental = true,
}) => CraftRuntime(
  TemplateRegistry(limits: limits)
    ..setPrimitiveLibrary(_core, core ?? _Core())
    ..setTemplateLibrary(_main, parseLibraryFile('import core;\n$source')),
  library: _main,
  widget: 'root',
  data: data,
  incremental: incremental,
);

const String _column =
    'widget root = Column(children: [...for i in data.items: Text(text: data.s)]);';

Map<String, Object> _data(int n, String s) => <String, Object>{
  's': s,
  'items': List<int>.generate(n, (int i) => i),
};

List<ExpansionErrorKind> _kinds(Expansion e) => <ExpansionErrorKind>[
  for (final ExpansionError error in e.errors) error.kind,
];

void main() {
  test('the defaults and the JSON form', () {
    final CraftLimits limits = CraftLimits();
    expect((limits.maxTextLength, limits.maxTextUnits), (8192, 200000));
    expect(limits.toJson(), containsPair('maxTextLength', 8192));
    expect(limits.toJson(), containsPair('maxTextUnits', 200000));
    expect(
      CraftLimits.fromJson(<String, Object?>{'maxTextUnits': 7}).maxTextUnits,
      7,
    );
    expect(() => CraftLimits(maxTextLength: 0), throwsArgumentError);
    expect(() => CraftLimits(maxTextUnits: -1), throwsArgumentError);
  });

  test('an expansion reports the text it counted', () {
    for (final bool incremental in <bool>[true, false]) {
      final CraftRuntime runtime = _runtime(
        _column,
        data: _data(3, 'abcd'),
        incremental: incremental,
      );
      expect(runtime.expand().text, 12);
      // Stopped at the third Text: the text counted until it stopped.
      final Expansion stopped = _runtime(
        _column,
        data: _data(3, 'abcd'),
        limits: CraftLimits(maxTextUnits: 11),
        incremental: incremental,
      ).expand();
      expect(_kinds(stopped), <ExpansionErrorKind>[
        ExpansionErrorKind.textExceeded,
      ]);
      expect(stopped.text, 12);
      // A reused expansion counts the same.
      runtime.data = _data(3, 'abcd');
      expect(runtime.expand().text, 12);
    }
  });

  test('the text at the default limits, exactly and one beyond', () {
    // 3,125 texts of 64 code units are exactly 200,000.
    final String row = 'a' * 64;
    final Expansion within = _runtime(_column, data: _data(3125, row)).expand();
    expect(within.errors, isEmpty);
    expect(within.text, 200000);
    expect(
      _kinds(_runtime(_column, data: _data(3126, row)).expand()),
      <ExpansionErrorKind>[ExpansionErrorKind.textExceeded],
    );
    expect(
      _runtime(_column, data: _data(1, 'a' * 8192)).expand().errors,
      isEmpty,
    );
    expect(
      _kinds(_runtime(_column, data: _data(1, 'a' * 8193)).expand()),
      <ExpansionErrorKind>[ExpansionErrorKind.textTooLong],
    );
  });

  test('a failed call is located and its message does not copy the text', () {
    final Expansion e = _runtime(
      'widget root = Column(children: [Text(text: data.s)]);',
      data: <String, Object>{'s': 'a' * 60000},
      limits: CraftLimits(maxTextLength: 4096),
    ).expand();
    final ExpansionError error = e.errors.single;
    expect(error.kind, ExpansionErrorKind.textTooLong);
    expect(error.path, <Object>['children', 0]);
    expect(error.node.message.length, lessThan(200));
    expect(error.node.message, contains('60000'));
  });

  test('metadata whose text is no list lists nothing, and is read when the '
      'library is registered', () {
    final Expansion none = _runtime(
      'widget root = Text(text: data.s);',
      data: <String, Object>{'s': 'a' * 5000},
      core: _Core('text'),
    ).expand();
    expect(none.errors, isEmpty);
    expect(none.text, 0);
    final List<Object> listed = <Object>[];
    final CraftRuntime runtime = _runtime(
      'widget root = Text(text: data.s);',
      data: <String, Object>{'s': 'a' * 5000},
      limits: CraftLimits(maxTextLength: 4096),
      core: _Core(listed),
    );
    listed.add('text');
    expect(runtime.expand().errors, isEmpty);
  });

  test('text arguments listed in metadata decoded from JSON count', () {
    final Expansion e = _runtime(
      'widget root = Text(text: data.s);',
      data: <String, Object>{'s': 'a' * 5000},
      limits: CraftLimits(maxTextLength: 4096),
      core: _JsonCore(),
    ).expand();
    expect(_kinds(e), <ExpansionErrorKind>[ExpansionErrorKind.textTooLong]);
  });

  test('an expansion that reuses counts text with the metadata registered '
      'now', () {
    for (final String source in <String>[
      'widget root = Column(children: [A()]);\nwidget A = Text(text: data.s);',
      'widget root = Text(text: data.s);',
    ]) {
      for (final bool incremental in <bool>[true, false]) {
        final CraftRuntime runtime = _runtime(
          source,
          data: <String, Object>{'s': 'abcde'},
          limits: CraftLimits(maxTextLength: 4),
          core: _Core(const <Object>[]),
          incremental: incremental,
        );
        expect(runtime.expand().errors, isEmpty);
        runtime.registry.setPrimitiveLibrary(_core, _Core());
        expect(_kinds(runtime.expand()), <ExpansionErrorKind>[
          ExpansionErrorKind.textTooLong,
        ], reason: '$source, incremental: $incremental');
        runtime.registry.setPrimitiveLibrary(_core, _Core(const <Object>[]));
        expect(runtime.expand().errors, isEmpty);
      }
    }
  });

  test('a builder output counts against the budget a host gives it', () {
    final CraftRuntime runtime = _runtime(
      'widget root = Column(children: [Text(text: "ab")], item: (i) => '
      'Text(text: i.t));',
      limits: CraftLimits(maxTextUnits: 10),
    );
    final BuilderNode item =
        (runtime.expand().root as WidgetNode).arguments['item']! as BuilderNode;
    Expansion build(ExpansionBudget? budget, {String t = 'abcdef'}) => runtime
        .expandBuilder(item, 0, <String, Object?>{'t': t}, budget: budget);
    expect(build(null).errors, isEmpty);
    expect(
      build(const ExpansionBudget(steps: 1000, nodes: 1000, text: 6)).text,
      6,
    );
    // A budget above the limits is the limits.
    final Expansion beyond = build(
      const ExpansionBudget(steps: 1000000, nodes: 1000000, text: 1000000),
      t: 'a' * 11,
    );
    expect((beyond.root as ErrorNode).message, contains('10 code units'));
    final Expansion stopped = build(
      const ExpansionBudget(steps: 1000, nodes: 1000, text: 5),
    );
    expect((stopped.root as ErrorNode).kind, ExpansionErrorKind.textExceeded);
    expect((stopped.root as ErrorNode).message, contains('5 code units'));
    expect(
      () => build(const ExpansionBudget(steps: -1, nodes: 1000, text: 1000)),
      throwsArgumentError,
    );
  });

  group('amplified text at the default limits is quick', () {
    setUpAll(() => _runtime(_column, data: _data(100, 'a')).expand());

    test('250 texts of one 16,000-character string', () {
      // The host's conversion of the data is left out of the time.
      final CraftRuntime runtime = _runtime(
        _column,
        data: _data(250, 'W' * 16000),
      );
      final Stopwatch watch = Stopwatch()..start();
      final Expansion e = runtime.expand();
      expect(watch.elapsed, lessThan(timeBound(500)));
      // Each string is longer than maxTextLength, so each call fails.
      expect(
        _kinds(e),
        List<ExpansionErrorKind>.filled(250, ExpansionErrorKind.textTooLong),
      );
      expect(e.text, 0);
    });

    test('a text argument holding 60,000 strings', () {
      // 60,000 × 4 = 240,000 code units.
      // The host's conversion of the data is left out of the time.
      final CraftRuntime runtime = _runtime(
        'widget root = Text(text: data.items);',
        data: <String, Object>{
          'items': List<String>.generate(60000, (int i) => 'aaaa'),
        },
      );
      final Stopwatch watch = Stopwatch()..start();
      final Expansion e = runtime.expand();
      expect(watch.elapsed, lessThan(timeBound(500)));
      expect(_kinds(e), <ExpansionErrorKind>[ExpansionErrorKind.textExceeded]);
    });

    test('one string placed in many text arguments of one call', () {
      // The host's conversion of the data is left out of the time.
      final CraftRuntime runtime = _runtime(
        'widget root = Column(children: [...for i in data.items: '
        'Text(text: [data.s, data.s, data.s, data.s])]);',
        data: _data(20000, 'W' * 4096),
      );
      final Stopwatch watch = Stopwatch()..start();
      final Expansion e = runtime.expand();
      expect(watch.elapsed, lessThan(timeBound(500)));
      expect(_kinds(e), <ExpansionErrorKind>[ExpansionErrorKind.textExceeded]);
    });
  });
}
