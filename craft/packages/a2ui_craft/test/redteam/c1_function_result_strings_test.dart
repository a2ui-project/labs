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

// invokeFunction checks every function result with limitedValue, whose
// utf8Length walks each string: a result that holds a 65,000-character
// string costs its arguments' nodes in steps but 65,000 units of work per
// string, uncharged (the ⌊U/16⌋ rule of craft_functions requirement 6).
// Present since 1d2f222.
import 'package:test/test.dart';

import 'redteam_support.dart';

String loop(String call) =>
    '''
import core;
widget Root = let s = "${'s' * 65000}", l = [${List<String>.filled(1000, 's').join(', ')}]
  in Column(c: [...for i in ${itemsOf(60000)}: length(value: $call)]);
''';

void main() {
  test('orElse of a list of 1,000 references to a 65 KB string', () {
    within(1000, runtimeOf(loop('orElse(value: l, otherwise: 1)')).expand);
  }, timeout: const Timeout(Duration(minutes: 5)));

  test('listWith on that list', () {
    within(1000, runtimeOf(loop('listWith(list: l, value: 1)')).expand);
  }, timeout: const Timeout(Duration(minutes: 5)));

  test('orElse of the 65 KB string', () {
    within(1000, runtimeOf(loop('orElse(value: s, otherwise: 1)')).expand);
  }, timeout: const Timeout(Duration(minutes: 5)));
}
