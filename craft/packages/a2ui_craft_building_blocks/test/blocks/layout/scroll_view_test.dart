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

// ScrollView (craft_building_blocks requirement 5).

import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../../harness.dart';

void _scrollTo(WidgetTester tester, double offset) => tester
    .state<ScrollableState>(find.byType(Scrollable))
    .position
    .jumpTo(offset);

void main() {
  group('ScrollView', () {
    testWidgets('is as long as its content up to the parent, and scrolls', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = ScrollView(child: Column(children: [
          ${sized('#000001', 100, 400)}, ${sized('#000002', 100, 400)},
        ]));
      ''');
      expect(
        tester.getRect(find.byType(SingleChildScrollView)),
        const Rect.fromLTWH(0, 0, 400, 600),
        reason: 'the Column fills the width',
      );
      _scrollTo(tester, 300);
      await tester.pump();
      expect(boxRect(tester, '#000002').top, 100);
    });

    testWidgets('scrolls horizontally', (WidgetTester tester) async {
      await render(tester, '''
        widget root = ScrollView(direction: "horizontal", child: Row(children: [
          ${sized('#000001', 300, 10)}, ${sized('#000002', 300, 10)},
        ]));
      ''');
      expect(
        tester.getSize(find.byType(SingleChildScrollView)),
        const Size(400, 10),
      );
      _scrollTo(tester, 100);
      await tester.pump();
      expect(boxRect(tester, '#000002').left, 200);
    });

    testWidgets('ScrollView and LazyList are scrollable containers', (
      WidgetTester tester,
    ) async {
      final SemanticsHandle handle = tester.ensureSemantics();
      await render(tester, '''
        widget root = Column(children: [
          Box(height: 100, child: ScrollView(child: ${sized('#000001', 10, 400)})),
          LazyList(height: 100, items: [{t: "a"}, {t: "b"}], builder: (i) => Box(height: 80, child: Text(text: i.t))),
        ]);
      ''');
      final List<Rect> scrollables = <Rect>[];
      void visit(SemanticsNode node) {
        if (node.getSemanticsData().hasAction(SemanticsAction.scrollUp)) {
          scrollables.add(node.rect);
        }
        node.visitChildren((SemanticsNode child) {
          visit(child);
          return true;
        });
      }

      visit(tester.getSemantics(find.byType(Scaffold)));
      expect(scrollables.map((Rect r) => r.size), <Size>[
        const Size(10, 100),
        const Size(400, 100),
      ]);
      handle.dispose();
    });

    testWidgets('a short content does not scroll', (WidgetTester tester) async {
      await render(
        tester,
        'widget root = ScrollView(child: ${sized('#000001', 10, 50)});',
      );
      expect(
        tester.getSize(find.byType(SingleChildScrollView)),
        const Size(10, 50),
      );
    });
  });
}
