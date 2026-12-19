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

// Grid (craft_building_blocks requirement 5).

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../../harness.dart';

void main() {
  group('Grid', () {
    String cells(int n) => <String>[
      for (int i = 1; i <= n; i++)
        'Box(color: "#00000$i", child: ${sized('#0000A$i', 10, 10 * i)})',
    ].join(', ');

    testWidgets('as many columns as fit, rows as tall as their tallest cell', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Grid(minColumnWidth: 120, gap: 10, runGap: 5, children: [${cells(4)}]);
      ''');
      // floor((400 + 10) / (120 + 10)) = 3 columns of (400 - 20) / 3.
      const double track = 380 / 3;
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(0, 0, track, 10));
      expect(
        boxRect(tester, '#000002'),
        const Rect.fromLTWH(track + 10, 0, track, 20),
      );
      expect(
        boxRect(tester, '#000003'),
        const Rect.fromLTWH(2 * track + 20, 0, track, 30),
      );
      expect(boxRect(tester, '#000004'), const Rect.fromLTWH(0, 35, track, 40));
      expect(
        tester.getSize(
          find.byWidgetPredicate(
            (Widget w) => '${w.runtimeType}' == 'GridLayout',
          ),
        ),
        const Size(400, 75),
      );
    });

    testWidgets('the gap counts once less than the columns', (
      WidgetTester tester,
    ) async {
      await render(
        tester,
        'widget root = Grid(minColumnWidth: 195, gap: 10, children: [${cells(2)}]);',
      );
      // floor((400 + 10) / (195 + 10)) = 2 columns, of (400 - 10) / 2.
      expect(boxRect(tester, '#000002'), const Rect.fromLTWH(205, 0, 195, 20));
    });

    testWidgets('fewer children than columns share the width', (
      WidgetTester tester,
    ) async {
      await render(
        tester,
        'widget root = Grid(minColumnWidth: 50, gap: 10, children: [${cells(2)}]);',
      );
      expect(boxRect(tester, '#000002'), const Rect.fromLTWH(205, 0, 195, 20));
    });

    testWidgets('one column when the minimum does not fit; 200 by default', (
      WidgetTester tester,
    ) async {
      await render(tester, 'widget root = Grid(children: [${cells(3)}]);');
      // floor(400 / 200) = 2 columns.
      expect(boxRect(tester, '#000002'), const Rect.fromLTWH(200, 0, 200, 20));
      expect(boxRect(tester, '#000003'), const Rect.fromLTWH(0, 20, 200, 30));
    });

    testWidgets('a minimum too small to divide by gives a column a child', (
      WidgetTester tester,
    ) async {
      // (400 + 0) / 5e-324 is beyond the largest double.
      await render(
        tester,
        'widget root = Grid(minColumnWidth: 5e-324, children: [${cells(3)}]);',
      );
      expect(tester.takeException(), isNull);
      const double track = 400 / 3;
      expect(
        boxRect(tester, '#000003'),
        const Rect.fromLTWH(2 * track, 0, track, 30),
      );
    });

    testWidgets('a fixed width keeps its width in its cell', (
      WidgetTester tester,
    ) async {
      await render(
        tester,
        'widget root = Grid(minColumnWidth: 400, children: [${sized('#000001', 30, 10)}]);',
      );
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(0, 0, 30, 10));
    });

    testWidgets('without a maximum width, one column as wide as the widest', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = ScrollView(direction: "horizontal", child: Grid(gap: 10, runGap: 2, children: [Box(color: "#000001", child: ${sized('#0000A1', 30, 10)}), ${sized('#000002', 70, 10)}]));
      ''');
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(0, 0, 70, 10));
      expect(boxRect(tester, '#000002'), const Rect.fromLTWH(0, 12, 70, 10));
    });

    testWidgets('answers intrinsic sizes', (WidgetTester tester) async {
      await render(tester, '''
        widget root = Row(crossAxisAlignment: "stretch", children: [Grid(minColumnWidth: 150, children: [${cells(3)}]), Box(width: 10, color: "#0000F1")]);
      ''');
      expect(tester.takeException(), isNull);
      expect(
        boxRect(tester, '#0000F1').height,
        60,
        reason: 'one column, 10 + 20 + 30',
      );
    });
  });

  group('Grid minimum column width', () {
    testWidgets('0 takes the default, with gap 0 too', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Grid(minColumnWidth: 0, gap: 0, children: [Box(color: "#000001", height: 5), Box(color: "#000002", height: 5), Box(color: "#000003", height: 5)]);
      ''');
      expect(tester.takeException(), isNull);
      expect(boxRect(tester, '#000002'), const Rect.fromLTWH(200, 0, 200, 5));
      expect(boxRect(tester, '#000003'), const Rect.fromLTWH(0, 5, 200, 5));
    });
  });
}
