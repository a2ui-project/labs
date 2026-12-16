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

// A switch compares its input with each case key: the work units of
// comparing a wide map with a small one walk the smaller map, which the
// steps of the key already paid for (craft_runtime requirement 7).
import 'package:a2ui_craft/a2ui_craft.dart' hide coreLibrary;
import 'package:test/test.dart';

import 'redteam_support.dart';

void main() {
  test('a switch on a wide map against many small map keys', () {
    final String cases = List<String>.generate(
      8000,
      (int i) => 'orElse(value: {x: $i}, otherwise: 0): "c"',
    ).join(', ');
    final CraftRuntime runtime = runtimeOf(
      '''
import core;
widget Root = Text(text: switch data.m {$cases, default: "z"});
''',
      data: <String, Object?>{
        'm': <String, Object?>{for (int i = 0; i < 30000; i += 1) 'k$i': 0},
      },
    );
    within(500, runtime.expand);
  });
}
