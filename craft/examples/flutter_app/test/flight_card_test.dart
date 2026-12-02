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

// The flight status card (assets/templates/travel.craft) on its surface: the
// status pill's label and color by status, the local expand state, the
// agent's action, and the layout by width.

import 'package:craft_example/src/fake_agent.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'support/harness.dart';

/// The fill of the nearest box around [text].
Color? _fill(WidgetTester tester, String text) {
  final DecoratedBox box = tester.widget<DecoratedBox>(
    find
        .ancestor(of: find.text(text), matching: find.byType(DecoratedBox))
        .first,
  );
  return (box.decoration as BoxDecoration).color;
}

void main() {
  testWidgets('renders the bound flight', (WidgetTester tester) async {
    final ExampleHarness h = await ExampleHarness.show(tester, Surfaces.flight);
    for (final String text in <String>[
      'United',
      'UA 523',
      'SFO',
      'San Francisco',
      '08:15',
      'JFK',
      'New York',
      '16:47',
      'Show details',
      'Change flight',
    ]) {
      expect(find.text(text), findsOneWidget, reason: text);
    }
    expect(find.text('Gate'), findsNothing, reason: 'details start hidden');
    expect(h.errors, isEmpty);
  });

  testWidgets('the status picks the pill label and color', (
    WidgetTester tester,
  ) async {
    final ExampleHarness h = await ExampleHarness.show(tester, Surfaces.flight);
    const Map<String, (String, Color)> pills = <String, (String, Color)>{
      'delayed': ('Delayed', Color(0xFFE37400)),
      'onTime': ('On time', Color(0xFF1E8E3E)),
      'boarding': ('Boarding', Color(0xFF1E8E3E)),
      'cancelled': ('Cancelled', Color(0xFFD93025)),
      'DELAYED': ('Unknown', Color(0xFF5F6368)),
    };
    for (final MapEntry<String, (String, Color)> pill in pills.entries) {
      await h.agentWrites('/flight/status', pill.key);
      final (String label, Color color) = pill.value;
      expect(find.text(label), findsOneWidget, reason: pill.key);
      expect(_fill(tester, label), color, reason: pill.key);
    }
    expect(h.errors, isEmpty);
  });

  testWidgets('details expand in local state, which data updates keep', (
    WidgetTester tester,
  ) async {
    final ExampleHarness h = await ExampleHarness.show(tester, Surfaces.flight);
    await tester.tap(find.text('Show details'));
    await tester.pumpAndSettle();
    expect(find.text('Hide details'), findsOneWidget);
    expect(find.text('F12'), findsOneWidget);
    expect(find.text('14C'), findsOneWidget);
    expect(find.text('35 min'), findsOneWidget, reason: 'delayed only');
    expect(
      h.data('/flight'),
      isNot(contains('expanded')),
      reason: 'the state is the template\'s, not the data model\'s',
    );

    await h.agentWrites('/flight/status', 'boarding');
    expect(find.text('F12'), findsOneWidget, reason: 'still expanded');
    expect(find.text('Delay'), findsNothing);

    await h.agentWrites('/flight/gate', 'F14');
    expect(find.text('F14'), findsOneWidget);

    await tester.tap(find.text('Hide details'));
    await tester.pumpAndSettle();
    expect(find.text('F14'), findsNothing);
    expect(find.text('Show details'), findsOneWidget);
    expect(h.agent.received, isEmpty, reason: 'expanding sends nothing');
  });

  testWidgets('Change flight runs the agent\'s action, and the agent answers', (
    WidgetTester tester,
  ) async {
    final ExampleHarness h = await ExampleHarness.show(tester, Surfaces.flight);
    await tester.tap(find.text('Change flight'));
    await tester.pumpAndSettle();
    expect(h.actions, <Object?>[
      <Object?>[
        'changeFlight',
        <String, Object?>{'flightNumber': 'UA 523', 'status': 'delayed'},
      ],
    ]);
    expect(find.text('UA 525'), findsOneWidget);
    expect(find.text('On time'), findsOneWidget);
    expect(find.text('Moved you to UA 525, departing 09:40.'), findsOneWidget);
    expect(h.errors, isEmpty);
  });

  testWidgets('stacks the airports on a phone', (WidgetTester tester) async {
    await ExampleHarness.show(tester, Surfaces.flight, width: 400);
    final Rect from = tester.getRect(find.text('SFO'));
    final Rect to = tester.getRect(find.text('JFK'));
    expect(to.top, greaterThan(from.bottom));
    expect(to.left, from.left);
    expect(find.byIcon(Icons.arrow_forward), findsNothing);
  });

  testWidgets('puts the airports side by side from medium width up', (
    WidgetTester tester,
  ) async {
    await ExampleHarness.show(tester, Surfaces.flight, width: 900);
    final Rect from = tester.getRect(find.text('SFO'));
    final Rect to = tester.getRect(find.text('JFK'));
    expect(to.top, from.top);
    // The card spans the 900 surface less the page padding (16), the card's
    // padding (16) and its border (1).
    expect(from.left, 16 + 16 + 1);
    expect(to.right, 900 - 16 - 16 - 1);
    expect(find.byIcon(Icons.arrow_forward), findsOneWidget);
  });
}
