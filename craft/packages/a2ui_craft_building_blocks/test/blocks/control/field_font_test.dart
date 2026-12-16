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

// Field and label texts in the host's font (the craft_building_blocks
// blueprint leaves fonts to the host; tested under requirement 8).

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../../harness.dart';

const String _font = 'Host Font';

String? _fontOf(WidgetTester tester, String text) => tester
    .widget<RichText>(
      find.byWidgetPredicate(
        (Widget w) => w is RichText && w.text.toPlainText() == text,
      ),
    )
    .text
    .style
    ?.fontFamily;

void main() {
  final ThemeData theme = ThemeData(fontFamily: _font);

  testWidgets("Select shows its value and menu in the theme's font", (
    WidgetTester tester,
  ) async {
    await render(
      tester,
      'widget root = Select(value: "a", options: ["a", "b"], onChanged: event "c" {});',
      theme: theme,
    );
    expect(_fontOf(tester, 'a'), _font);
    await tester.tap(find.text('a'));
    await tester.pumpAndSettle();
    expect(_fontOf(tester, 'b'), _font);
  });

  testWidgets("TextInput, DatePicker and toggle labels use the theme's font", (
    WidgetTester tester,
  ) async {
    await render(tester, '''
        widget root = Column(children: [
          TextInput(value: "typed", onChanged: event "c" {}),
          DatePicker(value: "2026-12-02", onChanged: event "c" {}),
          Checkbox(value: true, label: "Agree", onChanged: event "c" {}),
        ]);
      ''', theme: theme);
    expect(
      tester.widget<EditableText>(find.byType(EditableText)).style.fontFamily,
      _font,
    );
    expect(_fontOf(tester, '12/02/2026'), _font);
    expect(_fontOf(tester, 'Agree'), _font);
  });
}
