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

// A class of many class escapes builds and sorts many ranges: compiling a
// pattern counts them, and a pattern repeated in a loop is parsed once.
import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:test/test.dart';

import 'redteam_support.dart';

void main() {
  test('a class of class escapes in a loop', () {
    final String pattern = '[${r'\\S\\W\\D' * 42}]';
    final CraftRuntime runtime = runtimeOf('''
import core;
widget Root = Column(c: [...for i in ${itemsOf(30000)}: regexFind(value: "", pattern: "$pattern")]);
''');
    final Expansion e = within(1000, runtime.expand);
    expect(e.errors.single.kind, ExpansionErrorKind.stepsExceeded);
  }, timeout: const Timeout(Duration(minutes: 5)));
}
