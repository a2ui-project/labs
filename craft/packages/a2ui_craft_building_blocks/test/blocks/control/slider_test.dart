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

// Slider (craft_building_blocks requirements 8 and 9).

import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../../harness.dart';

SemanticsData _semantics(WidgetTester tester, Finder finder) =>
    tester.getSemantics(finder).getSemanticsData();

void main() {
  group('Slider', () {
    testWidgets('is disabled without throwing when min exceeds max', (
      WidgetTester tester,
    ) async {
      final Rendered r = await render(tester, '''
        widget root = Column(children: [
          Slider(value: 7, min: 10, max: 5, onChanged: event "a" {}),
          Slider(min: 5, onChanged: event "b" {}),
        ]);
      ''');
      expect(tester.takeException(), isNull);
      final List<Slider> sliders = tester
          .widgetList<Slider>(find.byType(Slider))
          .toList();
      expect(sliders[0].onChanged, isNull);
      expect(sliders[1].onChanged, isNull);
      expect(r.events, isEmpty);
    });

    testWidgets('fills the width, 40 tall; 200 wide without a maximum', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Column(children: [Slider(value: 0.5, onChanged: event "c" {}), Row(children: [Slider(onChanged: event "c" {})])]);
      ''');
      final List<Rect> rects = <Rect>[
        for (final Element e in find.byType(Slider).evaluate()) rectOf(e),
      ];
      expect(rects, const <Rect>[
        Rect.fromLTWH(0, 0, 400, 40),
        Rect.fromLTWH(0, 40, 200, 40),
      ]);
    });

    testWidgets('fires {value: number}, an integer on integer steps', (
      WidgetTester tester,
    ) async {
      final Rendered r = await render(tester, '''
        widget root = Column(children: [
          Slider(value: 0, onChanged: event "a" {}),
          Slider(value: 2, min: 0, max: 10, steps: 10, onChanged: event "b" {}),
          Slider(value: 0, min: 0, max: 1, steps: 4, onChanged: event "c" {}),
        ]);
      ''');
      for (final Element e in find.byType(Slider).evaluate()) {
        await tester.tapAt(rectOf(e).center);
      }
      final Object a = r.eventsNamed('a').single['value']!;
      expect(a, isA<double>());
      expect(a as double, closeTo(0.5, 0.05));
      expect(r.eventsNamed('b').single, <String, Object>{'value': 5});
      expect(r.eventsNamed('b').single['value'], isA<int>());
      expect(r.eventsNamed('c').single, <String, Object>{'value': 0.5});
    });

    testWidgets('clamps its value; disabled without a handler or a range', (
      WidgetTester tester,
    ) async {
      final Rendered r = await render(tester, '''
        widget root = Column(children: [
          Slider(value: 7, min: 0, max: 5, onChanged: event "a" {}),
          Slider(value: 0.2),
          Slider(value: 1, min: 3, max: 3, onChanged: event "c" {}),
        ]);
      ''');
      final List<Slider> sliders = tester
          .widgetList<Slider>(find.byType(Slider))
          .toList();
      expect(sliders[0].value, 5);
      expect(sliders[1].onChanged, isNull);
      expect(sliders[2].onChanged, isNull);
      await tester.tapAt(
        rectOf(find.byType(Slider).evaluate().elementAt(2)).center,
      );
      expect(r.eventsNamed('c'), isEmpty);
    });

    testWidgets('is a named slider with its value', (
      WidgetTester tester,
    ) async {
      final SemanticsHandle handle = tester.ensureSemantics();
      await render(tester, '''
        widget root = Column(children: [
          Slider(value: 3, max: 10, label: "Volume", onChanged: event "c" {}),
          Slider(value: 0.25, label: "Balance", onChanged: event "c" {}),
        ]);
      ''');
      final SemanticsData data = _semantics(tester, find.byType(Slider).first);
      expect(data.flagsCollection.isSlider, isTrue);
      expect(data.label, contains('Volume'));
      expect(data.value, '3');
      expect(_semantics(tester, find.byType(Slider).last).value, '0.25');
      handle.dispose();
    });
  });

  group('more Slider values', () {
    testWidgets('value defaults to min; integer steps with the default min', (
      WidgetTester tester,
    ) async {
      final Rendered r = await render(tester, '''
        widget root = Column(children: [
          Slider(min: 2, max: 4, onChanged: event "a" {}),
          Slider(max: 10, steps: 10, onChanged: event "b" {}),
        ]);
      ''');
      expect(tester.widget<Slider>(find.byType(Slider).first).value, 2);
      await tester.tapAt(rectOf(find.byType(Slider).evaluate().last).center);
      expect(r.eventsNamed('b').single['value'], isA<int>());
      expect(r.eventsNamed('b').single, <String, Object>{'value': 5});
    });

    testWidgets('a step value is exact', (WidgetTester tester) async {
      final Rendered r = await render(
        tester,
        'widget root = Slider(steps: 10, onChanged: event "c" {});',
      );
      final Rect track = rectOf(find.byType(Slider).evaluate().single);
      // Somewhere near 30% of the track snaps to the fourth value.
      await tester.tapAt(
        Offset(track.left + track.width * 0.3, track.center.dy),
      );
      expect(r.eventsNamed('c').single, <String, Object>{'value': 0.3});
    });
  });
}
