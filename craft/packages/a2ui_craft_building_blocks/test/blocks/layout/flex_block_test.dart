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

// Row and Column (craft_building_blocks requirement 4).

import 'package:a2ui_craft_building_blocks/src/flex.dart' show BlockFlex;
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../../harness.dart';

void main() {
  group('Row and Column', () {
    testWidgets('hug both axes, start-aligned, with the gap between', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Box(color: "#000001", child: Row(gap: 5, children: [
          ${sized('#000002', 30, 10)}, ${sized('#000003', 20, 40)},
        ]));
      ''');
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(0, 0, 55, 40));
      expect(boxRect(tester, '#000002'), const Rect.fromLTWH(0, 0, 30, 10));
      expect(boxRect(tester, '#000003'), const Rect.fromLTWH(35, 0, 20, 40));
    });

    testWidgets('a Column stacks vertically', (WidgetTester tester) async {
      await render(tester, '''
        widget root = Column(gap: 4, children: [${sized('#000002', 30, 10)}, ${sized('#000003', 20, 40)}]);
      ''');
      expect(boxRect(tester, '#000002'), const Rect.fromLTWH(0, 0, 30, 10));
      expect(boxRect(tester, '#000003'), const Rect.fromLTWH(0, 14, 20, 40));
    });

    for (final (String align, double y) in <(String, double)>[
      ('start', 0),
      ('center', 15),
      ('end', 30),
      ('unknown', 0),
    ]) {
      testWidgets('crossAxisAlignment $align', (WidgetTester tester) async {
        await render(tester, '''
          widget root = Row(crossAxisAlignment: "$align", children: [${sized('#000002', 30, 10)}, ${sized('#000003', 20, 40)}]);
        ''');
        expect(boxRect(tester, '#000002').top, y);
      });
    }

    for (final (String align, List<double> xs) in <(String, List<double>)>[
      ('start', <double>[0, 10]),
      ('center', <double>[40, 50]),
      ('end', <double>[80, 90]),
      ('spaceBetween', <double>[0, 90]),
      ('spaceAround', <double>[20, 70]),
      ('spaceEvenly', <double>[26.666666666666668, 63.333333333333336]),
    ]) {
      testWidgets('mainAxisAlignment $align in a fixed width', (
        WidgetTester tester,
      ) async {
        await render(tester, '''
          widget root = Row(width: 100, mainAxisAlignment: "$align", children: [${sized('#000002', 10, 10)}, ${sized('#000003', 10, 10)}]);
        ''');
        expect(boxRect(tester, '#000002').left, moreOrLessEquals(xs[0]));
        expect(boxRect(tester, '#000003').left, moreOrLessEquals(xs[1]));
      });
    }

    testWidgets('fill takes the maximum the parent allows', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Box(color: "#000001", child: Row(width: "fill", height: "fill", mainAxisAlignment: "end", crossAxisAlignment: "end", children: [${sized('#000002', 10, 10)}]));
      ''');
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(0, 0, 400, 600));
      expect(boxRect(tester, '#000002'), const Rect.fromLTWH(390, 590, 10, 10));
    });

    testWidgets('fill without a maximum hugs', (WidgetTester tester) async {
      await render(tester, '''
        widget root = ScrollView(direction: "horizontal", child: Box(color: "#000001", child: Row(width: "fill", children: [${sized('#000002', 10, 10)}])));
      ''');
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(0, 0, 10, 10));
    });

    testWidgets('stretch stretches content-sized children to the widest', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Column(width: "hug", crossAxisAlignment: "stretch", children: [
          Box(color: "#000001", child: ${sized('#000002', 10, 10)}),
          ${sized('#000003', 50, 5)},
          ${sized('#000004', 20, 5)},
        ]);
      ''');
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(0, 0, 50, 10));
      expect(
        boxRect(tester, '#000002'),
        const Rect.fromLTWH(0, 0, 10, 10),
        reason: 'a stretched Box does not stretch its child',
      );
      expect(
        boxRect(tester, '#000004'),
        const Rect.fromLTWH(0, 15, 20, 5),
        reason: 'a fixed size is not stretched',
      );
    });

    testWidgets('stretch in a fixed cross size takes that size', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Row(height: 30, crossAxisAlignment: "stretch", children: [Box(width: 10, color: "#000001")]);
      ''');
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(0, 0, 10, 30));
    });

    testWidgets('flex Boxes share the free space by their flex', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Row(width: 200, children: [
          Box(flex: 1, height: 10, color: "#000001"),
          Box(flex: 3, height: 10, color: "#000002"),
          ${sized('#000003', 40, 10)},
        ]);
      ''');
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(0, 0, 40, 10));
      expect(boxRect(tester, '#000002'), const Rect.fromLTWH(40, 0, 120, 10));
      expect(boxRect(tester, '#000003'), const Rect.fromLTWH(160, 0, 40, 10));
    });

    testWidgets('a Row with a flex child takes the maximum width', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Column(children: [Row(children: [${sized('#000003', 40, 10)}, Box(flex: 1, height: 10, color: "#000001")])]);
      ''');
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(40, 0, 360, 10));
    });

    testWidgets('flex in a Column', (WidgetTester tester) async {
      await render(tester, '''
        widget root = Column(height: 100, children: [Box(flex: 1, width: 10, color: "#000001"), ${sized('#000003', 10, 40)}]);
      ''');
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(0, 0, 10, 60));
    });

    testWidgets('flex is ignored without a maximum along the axis', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = ScrollView(direction: "horizontal", child: Row(children: [Box(flex: 1, color: "#000001", child: ${sized('#000002', 25, 10)})]));
      ''');
      expect(tester.takeException(), isNull);
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(0, 0, 25, 10));
    });

    testWidgets('flex outside a Row or Column does nothing', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Stack(children: [Box(flex: 2, color: "#000001", child: ${sized('#000002', 25, 10)})]);
      ''');
      expect(tester.takeException(), isNull);
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(0, 0, 25, 10));
    });

    testWidgets('a fixed size keeps its size and overflows a narrower parent', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Box(width: 100, color: "#000001", child: Box(width: 150, height: 10, color: "#000002"));
      ''');
      expect(tester.takeException(), isNull);
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(0, 0, 100, 10));
      expect(boxRect(tester, '#000002'), const Rect.fromLTWH(0, 0, 150, 10));
    });
  });

  group('more Row and Column checks', () {
    testWidgets('dry layout and intrinsic height agree with layout', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Row(gap: 10, children: [Text(text: "aaaa bbbb cccc dddd eeee ffff gggg hhhh"), ${sized('#000001', 40, 10)}, Box(flex: 1, height: 5)]);
      ''');
      final RenderBox flex = tester.renderObject(
        find.byWidgetPredicate((Widget w) => w is BlockFlex),
      );
      const BoxConstraints loose = BoxConstraints(maxWidth: 400);
      expect(flex.size, const Size(400, 48));
      expect(flex.getDryLayout(loose), flex.size);
      expect(flex.getMaxIntrinsicHeight(400), 48);
      expect(flex.getMinIntrinsicHeight(400), 48);
    });

    testWidgets('a stretching Row is as tall as its wrapped text', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Row(crossAxisAlignment: "stretch", children: [Text(text: "aaaa bbbb cccc dddd eeee ffff gggg hhhh"), Box(width: 10, color: "#000001")]);
      ''');
      expect(tester.getSize(find.byType(Text)), const Size(390, 48));
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(390, 0, 10, 48));
    });

    testWidgets('texts in a too short Column keep their height', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Column(height: 30, children: [Text(text: "a"), Text(text: "b")]);
      ''');
      expect(tester.getRect(find.text('a')).height, 24);
      expect(
        tester.getRect(find.text('b')),
        const Rect.fromLTWH(0, 24, 16, 24),
      );
    });

    testWidgets('a Box puts its child at the top start by default', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Box(width: 100, height: 50, child: ${sized('#000001', 10, 10)});
      ''', direction: TextDirection.rtl);
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(390, 0, 10, 10));
    });
  });
}
