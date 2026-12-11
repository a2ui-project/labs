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

// The access request form (assets/templates/forms.craft, loaded as
// downloaded bytes): handler lists that lock and clear fields, conditional
// visibility, checks with split, regex, toInt and dates, required-when-
// visible, and the submitted request.

import 'package:craft_example/src/fake_agent.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'support/harness.dart';

/// The text field right below the label [label].
Finder _field(WidgetTester tester, String label) {
  final double top = tester.getRect(find.text(label)).bottom;
  final Element field = find
      .byType(TextField)
      .evaluate()
      .where((Element e) => tester.getRect(find.byWidget(e.widget)).top >= top)
      .reduce(
        (Element a, Element b) =>
            tester.getRect(find.byWidget(a.widget)).top <=
                tester.getRect(find.byWidget(b.widget)).top
            ? a
            : b,
      );
  return find.byElementPredicate((Element e) => e == field);
}

Future<void> _type(WidgetTester tester, String label, String text) async {
  await tester.enterText(_field(tester, label), text);
  await tester.pumpAndSettle();
}

/// The mode's and the tier's dropdowns.
final Finder _mode = find.byType(DropdownButton<String>).at(0);
final Finder _tier = find.byType(DropdownButton<String>).at(1);

Future<void> _pick(WidgetTester tester, Finder select, String option) async {
  await tester.ensureVisible(select);
  await tester.tap(select);
  await tester.pumpAndSettle();
  await tester.tap(find.text(option).last);
  await tester.pumpAndSettle();
}

Future<void> _submit(WidgetTester tester) async {
  await tester.ensureVisible(find.text('Submit'));
  await tester.tap(find.text('Submit'));
  await tester.pumpAndSettle();
}

const String _ownersError = 'Each owner is user:<email> or group:<name>.';

