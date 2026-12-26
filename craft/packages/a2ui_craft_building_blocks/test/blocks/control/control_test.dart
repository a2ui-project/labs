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

// What every control shares (craft_building_blocks requirements 8 and 9):
// keyboard focus order and scaled text.

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../../harness.dart';

void main() {
  testWidgets('keyboard focus reaches every enabled control in order', (
    WidgetTester tester,
  ) async {
    await render(tester, '''
      widget root = Column(children: [
        Button(child: Text(text: "A"), onPressed: event "p" {}),
        TextInput(onChanged: event "c" {}),
        Checkbox(onChanged: event "c" {}),
        Switch(onChanged: event "c" {}),
        Radio(onChanged: event "c" {}),
        Slider(onChanged: event "c" {}),
        Select(options: ["a"], onChanged: event "c" {}),
        DatePicker(onChanged: event "c" {}),
        Button(child: Text(text: "B")),
      ]);
    ''', frame: const Size(400, 800));
    final List<double> tops = <double>[];
    for (int i = 0; i < 8; i++) {
      await tester.sendKeyEvent(LogicalKeyboardKey.tab);
      await tester.pump();
      final RenderBox box =
          FocusManager.instance.primaryFocus!.context!.findRenderObject()!
              as RenderBox;
      tops.add(box.localToGlobal(box.size.center(Offset.zero)).dy);
    }
    // Each control's center, top to bottom: 40 per control, a Switch and a
    // Checkbox 40, the Slider 40.
    expect(tops, <double>[20, 60, 100, 140, 180, 220, 260, 300]);
  });

  testWidgets('fields grow with scaled text', (WidgetTester tester) async {
    await render(tester, '''
      widget root = Column(children: [
        TextInput(value: "abc", onChanged: event "c" {}),
        Select(value: "a", options: ["a"], onChanged: event "c" {}),
        DatePicker(value: "2026-12-02", onChanged: event "c" {}),
        Button(child: Text(text: "OK"), onPressed: event "p" {}),
        Text(text: "body"),
      ]);
    ''', textScale: 2);
    final List<double> heights = <double>[
      for (final Element e in find.byType(InputDecorator).evaluate())
        rectOf(e).height,
    ];
    expect(heights, everyElement(greaterThanOrEqualTo(64)));
    expect(tester.getSize(find.text('abc')).height, 48);
    expect(tester.getSize(find.byType(FilledButton)).height, 64);
    expect(tester.getSize(find.text('body')).height, 48);
  });
}
