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

// The bounds on a LazyList's builder outputs: items take at least one pixel
// along the axis (craft_building_blocks requirement 6), and the outputs
// built in one frame share one budget (craft_limits requirement 8).

import 'dart:math';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../../harness.dart';

/// Timing bounds are five times looser on the web.
final int _scale =
    identical(1, 1.0) || const bool.fromEnvironment('dart.tool.dart2wasm')
    ? 5
    : 1;

int _built() => find.byType(Text, skipOffstage: false).evaluate().length;

/// [n] items of the form `{t: "i<index>"}`, and a string of [big] bytes.
Map<String, Object?> _items(int n, {int big = 0}) => <String, Object?>{
  'big': 'a' * big,
  'items': <Object>[
    for (int i = 0; i < n; i++) <String, Object>{'t': 'i$i'},
  ],
};

/// Renders a list once, so that timings leave out the warm-up of the code.
Future<void> _warmUp(WidgetTester tester) => render(
  tester,
  'widget root = LazyList(items: data.items, '
  'builder: (item) => Box(height: 0, child: Text(text: item.t)));',
  data: _items(1000),
);

void main() {
  testWidgets('zero-height items whose outputs are costly build within a '
      'budget per frame', (WidgetTester tester) async {
    await _warmUp(tester);
    // Each output takes about 64,000 steps: building all 1,000 items in one
    // frame took about 10 s.
    final Stopwatch watch = Stopwatch()..start();
    final Rendered r = await render(tester, '''
widget root = LazyList(
  items: data.items,
  builder: (item) => Box(height: 0, child: Text(text: length(value: split(value: data.big, separator: "")))),
);
''', data: _items(1000, big: 60000));
    expect(watch.elapsedMilliseconds, lessThan(1000 * _scale));
    // Two frames (pumpWidget and pump), each over the budget after its
    // second output.
    int built = _built();
    expect(built, inInclusiveRange(2, 4));
    for (int frame = 0; frame < 3; frame++) {
      watch.reset();
      await tester.pump();
      expect(watch.elapsedMilliseconds, lessThan(500 * _scale));
      expect(_built(), greaterThan(built), reason: 'later frames go on');
      built = _built();
    }
    expect(find.text('60000', skipOffstage: false), findsNWidgets(built));
    expect(r.errors, isEmpty);
  });

  testWidgets('many zero-height items fill the view at one pixel each', (
    WidgetTester tester,
  ) async {
    await _warmUp(tester);
    final Stopwatch watch = Stopwatch()..start();
    final Rendered r = await render(
      tester,
      'widget root = LazyList(items: data.items, '
      'builder: (item) => Box(height: 0, child: Text(text: item.t)));',
      data: _items(20000),
    );
    expect(watch.elapsedMilliseconds, lessThan(5000 * _scale));
    // The 600 pixels of the view and the cache extent's 250 beyond.
    expect(_built(), inInclusiveRange(600, 900));
    expect(find.text('i19999', skipOffstage: false), findsNothing);
    expect(
      tester.getSize(
        find
            .ancestor(of: find.text('i0'), matching: find.byType(Padding))
            .first,
      ),
      const Size(400, 1),
    );
    expect(r.errors, isEmpty);
  });

  testWidgets('zero-width items of a horizontal list take one pixel each', (
    WidgetTester tester,
  ) async {
    final Rendered r = await render(
      tester,
      'widget root = LazyList(items: data.items, direction: "horizontal", '
      'builder: (item) => Box(width: 0, child: Text(text: item.t)));',
      data: _items(5000),
    );
    expect(_built(), inInclusiveRange(400, 700));
    expect(
      tester.getSize(
        find
            .ancestor(of: find.text('i0'), matching: find.byType(Padding))
            .first,
      ),
      const Size(1, 600),
    );
    expect(r.errors, isEmpty);
  });

  testWidgets('an ordinary list builds every item in view in its first frame', (
    WidgetTester tester,
  ) async {
    final Rendered r = await render(
      tester,
      'widget root = LazyList(items: data.items, '
      'builder: (item) => Box(height: 50, child: Text(text: item.t)));',
      data: _items(1000),
    );
    expect(_built(), inInclusiveRange(12, 20));
    expect(tester.binding.hasScheduledFrame, isFalse, reason: 'none deferred');
    expect(r.errors, isEmpty);
  });

  testWidgets('outputs beyond the frame budget build in later frames, keeping '
      'what they showed', (WidgetTester tester) async {
    // 12 items in view, each output about 30,000 steps: three or four fit
    // the budget of a frame.
    final Rendered r = await render(tester, '''
widget root = LazyList(
  items: data.items,
  builder: (item) => Box(height: 50, child: Text(text: concat(a: item.t, b: length(value: split(value: data.big, separator: ""))))),
);
''', data: _items(12, big: 30000));
    expect(_built(), inInclusiveRange(4, 8));
    await tester.pumpAndSettle();
    expect(_built(), 12);
    expect(find.text('i11'), findsNothing);
    expect(find.text('i1130000'), findsOneWidget);

    // New data: the outputs not built again yet keep their old widgets.
    r.runtime.data = <String, Object?>{
      'big': 'a' * 30000,
      'items': <Object>[
        for (int i = 0; i < 12; i++) <String, Object>{'t': 'n$i'},
      ],
    };
    await tester.pump();
    expect(_built(), 12, reason: 'nothing flashes empty');
    expect(find.text('n030000'), findsOneWidget);
    expect(find.text('i1130000'), findsOneWidget);
    await tester.pumpAndSettle();
    expect(find.text('n1130000'), findsOneWidget);
    expect(r.errors, isEmpty);
  });

  testWidgets('random lists of small extents and costly outputs stay bounded '
      'per frame', (WidgetTester tester) async {
    await _warmUp(tester);
    final Random random = Random(9);
    for (int run = 0; run < 8; run++) {
      final int n = 1 + random.nextInt(3000);
      final bool horizontal = random.nextBool();
      final num extent = <num>[0, 0.25, 1, 20][random.nextInt(4)];
      final int big = <int>[0, 1000, 30000, 60000][random.nextInt(4)];
      final String size = horizontal ? 'width' : 'height';
      final String what = '$n items, $size $extent, output over $big bytes';
      final Stopwatch watch = Stopwatch()..start();
      final Rendered r = await render(tester, '''
widget root = LazyList(
  items: data.items,
  direction: "${horizontal ? 'horizontal' : 'vertical'}",
  builder: (item) => Box($size: $extent, child: Text(text: concat(a: item.t, b: length(value: split(value: data.big, separator: ""))))),
);
''', data: _items(n, big: big));
      expect(watch.elapsedMilliseconds, lessThan(2000 * _scale), reason: what);
      for (int frame = 0; frame < 2; frame++) {
        watch.reset();
        await tester.pump();
        expect(
          watch.elapsedMilliseconds,
          lessThan(1000 * _scale),
          reason: what,
        );
      }
      // The view's length and the cache extent's 250 pixels beyond.
      expect(_built(), lessThanOrEqualTo(min(n, 900)), reason: what);
      expect(r.errors, isEmpty, reason: what);
      await tester.pumpWidget(const SizedBox());
    }
  }, timeout: const Timeout(Duration(minutes: 2)));
}
