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

// The fields' visible labels (craft_building_blocks requirements 8 and 9).

import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../../harness.dart';

/// A field of each kind labelled [label], enabled when [enabled].
String _fields(String label, {bool enabled = true}) {
  final String handler = enabled ? ', onChanged: event "c" {}' : '';
  return '''
    widget root = Column(children: [
      TextInput(label: "$label 1", value: "abc"$handler),
      Select(label: "$label 2", value: "a", options: ["a", "b"]$handler),
      DatePicker(label: "$label 3", value: "2026-12-02"$handler),
    ]);
  ''';
}

/// The left and right edges of the glyphs of the text [text].
(double, double) _glyphs(WidgetTester tester, String text) {
  final RenderParagraph paragraph = tester.renderObject(find.text(text));
  final List<TextBox> boxes = paragraph.getBoxesForSelection(
    TextSelection(baseOffset: 0, extentOffset: text.length),
  );
  final Offset origin = paragraph.localToGlobal(Offset.zero);
  return (origin.dx + boxes.first.left, origin.dx + boxes.last.right);
}

/// The focus nodes of the fields of [_fields], in order.
List<FocusNode> _focusNodes(WidgetTester tester) => <FocusNode>[
  tester.widget<TextField>(find.byType(TextField)).focusNode!,
  tester
      .widget<DropdownButton<String>>(find.byType(DropdownButton<String>))
      .focusNode!,
  tester
      .widget<InkWell>(
        find
            .ancestor(
              of: find.text('12/02/2026'),
              matching: find.byType(InkWell),
            )
            .first,
      )
      .focusNode!,
];