void main() {
  testWidgets('starts in STANDARD mode with no errors and no strict fields', (
    WidgetTester tester,
  ) async {
    final ExampleHarness h = await ExampleHarness.show(tester, Surfaces.form);
    expect(find.text('Standard'), findsOneWidget);
    expect(find.text('SILVER'), findsOneWidget);
    expect(
      tester.widget<TextField>(_field(tester, 'Owners')).controller!.text,
      'user:ana@example.com',
    );
    expect(find.text('Why strict mode?'), findsNothing);
    expect(find.byType(Checkbox), findsNothing);
    expect(find.textContaining('problem'), findsNothing);
    expect(h.errors, isEmpty);
  });

  testWidgets('LOCKED clears the tier and locks it', (
    WidgetTester tester,
  ) async {
    final ExampleHarness h = await ExampleHarness.show(tester, Surfaces.form);
    await _pick(tester, _mode, 'Locked');
    expect(h.data('/request/mode'), 'LOCKED');
    expect(h.data('/request/tier'), '');
    expect(find.text('LOCKED mode has no tier.'), findsOneWidget);
    expect(tester.widget<DropdownButton<String>>(_tier).onChanged, isNull);

    await _pick(tester, _mode, 'Standard');
    expect(h.data('/request/tier'), '', reason: 'cleared, not just hidden');
    expect(tester.widget<DropdownButton<String>>(_tier).onChanged, isNotNull);
    expect(h.errors, isEmpty);
  });

  testWidgets('STRICT keeps only GOLD, and shows its own fields', (
    WidgetTester tester,
  ) async {
    final ExampleHarness h = await ExampleHarness.show(tester, Surfaces.form);
    await _pick(tester, _mode, 'Strict');
    expect(h.data('/request/tier'), '', reason: 'SILVER is not allowed');
    expect(
      find.text('Strict mode keeps only the GOLD tier and needs a reason.'),
      findsOneWidget,
    );
    expect(find.text('Why strict mode?'), findsOneWidget);
    expect(find.text('I accept the strict mode policy'), findsOneWidget);

    await _pick(tester, _tier, 'GOLD');
    expect(h.data('/request/tier'), 'GOLD');

    // Leaving STRICT and coming back keeps GOLD, but clears the hidden detail.
    await _type(tester, 'Why strict mode?', 'Audit');
    expect(h.data('/request/detail'), 'Audit');
    await _pick(tester, _mode, 'Standard');
    expect(h.data('/request/detail'), '');
    expect(find.text('Why strict mode?'), findsNothing);
    await _pick(tester, _mode, 'Strict');
    expect(h.data('/request/tier'), 'GOLD');
    expect(h.errors, isEmpty);
  });

  testWidgets('Submit reveals the errors; detail and consent are required '
      'only while visible', (WidgetTester tester) async {
    final ExampleHarness h = await ExampleHarness.show(tester, Surfaces.form);
    await _pick(tester, _mode, 'Strict');
    await _submit(tester);
    expect(h.agent.received, isEmpty);
    expect(find.text('Choose a tier.'), findsOneWidget);
    expect(find.text('Explain why strict mode is needed.'), findsOneWidget);
    expect(find.text('Strict mode needs your consent.'), findsOneWidget);
    expect(find.text('3 problems to fix'), findsOneWidget);

    await _pick(tester, _tier, 'GOLD');
    await _type(tester, 'Why strict mode?', 'Quarterly audit');
    expect(find.text('Explain why strict mode is needed.'), findsNothing);
    expect(find.text('1 problem to fix'), findsOneWidget);

    // Back in STANDARD the detail and the consent are hidden, and so not
    // required.
    await _pick(tester, _mode, 'Standard');
    expect(find.textContaining('problem'), findsNothing);
    expect(find.text('Strict mode needs your consent.'), findsNothing);
    expect(h.errors, isEmpty);
  });

  testWidgets('owners are split at commas and each checked by a pattern', (
    WidgetTester tester,
  ) async {
    final ExampleHarness h = await ExampleHarness.show(tester, Surfaces.form);
    await _type(tester, 'Owners', '');
    await _submit(tester);
    expect(find.text('Add at least one owner.'), findsOneWidget);

    const Map<String, String?> cases = <String, String?>{
      'user:ana@example.com, group:data-eng': null,
      'user:ana@example.com,bob': _ownersError,
      'user:ana@example': _ownersError,
      'group:Data_Eng': _ownersError,
      'user:ana@example.com,': _ownersError,
      'group:a, group:b, group:c, group:d, group:e': null,
      'group:a, group:b, group:c, group:d, group:e, group:f':
          'At most 5 owners.',
    };
    for (final MapEntry<String, String?> c in cases.entries) {
      await _type(tester, 'Owners', c.key);
      for (final String message in <String>[
        'Add at least one owner.',
        _ownersError,
        'At most 5 owners.',
      ]) {
        expect(
          find.text(message),
          message == c.value ? findsOneWidget : findsNothing,
          reason: '${c.key}: $message',
        );
      }
    }
    expect(h.errors, isEmpty);
  });

  testWidgets('the count is a whole number from 1 to 1000', (
    WidgetTester tester,
  ) async {
    final ExampleHarness h = await ExampleHarness.show(tester, Surfaces.form);
    await _type(tester, 'Number of seats', '');
    await _submit(tester);
    expect(h.agent.received, isEmpty);
    const String error = 'Enter a whole number from 1 to 1000.';
    for (final (String text, bool ok) in <(String, bool)>[
      ('12', true),
      (' 1000 ', true),
      ('1', true),
      ('0', false),
      ('1001', false),
      ('2.5', false),
      ('ten', false),
      ('', false),
    ]) {
      await _type(tester, 'Number of seats', text);
      expect(
        find.text(error),
        ok ? findsNothing : findsOneWidget,
        reason: text,
      );
    }
    expect(h.errors, isEmpty);
  });

  testWidgets('the end date may not be before the start date', (
    WidgetTester tester,
  ) async {
    final ExampleHarness h = await ExampleHarness.show(tester, Surfaces.form);
    const String error = 'The end date is before the start date.';
    expect(find.text(error), findsNothing);
    await h.agentWrites('/request/endDate', '2026-12-06');
    expect(find.text(error), findsOneWidget, reason: 'shown at once');
    await h.agentWrites('/request/endDate', '2026-12-07');
    expect(find.text(error), findsNothing, reason: 'the same day is fine');

    // Picking a date in the dialog writes it as YYYY-MM-DD.
    await tester.ensureVisible(find.text('12/07/2026').first);
    await tester.tap(find.text('12/07/2026').first);
    await tester.pumpAndSettle();
    await tester.tap(find.text('24'));
    await tester.tap(find.text('OK'));
    await tester.pumpAndSettle();
    expect(h.data('/request/startDate'), '2026-12-24');
    expect(find.text(error), findsOneWidget);

    await h.agentWrites('/request/startDate', null);
    await _submit(tester);
    expect(find.text('Pick a start date.'), findsOneWidget);
    expect(find.text(error), findsNothing, reason: 'no start date to compare');
    expect(h.errors, isEmpty);
  });

  testWidgets('a valid request reaches the agent, without hidden fields', (
    WidgetTester tester,
  ) async {
    final ExampleHarness h = await ExampleHarness.show(tester, Surfaces.form);
    await _type(tester, 'Owners', ' user:ana@example.com ,group:data-eng ');
    await _type(tester, 'Number of seats', '12');
    await _submit(tester);
    expect(find.textContaining('problem'), findsNothing);
    expect(h.actions, <Object?>[
      <Object?>[
        'submitForm',
        <String, Object?>{
          'request': <String, Object?>{
            'mode': 'STANDARD',
            'tier': 'SILVER',
            'owners': <Object?>['user:ana@example.com', 'group:data-eng'],
            'count': 12,
            'startDate': '2026-12-07',
            'endDate': '2026-12-18',
            'consent': false,
          },
        },
      ],
    ]);
    expect(
      find.text('Request REQ-1001 submitted for 12 seats.'),
      findsOneWidget,
    );

    // In STRICT mode the request has the detail and the consent; in LOCKED
    // mode it has no tier.
    await _pick(tester, _mode, 'Strict');
    await _pick(tester, _tier, 'GOLD');
    await _type(tester, 'Why strict mode?', '  Audit ');
    await tester.ensureVisible(find.text('I accept the strict mode policy'));
    await tester.tap(find.text('I accept the strict mode policy'));
    await tester.pumpAndSettle();
    expect(h.data('/request/consent'), isTrue);
    await _submit(tester);
    await _pick(tester, _mode, 'Locked');
    await _submit(tester);
    final List<Object?> requests = <Object?>[
      for (final Object? a in h.actions.skip(1))
        ((a! as List<Object?>)[1]! as Map<String, Object?>)['request'],
    ];
    expect(requests, <Object?>[
      <String, Object?>{
        'mode': 'STRICT',
        'tier': 'GOLD',
        'owners': <Object?>['user:ana@example.com', 'group:data-eng'],
        'count': 12,
        'startDate': '2026-12-07',
        'endDate': '2026-12-18',
        'detail': 'Audit',
        'consent': true,
      },
      <String, Object?>{
        'mode': 'LOCKED',
        'owners': <Object?>['user:ana@example.com', 'group:data-eng'],
        'count': 12,
        'startDate': '2026-12-07',
        'endDate': '2026-12-18',
        'consent': false,
      },
    ]);
    expect(h.errors, isEmpty);
  });
}
