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

// Text (craft_building_blocks requirement 7).

import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../../harness.dart';

TextStyle _style(WidgetTester tester, String text) =>
    tester.widget<Text>(find.text(text)).style!;

void main() {
  group('Text', () {
    for (final (String variant, double size, double line, FontWeight weight)
        in <(String, double, double, FontWeight)>[
          ('display', 36, 44, FontWeight.w400),
          ('title', 20, 28, FontWeight.w600),
          ('body', 16, 24, FontWeight.w400),
          ('label', 14, 20, FontWeight.w500),
          ('caption', 12, 16, FontWeight.w400),
          ('huge', 16, 24, FontWeight.w400),
        ]) {
      testWidgets('variant $variant', (WidgetTester tester) async {
        await render(
          tester,
          'widget root = Text(text: "abc", variant: "$variant");',
        );
        final TextStyle style = _style(tester, 'abc');
        expect(style.fontSize, size);
        expect(style.fontWeight, weight);
        // The test font's glyphs are one font size wide.
        expect(tester.getSize(find.text('abc')), Size(3 * size, line));
      });
    }

    testWidgets('weight, color and align', (WidgetTester tester) async {
      await render(tester, '''
        widget root = Column(crossAxisAlignment: "stretch", children: [
          Text(text: "a", weight: "bold", color: "#FF0000", align: "center"),
          Text(text: "b", weight: "medium", align: "end"),
          Text(text: "c", weight: "semibold"),
          Text(text: "d", weight: "regular", variant: "title", color: "#12345678"),
          Text(text: "e", weight: "heavy", color: "blue", align: "justify"),
        ]);
      ''');
      expect(_style(tester, 'a').fontWeight, FontWeight.w700);
      expect(_style(tester, 'a').color, const Color(0xFFFF0000));
      expect(tester.widget<Text>(find.text('a')).textAlign, TextAlign.center);
      expect(_style(tester, 'b').fontWeight, FontWeight.w500);
      expect(tester.widget<Text>(find.text('b')).textAlign, TextAlign.end);
      expect(_style(tester, 'c').fontWeight, FontWeight.w600);
      expect(_style(tester, 'd').fontWeight, FontWeight.w400);
      expect(_style(tester, 'd').color, const Color(0x12345678));
      expect(_style(tester, 'e').fontWeight, FontWeight.w400);
      expect(_style(tester, 'e').color, isNull, reason: 'inherited');
      expect(tester.widget<Text>(find.text('e')).textAlign, isNull);
    });

    testWidgets('numbers, booleans and absent text', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Column(children: [Text(text: 3), Text(text: 2.5), Text(text: true), Text(), Text(text: [1])]);
      ''');
      expect(find.text('3'), findsOneWidget);
      expect(find.text('2.5'), findsOneWidget);
      expect(find.text('true'), findsOneWidget);
      expect(find.text(''), findsNWidgets(2));
    });

    testWidgets(
      'wraps at the available width; maxLines ends with an ellipsis',
      (WidgetTester tester) async {
        await render(tester, '''
        widget root = Box(width: 100, child: Column(children: [
          Text(text: "aaaa bbbb cccc"),
          Text(text: "dddd eeee ffff", maxLines: 1),
        ]));
      ''');
        expect(
          tester.getSize(find.text('aaaa bbbb cccc')),
          const Size(100, 72),
        );
        expect(tester.getSize(find.text('dddd eeee ffff')).height, 24);
        expect(
          tester.widget<Text>(find.text('dddd eeee ffff')).overflow,
          TextOverflow.ellipsis,
        );
      },
    );

    testWidgets('maxLines stops after that many lines', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Box(width: 100, child: Text(text: "aaaa bbbb cccc", maxLines: 2));
      ''');
      expect(tester.getSize(find.byType(Text)).height, 48);
    });

    testWidgets('level makes a heading', (WidgetTester tester) async {
      final SemanticsHandle handle = tester.ensureSemantics();
      await render(tester, '''
        widget root = Column(children: [Text(text: "Title", level: 2), Text(text: "Plain", level: 7)]);
      ''');
      final SemanticsData title = tester
          .getSemantics(find.text('Title'))
          .getSemanticsData();
      expect(title.flagsCollection.isHeader, isTrue);
      expect(title.headingLevel, 2);
      final SemanticsData plain = tester
          .getSemantics(find.text('Plain'))
          .getSemanticsData();
      expect(plain.flagsCollection.isHeader, isFalse);
      expect(plain.label, 'Plain');
      handle.dispose();
    });
  });
}
