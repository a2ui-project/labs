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

// An integer literal of a million digits is rejected in linear time
// (`craft_text_format`, requirement 1).
import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:test/test.dart';

import 'redteam_support.dart';

void main() {
  test('an integer literal of a million digits is rejected quickly', () {
    final String source =
        'import core;\nwidget Root = Text(text: ${'1' * 1000000});\n';
    within(1000, () {
      expect(() => parseLibraryFile(source), throwsA(isA<ParserException>()));
    });
  });

  test('in a data file too', () {
    final String source = '{a: ${'9' * 1000000}}';
    within(1000, () {
      expect(() => parseDataFile(source), throwsA(isA<ParserException>()));
    });
  });
}
