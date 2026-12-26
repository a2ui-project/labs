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

// toNumber scales its digits by a power of ten with big integers, which a
// short value can make large (`1.5e308`, `1e-323`): it counts a unit per
// digit of that power, so a loop of such calls runs out of steps quickly.
import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:test/test.dart';

import 'redteam_support.dart';

void main() {
  for (final String value in <String>['1.5e308', '1e-323', '4.9e-324']) {
    test('toNumber of $value in a loop', () {
      final CraftRuntime runtime = runtimeOf('''
import core;
widget Root = Column(c: [...for i in ${itemsOf(20000)}: toNumber(value: "$value")]);
''');
      final Expansion e = within(1000, runtime.expand);
      expect(e.errors.single.kind, ExpansionErrorKind.stepsExceeded);
    });
  }
}
