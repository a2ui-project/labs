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

// Icon (craft_building_blocks requirement 7).

import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../../harness.dart';

void main() {
  group('Icon', () {
    testWidgets('draws the named glyph in a square of its size', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Column(children: [Icon(name: "search"), Icon(name: "play", size: 40, color: "#00FF00")]);
      ''');
      final List<Icon> icons = tester
          .widgetList<Icon>(find.byType(Icon))
          .toList();
      expect(icons[0].icon, Icons.search);
      expect(icons[0].size, 24);
      expect(icons[1].icon, Icons.play_arrow);
      expect(icons[1].color, const Color(0xFF00FF00));
      expect(
        tester.getRect(find.byIcon(Icons.play_arrow)),
        const Rect.fromLTWH(0, 24, 40, 40),
      );
    });

    testWidgets('an unknown name keeps the square empty', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Row(children: [Icon(name: "unicorn"), ${sized('#000001', 10, 10)}]);
      ''');
      expect(find.byType(Icon), findsNothing);
      expect(boxRect(tester, '#000001').left, 24);
    });

    testWidgets('label is its accessible name; without it, decorative', (
      WidgetTester tester,
    ) async {
      final SemanticsHandle handle = tester.ensureSemantics();
      await render(tester, '''
        widget root = Column(children: [Icon(name: "star", label: "Favorite"), Icon(name: "home"), Icon(name: "nope", label: "Missing")]);
      ''');
      expect(find.bySemanticsLabel('Favorite'), findsOneWidget);
      expect(find.bySemanticsLabel('Missing'), findsOneWidget);
      expect(
        tester.getSemantics(find.byIcon(Icons.home)).label,
        isNot(contains('home')),
      );
      handle.dispose();
    });
  });
}
