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

// Unit tests of Craft's changes to the text format that check more than the
// conformance cases can: error messages and parsed nodes.

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:a2ui_craft/model.dart';
import 'package:test/test.dart';

Matcher _rejected(String message) => throwsA(
  isA<ParserException>().having(
    (ParserException e) => e.message,
    'message',
    message,
  ),
);

void main() {
  test('null.x is rejected alike in list, argument and map positions', () {
    const String message = 'null cannot be used as a symbol name';
    expect(
      () => parseLibraryFile('widget root = Box(a: [null.x]);'),
      _rejected(message),
    );
    expect(
      () => parseLibraryFile('widget root = Box(a: null.x);'),
      _rejected(message),
    );
    expect(
      () => parseLibraryFile('widget root = Box(a: {b: null.x});'),
      _rejected(message),
    );
    expect(
      () => parseLibraryFile('widget root = Box(\n  a: null\n  .x\n);'),
      _rejected(message),
    );
  });

  test('references are never duplicate switch keys', () {
    for (final String key in <String>['A.b', 'theme.a', 'media.w']) {
      expect(
        parseLibraryFile(
          'widget root = switch args.x { $key: Text(), $key: Text() };',
        ).widgets.single.root,
        isA<Switch>().having((Switch s) => s.outputs.length, 'cases', 2),
        reason: key,
      );
    }
  });
}
