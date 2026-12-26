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

// Divider (craft_building_blocks requirement 7).

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../../harness.dart';

void main() {
  group('Divider', () {
    Finder rule() => find.descendant(
      of: find.byType(ExcludeSemantics),
      matching: find.byType(ColoredBox),
    );

    testWidgets('horizontal: the available width, thickness tall', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Column(children: [Divider(), Divider(thickness: 3, color: "#FF0000")]);
      ''');
      final List<Element> rules = rule().evaluate().toList();
      expect(
        tester.getRect(find.byWidget(rules[0].widget)),
        const Rect.fromLTWH(0, 0, 400, 1),
      );
      expect(
        tester.getRect(find.byWidget(rules[1].widget)),
        const Rect.fromLTWH(0, 1, 400, 3),
      );
      expect((rules[1].widget as ColoredBox).color, const Color(0xFFFF0000));
      expect(
        (rules[0].widget as ColoredBox).color,
        Theme.of(rules[0]).dividerColor,
      );
    });

    testWidgets(
      'vertical: spans a stretching Row; no height without a maximum',
      (WidgetTester tester) async {
        await render(tester, '''
        widget root = Column(children: [
          Row(crossAxisAlignment: "stretch", children: [${sized('#000001', 10, 30)}, Divider(axis: "vertical", thickness: 2)]),
          Row(children: [${sized('#000002', 10, 30)}, Divider(axis: "vertical")]),
        ]);
      ''');
        final List<Element> rules = rule().evaluate().toList();
        expect(
          tester.getRect(find.byWidget(rules[0].widget)),
          const Rect.fromLTWH(10, 0, 2, 30),
        );
        expect(
          tester.getSize(find.byWidget(rules[1].widget)),
          const Size(1, 0),
        );
      },
    );

    testWidgets('without a maximum width, no width', (
      WidgetTester tester,
    ) async {
      await render(tester, 'widget root = Row(children: [Divider()]);');
      expect(tester.getSize(rule()), const Size(0, 1));
    });
  });
}
