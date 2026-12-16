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
import 'package:flutter/rendering.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../harness.dart';
import '../../time_bound.dart';

const String _column = '''
widget root = ScrollView(child: Column(children: [
  ...for i in data.items: Text(text: data.body),
]));
''';

/// A Column of [call] in a Box [width] pixels wide for each of
/// `data.items`.
String _narrow(String call, {int width = 1}) =>
    '''
widget root = ScrollView(child: Column(children: [
  ...for i in data.items: Box(width: $width, child: $call),
]));
''';

/// [n] items and a body of [length] characters.
Map<String, Object> _data(int n, int length) => <String, Object>{
  'body': 'W' * length,
  'items': List<int>.generate(n, (int i) => i),
};

/// The texts showing [length] `W`s, which the blocks show with zero-width
/// spaces and announce as they are.
int _texts(int length) => find
    .byWidgetPredicate(
      (Widget w) => w is Text && (w.semanticsLabel ?? w.data) == 'W' * length,
      skipOffstage: false,
    )
    .evaluate()
    .length;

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

  testWidgets('a LazyList of long texts shows a bounded text', (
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
    // Each output places 4,096 code units, and items take 1 pixel each, so
    // hundreds are in view: the outputs shown hold at most 200,000, the
    // 48 the first frame builds.
    expect(watch.elapsed, lessThan(timeBound(2000)));
    expect(_texts(4096), 48);
    for (int frame = 0; frame < 3; frame++) {
      watch.reset();
      await tester.pump(const Duration(milliseconds: 16));
      expect(watch.elapsed, lessThan(timeBound(500)));
      expect(_texts(4096), 48, reason: 'later frames show no more');
    }
    // The outputs left out wait for room instead of trying every frame.
    expect(tester.binding.hasScheduledFrame, isFalse);
    expect(r.errors, isEmpty);
  });

  testWidgets('the root and the outputs it shows share the text budget, '
      'in one frame and across frames', (WidgetTester tester) async {
    await _warmUp(tester);
    // The root places 12 x 8,000 = 96,000 code units, and each item of a
    // LazyList 2 x 8,000. Outputs used to get a fresh budget, and items of
    // 1 pixel added more each frame: 512,000 after the first two frames,
    // 576,000 after ten more.
    final Rendered r = await render(
      tester,
      '''
widget root = Column(children: [
  Box(height: 1, clip: true, child: Column(children: [
    ...for i in data.main: Text(text: data.s),
  ])),
  LazyList(height: 500, items: data.items, builder: (item) => Box(
    height: 1,
    clip: true,
    child: Column(children: [Text(text: data.s), Text(text: data.s)]),
  )),
]);
''',
      data: <String, Object>{
        's': 'Z' * 8000,
        'main': List<int>.filled(12, 1),
        'items': <Object>[
          for (int i = 0; i < 30; i++) <String, Object>{'id': 'it$i'},
        ],
      },
    );
    int shown() => <int>[
      for (final RenderParagraph p in tester.renderObjectList<RenderParagraph>(
        find.byType(RichText),
      ))
        p.text.toPlainText().replaceAll('\u200B', '').length,
    ].fold(0, (int a, int b) => a + b);
    // The root and six items: 96,000 + 6 x 16,000.
    expect(shown(), 192000);
    for (int frame = 0; frame < 10; frame++) {
      await tester.pump(const Duration(milliseconds: 16));
    }
    expect(shown(), 192000);
    expect(r.errors, isEmpty);
  });

  testWidgets('outputs shown give way when the root grows', (
    WidgetTester tester,
  ) async {
    const String source = '''
widget root = Column(children: [
  Box(height: 1, clip: true, child: Column(children: [
    ...for i in data.main: Text(text: data.s),
  ])),
  LazyList(height: 500, items: data.items, builder: (item) => Box(
    height: 1,
    clip: true,
    child: Column(children: [Text(text: data.s), Text(text: data.s)]),
  )),
]);
''';
    Map<String, Object> data(int main) => <String, Object>{
      's': 'Z' * 8000,
      'main': List<int>.filled(main, 1),
      'items': <Object>[
        for (int i = 0; i < 30; i++) <String, Object>{'id': 'it$i'},
      ],
    };
    final Rendered r = await render(tester, source, data: data(0));
    int shown() => <int>[
      for (final RenderParagraph p in tester.renderObjectList<RenderParagraph>(
        find.byType(RichText),
      ))
        p.text.toPlainText().replaceAll('\u200B', '').length,
    ].fold(0, (int a, int b) => a + b);
    // Twelve items of 16,000.
    expect(shown(), 192000);
    // The root now places 80,000: outputs that no longer fit stop showing
    // what they showed, instead of keeping 272,000 on screen.
    r.runtime.data = data(10);
    await tester.pumpAndSettle();
    expect(shown(), lessThanOrEqualTo(200000));
    expect(shown(), greaterThanOrEqualTo(80000 + 6 * 16000));
    expect(r.errors, isEmpty);
  });

  testWidgets('texts in boxes 1 pixel wide lay out a bounded number of '
      'lines quickly', (WidgetTester tester) async {
    await _warmUp(tester);
    // 24 strings of 8,192 code units are within maxTextLength and
    // maxTextUnits; one character a line, with each line reading the rest
    // of its word, laying them out took about 4 s.
    // Also no-break spaces, which end no run, and single grapheme clusters
    // of 8,192 code units: Hangul leading jamo and emoji joined by
    // zero-width joiners.
    for (final String body in <String>[
      'W' * 8192,
      'x\u00A0' * 4096,
      '\u1100' * 8192,
      '\u2764\u200D' * 4096,
    ]) {
      final Stopwatch watch = Stopwatch()..start();
      final Rendered r = await render(
        tester,
        _narrow('Text(text: data.body)'),
        data: <String, Object>{
          'body': body,
          'items': List<int>.generate(24, (int i) => i),
        },
      );
      final Duration elapsed = watch.elapsed;
      expect(r.errors, isEmpty);
      // At most 8 + 8,192 ÷ 4 lines of 24 pixels each, not 8,192.
      final List<double> heights = <double>[
        for (final Element e in find.byType(RichText).evaluate())
          tester.getSize(find.byWidget(e.widget)).height,
      ];
      expect(heights, hasLength(24));
      expect(heights, everyElement(lessThanOrEqualTo((8 + 2048) * 24.0)));
      if (body.startsWith('W')) {
        expect(heights, everyElement((8 + 2048) * 24.0));
      }
      expect(elapsed, lessThan(timeBound(500)), reason: body.substring(0, 2));
    }
  });

  testWidgets('labels and options in boxes 1 pixel wide lay out quickly', (
    WidgetTester tester,
  ) async {
    await _warmUp(tester);
    // The label's or option's width, beside the control or in the field.
    final Map<String, (String, int)> calls = <String, (String, int)>{
      'Checkbox': ('Checkbox(label: data.body)', 41),
      'Switch': ('Switch(label: data.body)', 53),
      'Radio': ('Radio(label: data.body)', 41),
      'TextInput': ('TextInput(label: data.body)', 1),
      'Select label': ('Select(label: data.body)', 1),
      'Select options': ('Select(options: [data.body], value: data.body)', 1),
      'Select placeholder': ('Select(placeholder: data.body)', 1),
      'TextInput placeholder': ('TextInput(placeholder: data.body)', 1),
      'DatePicker': ('DatePicker(label: data.body)', 1),
    };
    for (final MapEntry<String, (String, int)> call in calls.entries) {
      final Stopwatch watch = Stopwatch()..start();
      final Rendered r = await render(
        tester,
        _narrow(call.value.$1, width: call.value.$2),
        data: <String, Object>{
          'body': 'W' * 8192,
          'items': List<int>.generate(24, (int i) => i),
        },
      );
      final Duration elapsed = watch.elapsed;
      expect(r.errors, isEmpty, reason: call.key);
      // One character a line, 8 + 8,192 ÷ 4 lines at most, not 8,192.
      final Iterable<RenderParagraph> paragraphs = tester
          .renderObjectList<RenderParagraph>(find.byType(RichText))
          .where((RenderParagraph p) => p.text.toPlainText().length >= 8192);
      expect(paragraphs, isNotEmpty, reason: call.key);
      for (final RenderParagraph paragraph in paragraphs) {
        final TextPainter oneLine = TextPainter(
          text: TextSpan(text: 'W', style: paragraph.text.style),
          textScaler: paragraph.textScaler,
          textDirection: TextDirection.ltr,
        )..layout();
        expect(
          paragraph.size.height / oneLine.height,
          lessThanOrEqualTo(8 + 2048),
          reason: call.key,
        );
        oneLine.dispose();
      }
      // About 4 s before lines were bounded; 24 fields alone take 0.2 s.
      expect(elapsed, lessThan(timeBound(1000)), reason: call.key);
    }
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
