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

// The layout rules across blocks (craft_building_blocks requirements 3 to 5),
// in logical pixels: defaults, sizes and clamps, shrinking in a Row, and both
// reading directions.

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'harness.dart';

void main() {
  group('defaults and the hug spelling', () {
    testWidgets('a Column fills its width, a Row hugs', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Column(children: [
          Box(color: "#000001", child: Column(children: [${sized('#0000A1', 10, 10)}])),
          Box(color: "#000002", child: Row(children: [${sized('#0000A2', 10, 10)}])),
          Box(color: "#000003", child: Column(width: "hug", children: [${sized('#0000A3', 10, 10)}])),
          Row(children: [Box(color: "#000004", child: Column(children: [${sized('#0000A4', 10, 10)}]))]),
        ]);
      ''');
      expect(boxRect(tester, '#000001').size, const Size(400, 10));
      expect(boxRect(tester, '#000002').size, const Size(10, 10));
      expect(boxRect(tester, '#000003').size, const Size(10, 10));
      expect(
        boxRect(tester, '#000004').size,
        const Size(10, 10),
        reason: 'no maximum width in a Row: hug',
      );
    });

    testWidgets(
      'a stretching Column without a maximum width takes the widest',
      (WidgetTester tester) async {
        await render(tester, '''
        widget root = Row(children: [Column(crossAxisAlignment: "stretch", children: [
          Box(color: "#000001", height: 5), ${sized('#000002', 30, 5)},
        ])]);
      ''');
        expect(tester.takeException(), isNull);
        expect(boxRect(tester, '#000001').size, const Size(30, 5));
      },
    );

    testWidgets('a filled stretching Column stretches to its width', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Column(crossAxisAlignment: "stretch", children: [Box(color: "#000001", height: 5)]);
      ''');
      expect(boxRect(tester, '#000001').size, const Size(400, 5));
    });
  });

  group('Text in a Row', () {
    const String long = 'aaaa bbbb cccc dddd eeee ffff gggg hhhh iiii jjjj';

    testWidgets('a text that fits keeps its width', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Row(gap: 10, children: [Text(text: "abc"), ${sized('#000001', 20, 10)}]);
      ''');
      expect(
        tester.getRect(find.text('abc')),
        const Rect.fromLTWH(0, 0, 48, 24),
      );
      expect(boxRect(tester, '#000001').left, 58);
    });

    testWidgets('a long text wraps within the space left', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Row(gap: 10, children: [${sized('#000001', 40, 10)}, Text(text: "$long"), ${sized('#000002', 30, 10)}]);
      ''');
      expect(tester.takeException(), isNull);
      // 400 - 40 - 30 - 2 * 10 = 310 for the text: 4 words of 64 + 3 spaces.
      expect(
        tester.getRect(find.text(long)),
        const Rect.fromLTWH(50, 0, 310, 72),
      );
      expect(boxRect(tester, '#000002').left, 370);
    });

    testWidgets('texts that fit keep their width; flex Boxes take the rest', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Row(children: [Text(text: "abc"), Box(flex: 1, height: 10, color: "#000001"), Text(text: "de")]);
      ''');
      expect(tester.getRect(find.text('abc')).width, 48);
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(48, 0, 320, 10));
      expect(tester.getRect(find.text('de')).left, 368);
    });

    testWidgets('texts that do not fit shrink in proportion to their width', (
      WidgetTester tester,
    ) async {
      const String half = 'aaaa bbbb cccc dddd eeee';
      await render(tester, '''
        widget root = Row(children: [Text(text: "$long"), Box(flex: 1, height: 10, color: "#000001"), Text(text: "$half")]);
      ''');
      // 784 and 384 wide: scaled by 400 / 1168.
      expect(
        tester.getSize(find.text(long)).width,
        moreOrLessEquals(784 * 400 / 1168),
      );
      expect(
        tester.getSize(find.text(half)).width,
        moreOrLessEquals(384 * 400 / 1168),
      );
      expect(boxRect(tester, '#000001').width, 0);
    });

    testWidgets('without a maximum width the text keeps its width', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = ScrollView(direction: "horizontal", child: Row(children: [Text(text: "$long")]));
      ''');
      expect(tester.getSize(find.text(long)), const Size(49 * 16, 24));
    });

    testWidgets('a text in a Column is no flex child', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Column(height: 200, mainAxisAlignment: "end", children: [Text(text: "abc")]);
      ''');
      expect(
        tester.getRect(find.text('abc')),
        const Rect.fromLTWH(0, 176, 48, 24),
      );
    });
  });

  group('right to left', () {
    const TextDirection rtl = TextDirection.rtl;

    testWidgets(
      'a Row runs from the right; mainAxisAlignment end is the left',
      (WidgetTester tester) async {
        await render(tester, '''
        widget root = Column(children: [
          Row(gap: 5, children: [${sized('#000001', 30, 10)}, ${sized('#000002', 20, 10)}]),
          Row(width: 100, mainAxisAlignment: "end", children: [${sized('#000003', 10, 10)}]),
        ]);
      ''', direction: rtl);
        expect(boxRect(tester, '#000001'), const Rect.fromLTWH(370, 0, 30, 10));
        expect(boxRect(tester, '#000002'), const Rect.fromLTWH(345, 0, 20, 10));
        expect(
          boxRect(tester, '#000003'),
          const Rect.fromLTWH(300, 10, 10, 10),
        );
      },
    );

    testWidgets('a Column places children at the start: the right', (
      WidgetTester tester,
    ) async {
      await render(
        tester,
        'widget root = Column(children: [${sized('#000001', 30, 10)}]);',
        direction: rtl,
      );
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(370, 0, 30, 10));
    });

    testWidgets('Box alignment and padding follow the direction', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Column(children: [
          Box(width: 100, height: 20, alignment: "centerStart", child: ${sized('#000001', 10, 10)}),
          Box(width: 100, height: 20, alignment: "bottomEnd", child: ${sized('#000002', 10, 10)}),
          Box(color: "#000004", padding: [1, 2, 3, 4], child: ${sized('#000003', 10, 10)}),
        ]);
      ''', direction: rtl);
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(390, 5, 10, 10));
      expect(boxRect(tester, '#000002'), const Rect.fromLTWH(300, 30, 10, 10));
      expect(boxRect(tester, '#000004'), const Rect.fromLTWH(384, 40, 16, 14));
      expect(
        boxRect(tester, '#000003'),
        const Rect.fromLTWH(386, 41, 10, 10),
        reason: 'start padding 4 on the right, end padding 2 on the left',
      );
    });

    testWidgets('padding in a left-to-right host', (WidgetTester tester) async {
      await render(tester, '''
        widget root = Box(color: "#000004", padding: [1, 2, 3, 4], child: ${sized('#000003', 10, 10)});
      ''');
      expect(boxRect(tester, '#000003'), const Rect.fromLTWH(4, 1, 10, 10));
    });

    testWidgets('Stack alignment follows the direction', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Stack(width: 100, height: 100, children: [${sized('#000001', 10, 10)}, Box(alignment: "topEnd", width: 100, height: 100, child: ${sized('#000002', 10, 10)})]);
      ''', direction: rtl);
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(390, 0, 10, 10));
      expect(boxRect(tester, '#000002'), const Rect.fromLTWH(300, 0, 10, 10));
    });

    testWidgets('a fixed size in a stretching Column sits at the start', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Column(crossAxisAlignment: "stretch", children: [${sized('#000001', 20, 5)}, Box(width: 450, height: 5, color: "#000002")]);
      ''', direction: rtl);
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(380, 0, 20, 5));
      expect(
        boxRect(tester, '#000002'),
        const Rect.fromLTWH(-50, 5, 450, 5),
        reason: 'it overflows at the end: the left',
      );
    });

    testWidgets('Grid columns run from the right', (WidgetTester tester) async {
      await render(tester, '''
        widget root = Grid(minColumnWidth: 150, gap: 10, children: [${sized('#000001', 10, 10)}, Box(color: "#000002", height: 10), Box(color: "#000003", height: 10)]);
      ''', direction: rtl);
      expect(
        boxRect(tester, '#000001'),
        const Rect.fromLTWH(195 + 10 + 185, 0, 10, 10),
      );
      expect(boxRect(tester, '#000002'), const Rect.fromLTWH(0, 0, 195, 10));
      expect(boxRect(tester, '#000003'), const Rect.fromLTWH(205, 10, 195, 10));
    });

    testWidgets('a horizontal LazyList starts at the right', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = LazyList(direction: "horizontal", gap: 10, height: 30, items: [{n: 1}, {n: 2}],
          builder: (i) => Box(width: 50, height: 30, color: concat(a: "#00000", b: i.n)));
      ''', direction: rtl);
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(350, 0, 50, 30));
      expect(boxRect(tester, '#000002'), const Rect.fromLTWH(290, 0, 50, 30));
    });

    testWidgets('a text in a Row wraps at the start', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Row(children: [Text(text: "aaaa bbbb cccc dddd eeee ffff gggg"), ${sized('#000001', 100, 10)}]);
      ''', direction: rtl);
      expect(
        tester.getRect(find.byType(Text)),
        const Rect.fromLTWH(100, 0, 300, 72),
      );
      expect(boxRect(tester, '#000001').left, 0);
    });
  });

  group('clamps on fixed and filled sizes', () {
    testWidgets('the minimum wins', (WidgetTester tester) async {
      await render(tester, '''
        widget root = Column(children: [
          Box(width: 100, minWidth: 60, maxWidth: 40, height: 5, color: "#000001"),
          Box(width: "fill", minWidth: 60, maxWidth: 40, height: 5, color: "#000002"),
          Box(width: 10, minWidth: 30, height: 5, color: "#000003"),
        ]);
      ''');
      expect(boxRect(tester, '#000001').width, 60);
      expect(boxRect(tester, '#000002').width, 60);
      expect(boxRect(tester, '#000003').width, 30);
    });
  });

  group('everything but fixed sizes shrinks in a Row', () {
    const String long = 'aaaa bbbb cccc dddd eeee ffff gggg hhhh iiii jjjj';

    testWidgets('an icon and a Column of texts', (WidgetTester tester) async {
      await render(tester, '''
        widget root = Row(gap: 8, children: [Icon(name: "star"), Column(children: [Text(text: "$long"), Text(text: "sub")])]);
      ''');
      expect(
        tester.getRect(find.byIcon(Icons.star)),
        const Rect.fromLTWH(0, 0, 24, 24),
      );
      expect(
        tester.getRect(find.text(long)),
        const Rect.fromLTWH(32, 0, 368, 72),
      );
      expect(tester.getRect(find.text('sub')).top, 72);
    });

    testWidgets('a padded Box around a text', (WidgetTester tester) async {
      await render(tester, '''
        widget root = Row(children: [Box(padding: 4, color: "#000001", child: Text(text: "$long"))]);
      ''');
      // 392 px for the text: 5 words a line.
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(0, 0, 400, 56));
      expect(
        tester.getRect(find.text(long)),
        const Rect.fromLTWH(4, 4, 392, 48),
      );
    });

    testWidgets('a Row in a Row', (WidgetTester tester) async {
      await render(tester, '''
        widget root = Row(children: [${sized('#000001', 100, 10)}, Row(children: [Text(text: "$long")])]);
      ''');
      expect(
        tester.getRect(find.text(long)),
        const Rect.fromLTWH(100, 0, 300, 96),
      );
    });

    testWidgets('a labelled toggle; an unlabelled one keeps its size', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Row(children: [Checkbox(onChanged: event "c" {}), Checkbox(label: "$long", onChanged: event "c" {})]);
      ''');
      expect(
        tester.getRect(find.byType(Checkbox).first),
        const Rect.fromLTWH(0, 0, 40, 40),
      );
      expect(tester.getRect(find.byType(Checkbox).last).left, 40);
      // 400 - 40 - 40 for the label: 4 words a line.
      expect(
        tester.getRect(find.text(long)),
        const Rect.fromLTWH(80, 0, 320, 72),
      );
    });

    testWidgets('a Box minimum above its share is kept; the rest shrink', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Row(children: [Box(minWidth: 300, color: "#000001", child: Text(text: "ab")), Text(text: "$long")]);
      ''');
      // The Box's natural width is 300 (its minimum); the text gets 100.
      expect(boxRect(tester, '#000001').width, 300);
      expect(tester.getRect(find.text(long)).left, 300);
      expect(tester.getRect(find.text(long)).width, 100);
    });

    testWidgets('a word longer than its share breaks between letters', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Row(width: 100, children: [${sized('#000001', 52, 10)}, Text(text: "abcdefghij")]);
      ''');
      // 48 px for a 160 px word: 3 letters a line.
      expect(
        tester.getRect(find.text('abcdefghij')),
        const Rect.fromLTWH(52, 0, 48, 96),
      );
    });

    testWidgets('no space left gives a text no width', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Row(width: 100, children: [${sized('#000001', 100, 10)}, Text(text: "ab")]);
      ''');
      expect(tester.getSize(find.text('ab')).width, 0);
    });
  });

  group('fixed sizes and minimums in a Row', () {
    const String long = 'aaaa bbbb cccc dddd eeee ffff gggg hhhh iiii jjjj';

    testWidgets('a growing Box takes its share whatever its fixed width', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Row(width: 400, mainAxisAlignment: "end", children: [Box(flex: 1, width: 100, height: 10, color: "#000001"), ${sized('#000002', 10, 10)}]);
      ''');
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(0, 0, 390, 10));
      expect(boxRect(tester, '#000002').left, 390);
    });

    testWidgets('and its fixed height in a Column', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Column(height: 300, children: [Box(flex: 1, width: 20, height: 100, color: "#000001")]);
      ''');
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(0, 0, 20, 300));
    });

    testWidgets('without a maximum a growing Box keeps its fixed width', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = ScrollView(direction: "horizontal", child: Row(children: [Box(flex: 1, width: 100, height: 10, color: "#000001")]));
      ''');
      expect(boxRect(tester, '#000001').width, 100);
    });

    testWidgets('a shrinking Box minimum includes its margin', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Row(width: 300, children: [Box(minWidth: 200, margin: 10, color: "#000001", child: Text(text: "$long")), Text(text: "$long")]);
      ''');
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(10, 10, 200, 120));
      expect(tester.getRect(find.text(long).last).left, 220);
      expect(tester.getRect(find.text(long).last).width, 80);
    });

    testWidgets('a vertical Divider keeps its width', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Row(width: 100, crossAxisAlignment: "stretch", children: [Divider(axis: "vertical", thickness: 4), Text(text: "$long")]);
      ''');
      expect(tester.getRect(find.text(long)).left, 4);
      expect(tester.getRect(find.text(long)).width, 96);
    });
  });
}
