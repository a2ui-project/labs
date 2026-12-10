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

// The text an expansion gives the blocks to lay out is bounded (craft_limits
// requirement 11): a tree far within maxSteps and maxNodes that shows
// megabytes of text used to freeze the view for seconds.

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../harness.dart';
import '../../time_bound.dart';

const String _column = '''
widget root = ScrollView(child: Column(children: [
  ...for i in data.items: Text(text: data.body),
]));
''';

/// [n] items and a body of [length] characters.
Map<String, Object> _data(int n, int length) => <String, Object>{
  'body': 'W' * length,
  'items': List<int>.generate(n, (int i) => i),
};

int _texts(int length) =>
    find.text('W' * length, skipOffstage: false).evaluate().length;

List<ExpansionErrorKind> _kinds(Rendered r) => <ExpansionErrorKind>[
  for (final Object e in r.errors)
    if (e is ExpansionError) e.kind,
];

/// Renders a short text once, so that timings leave out the warm-up.
Future<void> _warmUp(WidgetTester tester) => render(
  tester,
  'widget root = Column(children: [Text(text: "a"), Text(text: "b")]);',
);

void main() {
  testWidgets('a Column of 250 texts of one 16,000-character string renders '
      'quickly', (WidgetTester tester) async {
    await _warmUp(tester);
    // Laying out all of them took about 6 s.
    final Stopwatch watch = Stopwatch()..start();
    final Rendered r = await render(tester, _column, data: _data(250, 16000));
    await tester.pump();
    expect(watch.elapsed, lessThan(timeBound(1000)));
    expect(_texts(16000), 0);
    // Each string is longer than maxTextLength, 8,192.
    expect(
      _kinds(r),
      List<ExpansionErrorKind>.filled(250, ExpansionErrorKind.textTooLong),
    );
  });

  testWidgets('250 texts of 4,096 characters stop the expansion quickly', (
    WidgetTester tester,
  ) async {
    await _warmUp(tester);
    final Stopwatch watch = Stopwatch()..start();
    final Rendered r = await render(tester, _column, data: _data(250, 4096));
    await tester.pump();
    expect(watch.elapsed, lessThan(timeBound(1000)));
    expect(_texts(4096), 0);
    expect(_kinds(r), <ExpansionErrorKind>[ExpansionErrorKind.textExceeded]);
  });

  testWidgets('texts within the limits all render', (
    WidgetTester tester,
  ) async {
    await _warmUp(tester);
    final Stopwatch watch = Stopwatch()..start();
    // 9 × 4,096 = 36,864 code units, within 40,000.
    final Rendered r = await render(tester, _column, data: _data(9, 4096));
    await tester.pump();
    expect(watch.elapsed, lessThan(timeBound(1000)));
    expect(_texts(4096), 9);
    expect(r.errors, isEmpty);
  });

  testWidgets('a LazyList of long texts lays out a bounded text per frame', (
    WidgetTester tester,
  ) async {
    await _warmUp(tester);
    final Stopwatch watch = Stopwatch()..start();
    final Rendered r = await render(tester, '''
widget root = LazyList(
  items: data.items,
  builder: (i) => Box(height: 0, child: Text(text: data.body)),
);
''', data: _data(1000, 4096));
    // Two frames of outputs that each place an unbreakable 4,096-character
    // word; without the text budget, the first built every item in view.
    expect(watch.elapsed, lessThan(timeBound(2000)));
    // Each output places 4,096 code units; a frame stops building outputs
    // once they have placed 200,000, after the 49th (two frames so far).
    int built = _texts(4096);
    expect(built, inInclusiveRange(49, 98));
    for (int frame = 0; frame < 3; frame++) {
      watch.reset();
      await tester.pump();
      expect(watch.elapsed, lessThan(timeBound(500)));
      expect(_texts(4096), greaterThan(built), reason: 'later frames go on');
      built = _texts(4096);
    }
    expect(r.errors, isEmpty);
  });

  testWidgets('every text argument of the blocks counts', (
    WidgetTester tester,
  ) async {
    // Each block given one string one code unit longer than maxTextLength
    // in each text argument is an error node; the same call with a string
    // at the limit is not.
    final Map<String, String> calls = <String, String>{
      'Text': 'Text(text: X)',
      'Image': 'Image(url: "", label: X)',
      'Icon': 'Icon(name: "send", label: X)',
      'Button': 'Button(label: X)',
      'TextInput value': 'TextInput(value: X)',
      'TextInput label': 'TextInput(label: X)',
      'TextInput placeholder': 'TextInput(placeholder: X)',
      'Checkbox': 'Checkbox(label: X)',
      'Switch': 'Switch(label: X)',
      'Radio': 'Radio(label: X)',
      'Slider': 'Slider(label: X)',
      'Select label': 'Select(label: X)',
      'Select options': 'Select(options: [{value: "v", label: X}])',
      'Select placeholder': 'Select(placeholder: X)',
      'DatePicker': 'DatePicker(label: X)',
    };
    for (final MapEntry<String, String> call in calls.entries) {
      for (final int length in <int>[4096, 4097]) {
        final Rendered r = await render(
          tester,
          'widget root = ${call.value.replaceFirst('X', 'data.s')};',
          data: <String, Object>{'s': 'a' * length},
          limits: CraftLimits(maxTextLength: 4096),
        );
        await tester.pump();
        expect(
          _kinds(r),
          length > 4096
              ? <ExpansionErrorKind>[ExpansionErrorKind.textTooLong]
              : isEmpty,
          reason: '${call.key} with $length code units',
        );
      }
    }
    // Arguments that are no text are not counted.
    final Rendered r = await render(
      tester,
      'widget root = Image(url: data.s, label: "x");',
      data: <String, Object>{'s': 'a' * 5000},
      limits: CraftLimits(maxTextLength: 4096),
    );
    await tester.pump();
    expect(_kinds(r), isEmpty);
  });

  testWidgets('a host raises and lowers both limits', (
    WidgetTester tester,
  ) async {
    Future<List<ExpansionErrorKind>> texts(
      int n,
      int length,
      CraftLimits? limits,
    ) async {
      final Rendered r = await render(
        tester,
        _column,
        data: <String, Object>{
          'body': _prose(length),
          'items': List<int>.generate(n, (int i) => i),
        },
        limits: limits,
      );
      await tester.pump();
      return _kinds(r);
    }

    const List<ExpansionErrorKind> none = <ExpansionErrorKind>[];
    const List<ExpansionErrorKind> tooLong = <ExpansionErrorKind>[
      ExpansionErrorKind.textTooLong,
    ];
    const List<ExpansionErrorKind> exceeded = <ExpansionErrorKind>[
      ExpansionErrorKind.textExceeded,
    ];
    final CraftLimits lower = CraftLimits(maxTextLength: 10, maxTextUnits: 25);
    expect(await texts(2, 10, lower), none);
    expect(await texts(3, 10, lower), exceeded);
    expect(await texts(1, 11, lower), tooLong);
    // Beyond the defaults (and maxStringBytes, which bounds every string
    // value): one text of 70,000 code units, and 240,000 in 30 texts.
    final CraftLimits higher = CraftLimits(
      maxStringBytes: 1 << 20,
      maxTextLength: 100000,
      maxTextUnits: 300000,
    );
    final CraftLimits longStrings = CraftLimits(maxStringBytes: 1 << 20);
    expect(await texts(1, 70000, longStrings), tooLong);
    expect(await texts(1, 70000, higher), none);
    expect(await texts(30, 8000, null), exceeded);
    expect(await texts(30, 8000, higher), none);
    expect(find.text(_prose(8000), skipOffstage: false), findsNWidgets(30));
  });

  testWidgets('a TextInput keeps its text within maxTextLength', (
    WidgetTester tester,
  ) async {
    const String field = '''
widget root {v: ""} = Column(children: [
  TextInput(value: state.v, onChanged: set state.v = event.value),
  Text(text: length(value: state.v)),
]);
''';
    final Rendered r = await render(
      tester,
      field,
      limits: CraftLimits(maxTextLength: 10),
    );
    await tester.enterText(find.byType(EditableText), 'a' * 25);
    await tester.pump();
    expect(find.text('a' * 10), findsOneWidget);
    expect(find.text('10'), findsOneWidget);
    // A surrogate pair is not split at the limit.
    await tester.enterText(find.byType(EditableText), '${'b' * 9}\u{1F600}');
    await tester.pump();
    expect(find.text('b' * 9), findsOneWidget);
    expect(r.errors, isEmpty);
    // The default is the host's maxTextLength, with or without maxLength.
    await render(tester, field);
    await tester.enterText(find.byType(EditableText), 'c' * 10000);
    await tester.pump();
    expect(find.text('8192'), findsOneWidget);
  });
}

/// Words of prose, [length] code units long.
String _prose(int length) =>
    ('lorem ipsum dolor sit amet ' * (length ~/ 27 + 1)).substring(0, length);
