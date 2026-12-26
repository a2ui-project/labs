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

// DatePicker (craft_building_blocks requirements 8 and 9).

import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../../harness.dart';

void main() {
  group('DatePicker', () {
    testWidgets('ignores a picked date if unmounted while the dialog is open', (
      WidgetTester tester,
    ) async {
      final Rendered r = await render(
        tester,
        '''
          widget root = switch data.show {
            true: DatePicker(value: "2026-12-02", onChanged: event "picked" {}),
            default: Box(),
          };
        ''',
        data: const <String, Object?>{'show': true},
      );
      await tester.tap(find.text('12/02/2026'));
      await tester.pumpAndSettle();
      r.runtime.data = const <String, Object?>{'show': false};
      await tester.pump();
      await tester.tap(find.text('15'));
      await tester.tap(find.text('OK'));
      await tester.pumpAndSettle();
      expect(r.eventsNamed('picked'), isEmpty);
    });

    testWidgets('fills the width, 40 tall, shows the date', (
      WidgetTester tester,
    ) async {
      await render(
        tester,
        'widget root = DatePicker(value: "2026-12-02", onChanged: event "c" {});',
      );
      expect(
        tester.getRect(find.byType(InputDecorator)),
        const Rect.fromLTWH(0, 0, 400, 40),
      );
      expect(find.text('12/02/2026'), findsOneWidget);
    });

    testWidgets('picks a date and fires {value: "YYYY-MM-DD"}', (
      WidgetTester tester,
    ) async {
      final Rendered r = await render(
        tester,
        'widget root = DatePicker(value: "2026-12-02", onChanged: event "picked" {});',
      );
      await tester.tap(find.text('12/02/2026'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('15'));
      await tester.tap(find.text('OK'));
      await tester.pumpAndSettle();
      expect(r.eventsNamed('picked'), <Object>[
        <String, Object>{'value': '2026-12-15'},
      ]);
    });

    testWidgets('min and max bound the dates offered', (
      WidgetTester tester,
    ) async {
      await render(
        tester,
        'widget root = DatePicker(value: "2026-12-20", min: "2026-12-05", max: "2026-12-10", onChanged: event "picked" {});',
      );
      await tester.tap(find.byType(InputDecorator));
      await tester.pumpAndSettle();
      final DatePickerDialog dialog = tester.widget(
        find.byType(DatePickerDialog),
      );
      expect(dialog.firstDate, DateTime(2026, 12, 5));
      expect(dialog.lastDate, DateTime(2026, 12, 10));
      expect(dialog.initialDate, DateTime(2026, 12, 10));
    });

    testWidgets('an invalid date shows nothing', (WidgetTester tester) async {
      await render(tester, '''
        widget root = Column(children: [DatePicker(value: "2026-02-30", onChanged: event "c" {}), DatePicker(value: "2026-2-3", onChanged: event "c" {})]);
      ''');
      expect(
        tester
            .widgetList<Text>(
              find.descendant(
                of: find.byType(InputDecorator),
                matching: find.byType(Text),
              ),
            )
            .map((Text t) => t.data),
        <String>['', ''],
      );
    });

    testWidgets(
      'is disabled without a handler; a named button with its value',
      (WidgetTester tester) async {
        final SemanticsHandle handle = tester.ensureSemantics();
        final Rendered r = await render(
          tester,
          'widget root = DatePicker(value: "2026-12-02", label: "Departure");',
        );
        await tester.tap(find.byType(InputDecorator));
        await tester.pumpAndSettle();
        expect(find.byType(DatePickerDialog), findsNothing);
        expect(r.events, isEmpty);
        expect(
          tester.getSemantics(find.byType(InputDecorator)),
          isSemantics(
            label: 'Departure',
            value: '12/02/2026',
            isButton: true,
            isEnabled: false,
          ),
        );
        handle.dispose();
      },
    );
  });

  group('more DatePicker', () {
    testWidgets('can be activated by assistive technology and the keyboard', (
      WidgetTester tester,
    ) async {
      final SemanticsHandle handle = tester.ensureSemantics();
      final Rendered r = await render(
        tester,
        'widget root = DatePicker(value: "2026-12-02", label: "Departure", onChanged: event "picked" {});',
      );
      expect(
        tester.getSemantics(find.byType(InputDecorator)),
        isSemantics(
          label: 'Departure',
          isButton: true,
          isEnabled: true,
          hasTapAction: true,
          isFocusable: true,
        ),
      );
      await tester.sendKeyEvent(LogicalKeyboardKey.tab);
      await tester.pump();
      await tester.sendKeyEvent(LogicalKeyboardKey.enter);
      await tester.pumpAndSettle();
      expect(find.byType(DatePickerDialog), findsOneWidget);
      await tester.tap(find.text('20'));
      await tester.tap(find.text('OK'));
      await tester.pumpAndSettle();
      expect(r.eventsNamed('picked'), <Object>[
        <String, Object>{'value': '2026-12-20'},
      ]);
      handle.dispose();
    });

    testWidgets('is disabled when max is before min', (
      WidgetTester tester,
    ) async {
      final SemanticsHandle handle = tester.ensureSemantics();
      final Rendered r = await render(
        tester,
        'widget root = DatePicker(min: "2026-12-10", max: "2026-12-01", onChanged: event "picked" {});',
      );
      expect(
        tester.getSemantics(find.byType(InputDecorator)),
        isSemantics(isButton: true, isEnabled: false, hasTapAction: false),
      );
      expect(
        tester
            .widget<InputDecorator>(find.byType(InputDecorator))
            .decoration
            .enabled,
        isFalse,
      );
      await tester.tap(find.byType(InputDecorator));
      await tester.pumpAndSettle();
      expect(find.byType(DatePickerDialog), findsNothing);
      expect(r.events, isEmpty);
      handle.dispose();
    });
  });
}
