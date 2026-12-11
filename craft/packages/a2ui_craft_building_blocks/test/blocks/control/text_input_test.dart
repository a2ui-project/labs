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

// TextInput (craft_building_blocks requirements 8 and 9).

import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../../harness.dart';

SemanticsData _semantics(WidgetTester tester, Finder finder) =>
    tester.getSemantics(finder).getSemanticsData();

void main() {
  group('TextInput', () {
    testWidgets('fills the width, 40 tall; 200 wide without a maximum', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Column(children: [
          TextInput(value: "a", onChanged: event "c" {}),
          Row(children: [TextInput(value: "b", onChanged: event "c" {})]),
        ]);
      ''');
      final List<Rect> rects = <Rect>[
        for (final Element e in find.byType(TextField).evaluate()) rectOf(e),
      ];
      expect(rects, const <Rect>[
        Rect.fromLTWH(0, 0, 400, 40),
        Rect.fromLTWH(0, 40, 200, 40),
      ]);
    });

    testWidgets('shows its value and fires each edit as {value: text}', (
      WidgetTester tester,
    ) async {
      final Rendered r = await render(
        tester,
        '''
        widget root = TextInput(value: data.name, onChanged: event "changed" {});
      ''',
        data: <String, Object?>{'name': 'Ada'},
      );
      expect(find.text('Ada'), findsOneWidget);
      await tester.enterText(find.byType(TextField), 'Grace');
      expect(r.eventsNamed('changed'), <Object>[
        <String, Object>{'value': 'Grace'},
      ]);
      r.runtime.data = <String, Object?>{'name': 'Linus'};
      await tester.pump();
      expect(find.text('Linus'), findsOneWidget);
    });

    testWidgets('placeholder, password, maxLength and keyboards', (
      WidgetTester tester,
    ) async {
      final Rendered r = await render(tester, '''
        widget root = Column(children: [
          TextInput(placeholder: "Your name", onChanged: event "a" {}),
          TextInput(type: "password", value: "secret", onChanged: event "b" {}),
          TextInput(maxLength: 3, onChanged: event "c" {}),
          TextInput(type: "email", onChanged: event "d" {}),
          TextInput(type: "number", onChanged: event "d" {}),
          TextInput(type: "phone", onChanged: event "d" {}),
          TextInput(type: "url", onChanged: event "d" {}),
          TextInput(type: "html", onChanged: event "d" {}),
        ]);
      ''');
      final List<TextField> fields = tester
          .widgetList<TextField>(find.byType(TextField))
          .toList();
      expect(fields[0].decoration!.hintText, 'Your name');
      expect(find.text('Your name'), findsOneWidget);
      expect(fields[1].obscureText, isTrue);
      expect(fields[0].obscureText, isFalse);
      expect(
        fields.map((TextField f) => f.keyboardType).skip(3),
        <TextInputType>[
          TextInputType.emailAddress,
          const TextInputType.numberWithOptions(signed: true, decimal: true),
          TextInputType.phone,
          TextInputType.url,
          TextInputType.text,
        ],
      );
      await tester.enterText(find.byType(TextField).at(2), 'abcdef');
      await tester.pump();
      expect(find.text('abc'), findsOneWidget);
      expect(r.eventsNamed('c').last, <String, Object>{'value': 'abc'});
    });

    testWidgets('is disabled without a handler', (WidgetTester tester) async {
      final SemanticsHandle handle = tester.ensureSemantics();
      await render(
        tester,
        'widget root = TextInput(value: "x", label: "Name");',
      );
      expect(tester.widget<TextField>(find.byType(TextField)).enabled, isFalse);
      expect(
        tester.getSemantics(find.byType(TextField)),
        isSemantics(isTextField: true, isEnabled: false),
      );
      handle.dispose();
    });

    testWidgets('label names it; invalid marks it invalid', (
      WidgetTester tester,
    ) async {
      final SemanticsHandle handle = tester.ensureSemantics();
      await render(tester, '''
        widget root = Column(children: [
          TextInput(label: "Email", value: "x@", invalid: true, onChanged: event "c" {}),
          TextInput(label: "Name", onChanged: event "c" {}),
        ]);
      ''');
      final SemanticsData email = _semantics(
        tester,
        find.byType(TextField).first,
      );
      expect(email.label, contains('Email'));
      expect(email.flagsCollection.isTextField, isTrue);
      expect(email.validationResult, SemanticsValidationResult.invalid);
      final SemanticsData name = _semantics(
        tester,
        find.byType(TextField).last,
      );
      expect(name.label, contains('Name'));
      expect(name.validationResult, SemanticsValidationResult.none);
      final BuildContext context = tester.element(find.byType(TextField).first);
      final InputDecoration decoration = tester
          .widget<TextField>(find.byType(TextField).first)
          .decoration!;
      expect(
        decoration.enabledBorder!.borderSide.color,
        Theme.of(context).colorScheme.error,
      );
      handle.dispose();
    });
  });
}
