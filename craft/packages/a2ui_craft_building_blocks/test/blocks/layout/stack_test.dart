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

// Stack (craft_building_blocks requirement 5).

import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../harness.dart';

void main() {
  group('Stack', () {
    testWidgets('hugs the largest child and layers at the alignment', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Box(color: "#000001", child: Stack(alignment: "center", children: [${sized('#000002', 40, 30)}, ${sized('#000003', 10, 10)}]));
      ''');
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(0, 0, 40, 30));
      expect(boxRect(tester, '#000003'), const Rect.fromLTWH(15, 10, 10, 10));
      final HitTestResult hit = tester.hitTestOnBinding(const Offset(20, 15));
      final RenderObject top = hit.path
          .map((HitTestEntry e) => e.target)
          .whereType<RenderDecoratedBox>()
          .first;
      expect(
        top,
        tester.renderObject(boxColored('#000003')),
        reason: 'later children are on top',
      );
    });

    testWidgets('a fixed size, children at the top left by default', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Box(color: "#000001", child: Stack(width: 100, height: 50, children: [${sized('#000002', 10, 10)}]));
      ''');
      expect(boxRect(tester, '#000001'), const Rect.fromLTWH(0, 0, 100, 50));
      expect(boxRect(tester, '#000002'), const Rect.fromLTWH(0, 0, 10, 10));
    });

    testWidgets('an empty Stack has no size', (WidgetTester tester) async {
      await render(tester, '''
        widget root = Box(color: "#000001", child: Stack(children: []));
      ''');
      expect(boxRect(tester, '#000001').size, Size.zero);
    });
  });
}
