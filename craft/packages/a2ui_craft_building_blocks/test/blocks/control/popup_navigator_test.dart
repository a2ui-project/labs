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

// Popups open in the nearest navigator (craft_building_blocks requirement 8).

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../../harness.dart';

void main() {
  final Finder pane = find.byKey(paneNavigator);

  testWidgets("DatePicker's picker opens in the pane's navigator", (
    WidgetTester tester,
  ) async {
    final Rendered r = await render(
      tester,
      'widget root = DatePicker(value: "2026-12-02", onChanged: event "picked" {});',
      inPane: true,
    );
    await tester.tap(find.text('12/02/2026'));
    await tester.pumpAndSettle();
    expect(
      find.descendant(of: pane, matching: find.byType(DatePickerDialog)),
      findsOneWidget,
    );
    await tester.tap(find.text('15'));
    await tester.tap(find.text('OK'));
    await tester.pumpAndSettle();
    expect(find.byType(DatePickerDialog), findsNothing);
    expect(r.eventsNamed('picked'), <Object>[
      <String, Object>{'value': '2026-12-15'},
    ]);
  });

  testWidgets("Select's menu opens in the pane's navigator", (
    WidgetTester tester,
  ) async {
    final Rendered r = await render(
      tester,
      'widget root = Select(value: "a", options: ["a", "b"], onChanged: event "picked" {});',
      inPane: true,
    );
    await tester.tap(find.text('a'));
    await tester.pumpAndSettle();
    expect(find.descendant(of: pane, matching: find.text('b')), findsOneWidget);
    await tester.tap(find.text('b').last);
    await tester.pumpAndSettle();
    expect(r.eventsNamed('picked'), <Object>[
      <String, Object>{'value': 'b'},
    ]);
  });
}
