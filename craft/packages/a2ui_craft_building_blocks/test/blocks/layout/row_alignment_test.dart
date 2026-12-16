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

// A Text next to a control in a Row (craft_building_blocks requirement 4):
// at the default `start` the text sits at the top of the control's 40, above
// its centered label; `center` lines them up.

import 'package:flutter_test/flutter_test.dart';

import '../../harness.dart';

double _middle(WidgetTester tester, String text) =>
    tester.getCenter(find.text(text)).dy;

void main() {
  const String row = '''
    Text(text: "ISS-1"),
    Checkbox(value: true, label: "Title", onChanged: event "c" {}),
    Button(child: Text(text: "Go"), onPressed: event "p" {}),
  ''';

  testWidgets('at the default start, a text is above a control label', (
    WidgetTester tester,
  ) async {
    await render(tester, 'widget root = Row(gap: 8, children: [$row]);');
    expect(tester.getTopLeft(find.text('ISS-1')).dy, 0);
    expect(_middle(tester, 'ISS-1'), lessThan(_middle(tester, 'Title')));
  });

  testWidgets('center lines a text up with control labels', (
    WidgetTester tester,
  ) async {
    await render(
      tester,
      'widget root = Row(gap: 8, crossAxisAlignment: "center", children: [$row]);',
    );
    expect(_middle(tester, 'ISS-1'), _middle(tester, 'Title'));
    expect(_middle(tester, 'ISS-1'), _middle(tester, 'Go'));
  });
}
