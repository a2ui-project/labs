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

// Select (craft_building_blocks requirements 8 and 9).

import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../../harness.dart';

void main() {
  group('Select', () {
    testWidgets('fills the width, 40 tall, shows the value', (
      WidgetTester tester,
    ) async {
      await render(
        tester,
        'widget root = Select(value: "b", options: ["a", "b"], onChanged: event "c" {});',
      );
      expect(
        tester.getRect(find.byType(InputDecorator)),
        const Rect.fromLTWH(0, 0, 400, 40),
      );
      expect(find.text('b'), findsOneWidget);
      expect(find.text('a'), findsNothing);
    });

    testWidgets('fires {value: option} for the option picked', (
      WidgetTester tester,
    ) async {
      final Rendered r = await render(
        tester,
        'widget root = Select(value: "a", options: ["a", "b", "c"], onChanged: event "picked" {});',
      );
      await tester.tap(find.text('a'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('c').last);
      await tester.pumpAndSettle();
      expect(r.eventsNamed('picked'), <Object>[
        <String, Object>{'value': 'c'},
      ]);
    });

    testWidgets(
      'a value that is no option selects nothing and shows the placeholder',
      (WidgetTester tester) async {
        await render(
          tester,
          'widget root = Select(value: "z", placeholder: "Pick one", options: ["a", 3, "b"], onChanged: event "c" {});',
        );
        expect(find.text('Pick one'), findsOneWidget);
        final DropdownButton<String> button = tester.widget(
          find.byType(DropdownButton<String>),
        );
        expect(button.value, isNull);
        expect(
          button.items!.map((DropdownMenuItem<String> i) => i.value),
          <String>['a', 'b'],
        );
      },
    );

    testWidgets('is disabled without a handler, named by label', (
      WidgetTester tester,
    ) async {
      final SemanticsHandle handle = tester.ensureSemantics();
      final Rendered r = await render(
        tester,
        'widget root = Select(value: "a", label: "Size", options: ["a", "b"]);',
      );
      await tester.tap(find.text('a'));
      await tester.pumpAndSettle();
      expect(find.text('b'), findsNothing, reason: 'no menu');
      expect(r.events, isEmpty);
      final SemanticsData select = tester
          .getSemantics(find.text('a'))
          .getSemanticsData();
      expect(select.label, contains('Size'));
      expect(select.label, contains('a'));
      handle.dispose();
    });
  });

  group('more Select', () {
    testWidgets(
      'repeated options are offered once; placeholder only when empty',
      (WidgetTester tester) async {
        await render(tester, '''
        widget root = Column(children: [
          Select(value: "b", placeholder: "Pick", options: ["a", "a", "b"], onChanged: event "c" {}),
          Select(value: "z", placeholder: "Pick", options: ["a"], onChanged: event "c" {}),
        ]);
      ''');
        expect(tester.takeException(), isNull);
        final List<InputDecorator> decorators = tester
            .widgetList<InputDecorator>(find.byType(InputDecorator))
            .toList();
        expect(decorators[0].isEmpty, isFalse);
        expect(decorators[1].isEmpty, isTrue);
        final DropdownButton<String> first = tester.widget(
          find.byType(DropdownButton<String>).first,
        );
        expect(
          first.items!.map((DropdownMenuItem<String> i) => i.value),
          <String>['a', 'b'],
        );
      },
    );

    testWidgets('a disabled Select shows itself disabled', (
      WidgetTester tester,
    ) async {
      await render(tester, 'widget root = Select(value: "a", options: ["a"]);');
      expect(
        tester
            .widget<InputDecorator>(find.byType(InputDecorator))
            .decoration
            .enabled,
        isFalse,
      );
      expect(
        tester
            .widget<DropdownButton<String>>(find.byType(DropdownButton<String>))
            .onChanged,
        isNull,
      );
    });
  });

  group('Select options with labels', () {
    const String options =
        '[{label: "Standard", value: "STANDARD"}, "b", {value: "c"}, '
        '{label: "x"}, {label: 3, value: "d"}, {label: "Again", value: "STANDARD"}, '
        '{label: "B", value: "b"}, 4]';

    testWidgets('offer each value once, showing its label', (
      WidgetTester tester,
    ) async {
      await render(
        tester,
        'widget root = Select(value: "STANDARD", options: $options, onChanged: event "c" {});',
      );
      final DropdownButton<String> button = tester.widget(
        find.byType(DropdownButton<String>),
      );
      expect(
        button.items!.map((DropdownMenuItem<String> i) => i.value),
        <String>['STANDARD', 'b', 'c', 'd'],
      );
      expect(
        button.items!.map(
          (DropdownMenuItem<String> i) => (i.child as Text).data,
        ),
        <String>['Standard', 'b', 'c', 'd'],
      );
      expect(button.value, 'STANDARD');
      expect(find.text('Standard'), findsOneWidget);
      expect(find.text('STANDARD'), findsNothing);
    });

    testWidgets('a plain value after a labelled one keeps its label', (
      WidgetTester tester,
    ) async {
      await render(
        tester,
        'widget root = Select(value: "a", options: [{label: "Alpha", value: "a"}, "a"], onChanged: event "c" {});',
      );
      final DropdownButton<String> button = tester.widget(
        find.byType(DropdownButton<String>),
      );
      expect(
        button.items!.map(
          (DropdownMenuItem<String> i) => (i.value, (i.child as Text).data),
        ),
        <(String, String)>[('a', 'Alpha')],
      );
    });

    testWidgets('picking one fires its value', (WidgetTester tester) async {
      final Rendered r = await render(
        tester,
        'widget root = Select(value: "b", options: [{label: "Alpha", value: "a"}, "b"], onChanged: event "picked" {});',
      );
      await tester.tap(find.text('b'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Alpha').last);
      await tester.pumpAndSettle();
      expect(r.eventsNamed('picked'), <Object>[
        <String, Object>{'value': 'a'},
      ]);
    });

    testWidgets('a value that is a label but no value selects nothing', (
      WidgetTester tester,
    ) async {
      await render(
        tester,
        'widget root = Select(value: "Alpha", placeholder: "Pick", options: [{label: "Alpha", value: "a"}], onChanged: event "c" {});',
      );
      expect(
        tester
            .widget<DropdownButton<String>>(find.byType(DropdownButton<String>))
            .value,
        isNull,
      );
      expect(find.text('Pick'), findsOneWidget);
    });

    testWidgets('announce the selected option by its label', (
      WidgetTester tester,
    ) async {
      final SemanticsHandle handle = tester.ensureSemantics();
      await render(
        tester,
        'widget root = Select(label: "Size", value: "s", options: [{label: "Small", value: "s"}], onChanged: event "c" {});',
      );
      final String label = tester
          .getSemantics(find.text('Small'))
          .getSemanticsData()
          .label;
      expect(label, contains('Small'));
      expect(label, isNot(contains('s\n')));
      handle.dispose();
    });
  });
}
