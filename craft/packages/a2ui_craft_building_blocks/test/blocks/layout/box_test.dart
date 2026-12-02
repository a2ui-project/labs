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

// Box (craft_building_blocks requirement 5).

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../../harness.dart';

void main() {
  group('Box', () {
    testWidgets('padding and border are inside the size', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Box(color: "#000001", border: 2, padding: [4, 8], child: ${sized('#000002', 10, 10)});
      ''');
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(0, 0, 30, 22));
      expect(boxRect(tester, '#000002'), const Rect.fromLTWH(10, 6, 10, 10));
    });

    testWidgets('padding with four sides, and a fixed size around it', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Box(width: 50, height: 40, color: "#000001", padding: [1, 2, 3, 4], child: ${sized('#000002', 10, 10)});
      ''');
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(0, 0, 50, 40));
      expect(boxRect(tester, '#000002'), const Rect.fromLTWH(4, 1, 10, 10));
    });

    testWidgets('margin is outside the size', (WidgetTester tester) async {
      await render(tester, '''
        widget root = Box(color: "#000003", child: Box(margin: 10, width: 20, height: 20, color: "#000001"));
      ''');
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(10, 10, 20, 20));
      expect(boxRect(tester, '#000003'), const Rect.fromLTWH(0, 0, 40, 40));
    });

    testWidgets('the border has its color and decorates the box', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Box(color: "#000001", cornerRadius: 6, border: {width: 3, color: "#80FF0000"}, child: ${sized('#000002', 10, 10)});
      ''');
      final BoxDecoration decoration =
          tester.widget<DecoratedBox>(boxColored('#000001')).decoration
              as BoxDecoration;
      expect(
        decoration.border,
        Border.all(width: 3, color: const Color(0x80FF0000)),
      );
      expect(decoration.borderRadius, BorderRadius.circular(6));
      expect(boxRect(tester, '#000002'), const Rect.fromLTWH(3, 3, 10, 10));
    });

    testWidgets('a border without a color takes the host outline color', (
      WidgetTester tester,
    ) async {
      await render(tester, 'widget root = Box(color: "#000001", border: 1);');
      final BoxDecoration decoration =
          tester.widget<DecoratedBox>(boxColored('#000001')).decoration
              as BoxDecoration;
      final BuildContext context = tester.element(boxColored('#000001'));
      expect(
        (decoration.border! as Border).top.color,
        Theme.of(context).colorScheme.outlineVariant,
      );
    });

    testWidgets('a bare Box paints nothing', (WidgetTester tester) async {
      await render(tester, '''
        widget root = Box(padding: 4, border: 0, color: "red", child: ${sized('#000002', 10, 10)});
      ''');
      expect(find.byType(DecoratedBox), findsOneWidget, reason: 'the child');
      expect(boxRect(tester, '#000002'), const Rect.fromLTWH(4, 4, 10, 10));
    });

    testWidgets('min and max clamp the size, min winning', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Column(children: [
          Box(minWidth: 50, minHeight: 20, color: "#000001", child: ${sized('#000002', 10, 10)}),
          Box(width: 100, maxWidth: 30, height: 5, color: "#000003"),
          Box(width: "fill", maxWidth: 70, height: 5, color: "#000004"),
          Box(minWidth: 60, maxWidth: 40, height: 5, color: "#000005"),
          Box(maxHeight: 5, color: "#000006", child: ${sized('#000007', 10, 10)}),
        ]);
      ''');
      expect(boxRect(tester, '#000001').size, const Size(50, 20));
      expect(boxRect(tester, '#000003').size, const Size(30, 5));
      expect(boxRect(tester, '#000004').size, const Size(70, 5));
      expect(boxRect(tester, '#000005').size, const Size(60, 5));
      expect(boxRect(tester, '#000006').size, const Size(10, 5));
    });

    for (final (String align, Offset at) in <(String, Offset)>[
      ('topStart', Offset.zero),
      ('topCenter', const Offset(45, 0)),
      ('topEnd', const Offset(90, 0)),
      ('centerStart', const Offset(0, 25)),
      ('center', const Offset(45, 25)),
      ('centerEnd', const Offset(90, 25)),
      ('bottomStart', const Offset(0, 50)),
      ('bottomCenter', const Offset(45, 50)),
      ('bottomEnd', const Offset(90, 50)),
      ('topLeft', Offset.zero),
      ('middle', Offset.zero),
    ]) {
      testWidgets('alignment $align', (WidgetTester tester) async {
        await render(tester, '''
          widget root = Box(width: 100, height: 60, alignment: "$align", child: ${sized('#000002', 10, 10)});
        ''');
        expect(boxRect(tester, '#000002').topLeft, at);
      });
    }

    testWidgets('opacity', (WidgetTester tester) async {
      await render(tester, '''
        widget root = Column(children: [Box(opacity: 0.25, child: ${sized('#000002', 10, 10)}), Box(opacity: 3, child: ${sized('#000003', 10, 10)})]);
      ''');
      expect(
        tester
            .widgetList<Opacity>(find.byType(Opacity))
            .map((Opacity o) => o.opacity),
        <double>[0.25, 1],
      );
    });

    testWidgets('values in the wrong format take the default', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Box(width: "wide", height: -5, padding: [1, 2, 3], margin: "big", color: "#000001", child: ${sized('#000002', 10, 10)});
      ''');
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(0, 0, 10, 10));
    });
  });

  group('Box clip', () {
    testWidgets('clips to the rounded corners, or to the box', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Column(children: [
          Box(width: 50, height: 50, cornerRadius: 8, clip: true, child: ${sized('#000001', 80, 80)}),
          Box(width: 50, height: 50, clip: true, child: ${sized('#000002', 80, 80)}),
          Box(width: 50, height: 50, cornerRadius: 8, child: ${sized('#000003', 80, 80)}),
        ]);
      ''');
      final ClipRRect rounded = tester.widget(find.byType(ClipRRect));
      expect(rounded.borderRadius, BorderRadius.circular(8));
      expect(
        tester.getRect(find.byType(ClipRRect)),
        const Rect.fromLTWH(0, 0, 50, 50),
      );
      expect(find.byType(ClipRect), findsOneWidget);
      expect(
        tester.getRect(find.byType(ClipRect)),
        const Rect.fromLTWH(0, 50, 50, 50),
      );
    });
  });

  group('flex Boxes with clamps', () {
    testWidgets('a maximum leaves the rest to mainAxisAlignment', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Row(width: 400, mainAxisAlignment: "end", children: [Box(flex: 1, maxWidth: 50, height: 10, color: "#000001"), ${sized('#000002', 10, 10)}]);
      ''');
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(340, 0, 50, 10));
      expect(boxRect(tester, '#000002'), const Rect.fromLTWH(390, 0, 10, 10));
    });

    testWidgets(
      'a hug Row with a clamped growing Box still takes the maximum',
      (WidgetTester tester) async {
        await render(tester, '''
        widget root = Box(color: "#000009", child: Row(mainAxisAlignment: "end", children: [Box(flex: 1, maxWidth: 50, height: 10, color: "#000001"), ${sized('#000002', 10, 10)}]));
      ''');
        expect(boxRect(tester, '#000009').width, 400);
        expect(boxRect(tester, '#000001'), const Rect.fromLTWH(340, 0, 50, 10));
      },
    );

    testWidgets('a minimum larger than the share pushes later children', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Row(children: [Box(flex: 1, minWidth: 300, height: 10, color: "#000001"), ${sized('#000002', 200, 10)}]);
      ''');
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(0, 0, 300, 10));
      expect(boxRect(tester, '#000002'), const Rect.fromLTWH(300, 0, 200, 10));
    });

    testWidgets('a clamped Box frees space for the others', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Row(children: [
          Box(flex: 1, maxWidth: 40, height: 10, color: "#000001"),
          Box(flex: 1, height: 10, color: "#000002"),
          Box(flex: 2, margin: [0, 5], minWidth: 300, height: 10, color: "#000003"),
        ]);
      ''');
      // Shares of 400: 100, 100, 200; the third is clamped to 300 + 10 of
      // margin, and the first to 40, leaving 50 for the second.
      expect(boxRect(tester, '#000001').width, 40);
      expect(boxRect(tester, '#000002'), const Rect.fromLTWH(40, 0, 50, 10));
      expect(boxRect(tester, '#000003'), const Rect.fromLTWH(95, 0, 300, 10));
    });
  });
}
