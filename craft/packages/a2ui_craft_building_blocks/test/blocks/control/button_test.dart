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

// Button (craft_building_blocks requirements 8 and 9).

import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../../harness.dart';

void main() {
  group('Button', () {
    testWidgets('hugs its child with padding, at least 40 by 40', (
      WidgetTester tester,
    ) async {
      await render(tester, '''
        widget root = Column(children: [
          Button(child: Text(text: "OK"), onPressed: event "p" {}),
          Button(child: Icon(name: "add"), onPressed: event "p" {}),
          Button(onPressed: event "p" {}),
        ]);
      ''');
      final List<Rect> rects = <Rect>[
        for (final Element e in find.byType(FilledButton).evaluate()) rectOf(e),
      ];
      expect(rects, const <Rect>[
        Rect.fromLTWH(0, 0, 64, 40),
        Rect.fromLTWH(0, 40, 56, 40),
        Rect.fromLTWH(0, 80, 40, 40),
      ]);
      expect(
        tester.getRect(find.text('OK')),
        const Rect.fromLTWH(16, 8, 32, 24),
      );
    });

    testWidgets('fires onPressed with no event arguments', (
      WidgetTester tester,
    ) async {
      final Rendered r = await render(tester, '''
        widget root = Button(child: Text(text: "Go"), onPressed: event "pressed" { from: "button" });
      ''');
      await tester.tap(find.text('Go'));
      await tester.pump();
      expect(r.eventsNamed('pressed'), <Object>[
        <String, Object>{'from': 'button'},
      ]);
    });

    for (final String handler in <String>[
      '',
      ', onPressed: "x"',
      ', onPressed: []',
    ]) {
      testWidgets(
        'is disabled without a handler that does something ($handler)',
        (WidgetTester tester) async {
          final SemanticsHandle handle = tester.ensureSemantics();
          final Rendered r = await render(
            tester,
            'widget root = Button(child: Text(text: "Go")$handler);',
          );
          await tester.tap(find.text('Go'));
          await tester.pump();
          expect(r.events, isEmpty);
          expect(
            tester.widget<FilledButton>(find.byType(FilledButton)).onPressed,
            isNull,
          );
          expect(
            tester.getSemantics(find.byType(FilledButton)),
            isSemantics(isButton: true, isEnabled: false),
          );
          handle.dispose();
        },
      );
    }

    for (final (String variant, Type type) in <(String, Type)>[
      ('filled', FilledButton),
      ('tonal', FilledButton),
      ('outlined', OutlinedButton),
      ('text', TextButton),
      ('loud', FilledButton),
    ]) {
      testWidgets('variant $variant', (WidgetTester tester) async {
        await render(
          tester,
          'widget root = Button(variant: "$variant", child: Text(text: "Go"), onPressed: event "p" {});',
        );
        expect(find.byType(type), findsOneWidget);
        expect(tester.getSize(find.byType(type)), const Size(64, 40));
      });
    }

    testWidgets('tonal differs from filled', (WidgetTester tester) async {
      await render(tester, '''
        widget root = Column(children: [
          Button(variant: "filled", child: Text(text: "a"), onPressed: event "p" {}),
          Button(variant: "tonal", child: Text(text: "b"), onPressed: event "p" {}),
        ]);
      ''');
      Color fill(String text) => tester
          .widget<Material>(
            find
                .ancestor(of: find.text(text), matching: find.byType(Material))
                .first,
          )
          .color!;
      expect(fill('a'), isNot(fill('b')));
    });

    testWidgets('is a button named by its child, or by label', (
      WidgetTester tester,
    ) async {
      final SemanticsHandle handle = tester.ensureSemantics();
      await render(tester, '''
        widget root = Column(children: [
          Button(child: Text(text: "Save"), onPressed: event "p" {}),
          Button(child: Icon(name: "delete"), label: "Delete item", onPressed: event "p" {}),
        ]);
      ''');
      expect(
        tester.getSemantics(find.text('Save')),
        isSemantics(
          label: 'Save',
          isButton: true,
          isEnabled: true,
          hasTapAction: true,
        ),
      );
      expect(
        tester.getSemantics(find.byIcon(Icons.delete)),
        isSemantics(label: 'Delete item', isButton: true),
      );
      handle.dispose();
    });
  });
}
