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

// A pattern whose size overflows a 64-bit integer: sizes saturate, and the
// compiler emits no more than the size allows (`craft_functions`).
import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:test/test.dart';

import 'redteam_support.dart';

void main() {
  test('a pattern whose size overflows int64 is rejected quickly', () {
    final CraftRuntime runtime = runtimeOf('''
import core;
widget Root = Text(text: regex(value: "aaa", pattern: "(?:(?:(?:a{55109}){55109}){55109}){55109}"));
''');
    final Expansion e = within(1000, runtime.expand);
    expect(e.errors.single.kind, ExpansionErrorKind.invalidArgument);
  });
}