void main() {
  group('field labels', () {
    testWidgets('show above the field, 4 apart, in the label style', (
      WidgetTester tester,
    ) async {
      await render(tester, _fields('Field'));
      final List<Rect> fields = <Rect>[
        for (final Element e in find.byType(InputDecorator).evaluate())
          rectOf(e),
      ];
      expect(fields, const <Rect>[
        Rect.fromLTWH(0, 24, 400, 40),
        Rect.fromLTWH(0, 88, 400, 40),
        Rect.fromLTWH(0, 152, 400, 40),
      ]);
      for (final (int i, double top) in <(int, double)>[
        (1, 0),
        (2, 64),
        (3, 128),
      ]) {
        final Finder label = find.text('Field $i');
        expect(tester.getRect(label), Rect.fromLTWH(0, top, 400, 20));
        expect(_glyphs(tester, 'Field $i').$1, 0);
        final TextStyle style = tester.widget<Text>(label).style!;
        expect(style.fontSize, 14);
        expect(style.height! * style.fontSize!, 20);
        expect(style.fontWeight, FontWeight.w500);
        expect(style.color, isNull);
      }
    });

    testWidgets('are at the start side in a right-to-left host, and wrap', (
      WidgetTester tester,
    ) async {
      await render(
        tester,
        'widget root = Box(width: 100, child: TextInput(label: "aaaa bbbb cccc", onChanged: event "c" {}));',
        direction: TextDirection.rtl,
      );
      expect(_glyphs(tester, 'aaaa bbbb cccc').$2, 400);
      expect(
        tester.getRect(find.text('aaaa bbbb cccc')),
        const Rect.fromLTWH(300, 0, 100, 60),
      );
      expect(
        tester.getRect(find.byType(InputDecorator)),
        const Rect.fromLTWH(300, 64, 100, 40),
      );
    });

    testWidgets('a field without label has none', (WidgetTester tester) async {
      await render(
        tester,
        'widget root = TextInput(value: "abc", onChanged: event "c" {});',
      );
      expect(
        tester.getRect(find.byType(InputDecorator)),
        const Rect.fromLTWH(0, 0, 400, 40),
      );
      expect(
        find.descendant(of: find.byType(Column), matching: find.byType(Text)),
        findsNothing,
      );
    });

    testWidgets('tapping a label gives its field the focus', (
      WidgetTester tester,
    ) async {
      final Rendered r = await render(tester, _fields('Field'));
      final List<FocusNode> nodes = _focusNodes(tester);
      for (int i = 0; i < 3; i++) {
        expect(nodes[i].hasFocus, isFalse);
        await tester.tap(find.text('Field ${i + 1}'));
        await tester.pumpAndSettle();
        expect(nodes[i].hasFocus, isTrue, reason: 'field ${i + 1}');
      }
      expect(find.byType(DatePickerDialog), findsNothing);
      expect(r.events, isEmpty);
    });

    testWidgets('disabled: in the disabled color, tapping does nothing', (
      WidgetTester tester,
    ) async {
      final Rendered r = await render(tester, _fields('Field', enabled: false));
      final BuildContext context = tester.element(find.text('Field 1'));
      for (int i = 1; i <= 3; i++) {
        expect(
          tester.widget<Text>(find.text('Field $i')).style!.color,
          Theme.of(context).disabledColor,
        );
        await tester.tap(find.text('Field $i'));
        await tester.pumpAndSettle();
      }
      expect(
        FocusManager.instance.primaryFocus?.context?.widget,
        isNot(isA<EditableText>()),
      );
      expect(r.events, isEmpty);
    });

    testWidgets('name the field once for assistive technology', (
      WidgetTester tester,
    ) async {
      final SemanticsHandle handle = tester.ensureSemantics();
      await render(tester, _fields('Field'));
      expect(
        tester.getSemantics(find.byType(TextField)),
        isSemantics(label: 'Field 1', isTextField: true, value: 'abc'),
      );
      expect(
        tester.getSemantics(find.text('a')).getSemanticsData().label,
        allOf(contains('Field 2'), contains('a')),
      );
      expect(
        tester.getSemantics(find.byType(InputDecorator).last),
        isSemantics(label: 'Field 3', value: '12/02/2026', isButton: true),
      );
      final List<String> labels = <String>[];
      bool visit(SemanticsNode node) {
        labels.add(node.getSemanticsData().label);
        node.visitChildren(visit);
        return true;
      }

      SemanticsNode root = tester.getSemantics(find.byType(TextField));
      while (root.parent != null) {
        root = root.parent!;
      }
      visit(root);
      for (int i = 1; i <= 3; i++) {
        expect(
          labels.where((String l) => l.contains('Field $i')),
          hasLength(1),
          reason: 'the visible label is no node of its own',
        );
      }
      handle.dispose();
    });

    testWidgets('a label that comes or goes keeps the text and the focus', (
      WidgetTester tester,
    ) async {
      final Rendered r = await render(
        tester,
        'widget root = TextInput(label: data.label, value: "a", onChanged: event "c" {});',
        data: <String, Object?>{},
      );
      await tester.enterText(find.byType(TextField), 'abc');
      await tester.pump();
      for (final Object? label in <Object?>['Name', null]) {
        r.runtime.data = <String, Object?>{'label': ?label};
        await tester.pump();
        expect(
          find.text('Name'),
          label == null ? findsNothing : findsOneWidget,
        );
        final EditableText field = tester.widget(find.byType(EditableText));
        expect(field.controller.text, 'abc', reason: '$label');
        expect(field.focusNode.hasFocus, isTrue, reason: '$label');
      }
    });

    testWidgets('a field in a parent too short keeps its height', (
      WidgetTester tester,
    ) async {
      await render(
        tester,
        'widget root = Box(height: 20, child: TextInput(label: "Name", onChanged: event "c" {}));',
      );
      expect(tester.takeException(), isNull);
      expect(
        tester.getRect(find.byType(InputDecorator)),
        const Rect.fromLTWH(0, 24, 400, 40),
      );
    });

    testWidgets('grow with scaled text', (WidgetTester tester) async {
      await render(tester, _fields('Field'), textScale: 2);
      expect(tester.getSize(find.text('Field 1')).height, 40);
      final Rect field = rectOf(find.byType(InputDecorator).evaluate().first);
      expect(field.top, 44);
      expect(field.height, greaterThanOrEqualTo(64));
    });
  });
}
