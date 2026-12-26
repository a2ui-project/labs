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

// The toggles, Checkbox, Switch and Radio (craft_building_blocks requirements
// 8 and 9): footprint, events, semantics and visible labels.

import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../../harness.dart';

void main() {
  group('Checkbox, Switch and Radio', () {
    for (final (String block, Type type, Size size) in <(String, Type, Size)>[
      ('Checkbox', Checkbox, const Size(40, 40)),
      ('Switch', Switch, const Size(52, 40)),
      ('Radio', Radio<bool>, const Size(40, 40)),
    ]) {
      testWidgets('$block footprint', (WidgetTester tester) async {
        await render(tester, '''
          widget root = Row(children: [$block(value: false, onChanged: event "c" {}), ${sized('#000001', 10, 10)}]);
        ''');
        expect(boxRect(tester, '#000001').left, size.width);
        expect(
          tester.getSize(
            find
                .ancestor(of: find.byType(type), matching: find.byType(Center))
                .first,
          ),
          size,
        );
      });

      testWidgets('$block is disabled without a handler', (
        WidgetTester tester,
      ) async {
        final SemanticsHandle handle = tester.ensureSemantics();
        final Rendered r = await render(
          tester,
          'widget root = $block(value: false, label: "Opt");',
        );
        await tester.tap(find.byType(type));
        await tester.pump();
        expect(r.events, isEmpty);
        expect(
          tester.getSemantics(find.byType(type)),
          isSemantics(label: 'Opt', isEnabled: false),
        );
        handle.dispose();
      });
    }

    for (final (bool from, bool to) in <(bool, bool)>[
      (false, true),
      (true, false),
    ]) {
      testWidgets('Checkbox fires {value: $to} from $from', (
        WidgetTester tester,
      ) async {
        final Rendered r = await render(
          tester,
          'widget root = Checkbox(value: $from, onChanged: event "c" {});',
        );
        await tester.tap(find.byType(Checkbox));
        expect(r.eventsNamed('c'), <Object>[
          <String, Object>{'value': to},
        ]);
      });

      testWidgets('Switch fires {value: $to} from $from', (
        WidgetTester tester,
      ) async {
        final Rendered r = await render(
          tester,
          'widget root = Switch(value: $from, onChanged: event "c" {});',
        );
        await tester.tap(find.byType(Switch));
        expect(r.eventsNamed('c'), <Object>[
          <String, Object>{'value': to},
        ]);
      });
    }

    testWidgets('a value that is no boolean is false', (
      WidgetTester tester,
    ) async {
      final Rendered r = await render(
        tester,
        'widget root = Checkbox(value: "yes", onChanged: event "c" {});',
      );
      expect(tester.widget<Checkbox>(find.byType(Checkbox)).value, isFalse);
      await tester.tap(find.byType(Checkbox));
      expect(r.eventsNamed('c'), <Object>[
        <String, Object>{'value': true},
      ]);
    });

    testWidgets(
      'Radio fires {value: true} when not selected, nothing when it is',
      (WidgetTester tester) async {
        final Rendered r = await render(tester, '''
        widget root = Row(children: [Radio(value: false, onChanged: event "a" {}), Radio(value: true, onChanged: event "b" {})]);
      ''');
        await tester.tap(find.byType(Radio<bool>).first);
        await tester.tap(find.byType(Radio<bool>).last);
        expect(r.eventsNamed('a'), <Object>[
          <String, Object>{'value': true},
        ]);
        expect(r.eventsNamed('b'), isEmpty);
      },
    );

    testWidgets('semantics: checked, toggled, selected in a group, named', (
      WidgetTester tester,
    ) async {
      final SemanticsHandle handle = tester.ensureSemantics();
      await render(tester, '''
        widget root = Column(children: [
          Checkbox(value: true, label: "Agree", onChanged: event "c" {}),
          Switch(value: true, label: "Wi-Fi", onChanged: event "c" {}),
          Radio(value: true, label: "Small", onChanged: event "c" {}),
          Radio(value: false, label: "Large", onChanged: event "c" {}),
        ]);
      ''');
      expect(
        tester.getSemantics(find.byType(Checkbox)),
        isSemantics(
          label: 'Agree',
          hasCheckedState: true,
          isChecked: true,
          isEnabled: true,
          hasTapAction: true,
        ),
      );
      expect(
        tester.getSemantics(find.byType(Switch)),
        isSemantics(
          label: 'Wi-Fi',
          hasToggledState: true,
          isToggled: true,
          isEnabled: true,
        ),
      );
      expect(
        tester.getSemantics(find.byType(Radio<bool>).first),
        isSemantics(
          label: 'Small',
          isInMutuallyExclusiveGroup: true,
          isChecked: true,
        ),
      );
      expect(
        tester.getSemantics(find.byType(Radio<bool>).last),
        isSemantics(
          label: 'Large',
          isInMutuallyExclusiveGroup: true,
          isChecked: false,
        ),
      );
      handle.dispose();
    });
  });

  group('toggle labels', () {
    testWidgets('show after the control and toggle when tapped', (
      WidgetTester tester,
    ) async {
      final Rendered r = await render(tester, '''
        widget root = Column(children: [
          Checkbox(value: false, label: "Agree", onChanged: event "a" {}),
          Switch(value: true, label: "Wi-Fi", onChanged: event "b" {}),
          Radio(value: false, label: "Small", onChanged: event "c" {}),
          Radio(value: true, label: "Large", onChanged: event "d" {}),
        ]);
      ''');
      expect(
        tester.getRect(find.text('Agree')),
        const Rect.fromLTWH(40, 8, 80, 24),
      );
      expect(tester.getRect(find.text('Wi-Fi')).left, 52);
      for (final String label in <String>['Agree', 'Wi-Fi', 'Small', 'Large']) {
        await tester.tap(find.text(label));
      }
      expect(r.eventsNamed('a'), <Object>[
        <String, Object>{'value': true},
      ]);
      expect(r.eventsNamed('b'), <Object>[
        <String, Object>{'value': false},
      ]);
      expect(r.eventsNamed('c'), <Object>[
        <String, Object>{'value': true},
      ]);
      expect(r.eventsNamed('d'), isEmpty);
    });

    testWidgets('a disabled label is in the disabled color and fires nothing', (
      WidgetTester tester,
    ) async {
      final Rendered r = await render(
        tester,
        'widget root = Checkbox(label: "Agree");',
      );
      await tester.tap(find.text('Agree'));
      expect(r.events, isEmpty);
      final BuildContext context = tester.element(find.text('Agree'));
      expect(
        tester.widget<Text>(find.text('Agree')).style!.color,
        Theme.of(context).disabledColor,
      );
    });

    testWidgets('is at the end side in a right-to-left host, and wraps', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Box(width: 200, child: Checkbox(label: "aaaa bbbb cccc", onChanged: event "a" {}));
      ''', direction: TextDirection.rtl);
      expect(tester.getRect(find.byType(Checkbox)).center.dx, 400 - 20);
      expect(
        tester.getRect(find.text('aaaa bbbb cccc')),
        const Rect.fromLTWH(200, 0, 160, 48),
      );
    });
  });
}
