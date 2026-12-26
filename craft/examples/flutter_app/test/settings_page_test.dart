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

// The settings page (assets/templates/settings.craft) that the agent
// composes from sections and rows: two-way bound controls, the agent's
// checks, the confirm step of the danger zone and the save action.

import 'package:craft_example/src/fake_agent.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'support/harness.dart';

Finder _field(String text) => find.widgetWithText(TextField, text);

Finder _button(String label) => find.widgetWithText(FilledButton, label);

Future<void> _pick(WidgetTester tester, String current, String option) async {
  await tester.tap(find.text(current));
  await tester.pumpAndSettle();
  await tester.tap(find.text(option).last);
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('shows the agent\'s sections with the bound values', (
    WidgetTester tester,
  ) async {
    final ExampleHarness h = await ExampleHarness.show(
      tester,
      Surfaces.settings,
    );
    for (final String text in <String>[
      'Profile',
      'Notifications',
      'How we reach you',
      'Appearance',
      'Push notifications',
      'Flight changes and gate updates',
      'Dark mode',
      'Weekly',
      'English',
    ]) {
      expect(find.text(text), findsOneWidget, reason: text);
    }
    expect(_field('Ada Lovelace'), findsOneWidget);
    expect(_field('ada@example.com'), findsOneWidget);
    final List<bool> switches = <bool>[
      for (final Switch s in tester.widgetList<Switch>(find.byType(Switch)))
        s.value,
    ];
    expect(switches, <bool>[true, false]);
    expect(h.errors, isEmpty);
  });

  testWidgets('toggles, selects and fields write to the data model', (
    WidgetTester tester,
  ) async {
    final ExampleHarness h = await ExampleHarness.show(
      tester,
      Surfaces.settings,
    );
    await tester.tap(find.text('Push notifications'));
    await tester.pumpAndSettle();
    expect(h.data('/settings/notifications'), isFalse);
    expect(tester.widget<Switch>(find.byType(Switch).first).value, isFalse);

    await tester.tap(find.text('Dark mode'));
    await tester.pumpAndSettle();
    expect(h.data('/settings/darkMode'), isTrue);

    await _pick(tester, 'Weekly', 'Daily');
    expect(h.data('/settings/digest'), 'Daily');
    await _pick(tester, 'English', 'Deutsch');
    expect(
      h.data('/settings/language'),
      'de',
      reason: 'the value, not the label',
    );

    await tester.enterText(_field('Ada Lovelace'), 'Grace Hopper');
    await tester.pumpAndSettle();
    expect(h.data('/settings/name'), 'Grace Hopper');

    await h.agentWrites('/settings/notifications', true);
    expect(
      tester.widget<Switch>(find.byType(Switch).first).value,
      isTrue,
      reason: 'the agent\'s writes come back',
    );
    expect(h.errors, isEmpty);
  });

  testWidgets('the agent\'s checks show their messages', (
    WidgetTester tester,
  ) async {
    final ExampleHarness h = await ExampleHarness.show(
      tester,
      Surfaces.settings,
    );
    expect(find.text('Enter your name.'), findsNothing);

    await tester.enterText(_field('Ada Lovelace'), '');
    await tester.pumpAndSettle();
    expect(find.text('Enter your name.'), findsOneWidget);
    final TextField name = tester.widget<TextField>(
      find.byType(TextField).first,
    );
    expect(name.decoration!.enabledBorder, isNotNull, reason: 'invalid');

    await tester.enterText(_field('ada@example.com'), 'ada@');
    await tester.pumpAndSettle();
    expect(find.text('Enter an email address.'), findsOneWidget);

    await tester.enterText(find.byType(TextField).first, 'Ada');
    await tester.enterText(_field('ada@'), 'ada@example.org');
    await tester.pumpAndSettle();
    expect(find.text('Enter your name.'), findsNothing);
    expect(find.text('Enter an email address.'), findsNothing);
    expect(h.errors, isEmpty);
  });

  testWidgets('deleting the account takes a typed confirmation', (
    WidgetTester tester,
  ) async {
    final ExampleHarness h = await ExampleHarness.show(
      tester,
      Surfaces.settings,
    );
    await tester.tap(_button('Delete account'));
    await tester.pumpAndSettle();
    expect(find.text('Type DELETE to confirm'), findsOneWidget);
    expect(
      tester.widget<FilledButton>(_button('Delete account')).onPressed,
      isNull,
    );

    await tester.enterText(find.byType(TextField).last, 'DEL');
    await tester.pumpAndSettle();
    expect(
      tester.widget<FilledButton>(_button('Delete account')).onPressed,
      isNull,
    );

    // Cancel forgets what was typed.
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(find.text('Type DELETE to confirm'), findsNothing);
    await tester.tap(_button('Delete account'));
    await tester.pumpAndSettle();
    expect(find.text('DEL'), findsNothing);

    await tester.enterText(find.byType(TextField).last, 'DELETE');
    await tester.pumpAndSettle();
    await tester.tap(_button('Delete account'));
    await tester.pumpAndSettle();
    expect(h.actions, <Object?>[
      <Object?>[
        'deleteAccount',
        <String, Object?>{'confirmedWith': 'DELETE'},
      ],
    ]);
    expect(find.text('Type DELETE to confirm'), findsNothing);
    expect(
      find.text('Your account will be deleted in 30 days.'),
      findsOneWidget,
    );
    expect(h.data('/settings'), isNot(contains('typed')));
    expect(h.errors, isEmpty);
  });

  testWidgets('Save sends the settings to the agent', (
    WidgetTester tester,
  ) async {
    final ExampleHarness h = await ExampleHarness.show(
      tester,
      Surfaces.settings,
    );
    await _pick(tester, 'Weekly', 'Never');
    await tester.tap(find.text('Dark mode'));
    await tester.pumpAndSettle();
    await tester.ensureVisible(_button('Save'));
    await tester.tap(_button('Save'));
    await tester.pumpAndSettle();
    expect(h.actions, <Object?>[
      <Object?>[
        'saveSettings',
        <String, Object?>{
          'settings': <String, Object?>{
            'name': 'Ada Lovelace',
            'email': 'ada@example.com',
            'notifications': true,
            'digest': 'Never',
            'darkMode': true,
            'language': 'en',
          },
        },
      ],
    ]);
    expect(find.text('Saved. Email digest: Never.'), findsOneWidget);
  });

  testWidgets('sections stack on a phone and flow into columns when wider', (
    WidgetTester tester,
  ) async {
    await ExampleHarness.show(tester, Surfaces.settings, width: 400);
    expect(
      tester.getRect(find.text('Notifications')).top,
      greaterThan(tester.getRect(find.text('Profile')).bottom),
    );

    await ExampleHarness.show(tester, Surfaces.settings, width: 900);
    final Rect profile = tester.getRect(find.text('Profile'));
    final Rect alerts = tester.getRect(find.text('Notifications'));
    expect(alerts.top, profile.top);
    expect(alerts.left, greaterThan(450));
  });
}
