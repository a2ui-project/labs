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

// Event names and map keys are names of up to maxStringBytes: a firing
// counts them with the size of what it merges, so one tap gives the host
// (and, through A2uiProps.effects, the agent) no more than its steps allow.
import 'package:a2ui_craft/a2ui_craft.dart' hide coreLibrary;
import 'package:test/test.dart';

import 'redteam_support.dart';

/// The code units that the JSON of [value] holds in strings and keys.
int units(Object? value) => switch (value) {
  final String s => s.length,
  final List<Object?> l => l.fold(0, (int a, Object? e) => a + units(e)),
  final Map<String, Object?> m => m.entries.fold(
    0,
    (int a, MapEntry<String, Object?> e) => a + e.key.length + units(e.value),
  ),
  _ => 0,
};

/// Fires the one handler of [source] and returns the code units of the
/// A2UI dispatch payloads that its events give.
int fireAndMeasure(String source) {
  final CraftRuntime runtime = runtimeOf(source);
  final Expansion e = runtime.expand();
  expect(e.errors, isEmpty);
  final FireResult r = runtime.fire(handlersIn(e.root).single);
  int total = 0;
  for (final HostEvent event in r.events) {
    final TemplateEvent t = event as TemplateEvent;
    total += units(
      DispatchAction(t.name, a2uiJson(t.arguments)! as JsonMap).payload,
    );
  }
  return total;
}

void main() {
  // 16 code units per step of the firing, as for string values.
  final int bound = 16 * 16 * CraftLimits.defaults.maxSteps;

  test('40,000 events named by a 65,000-character name', () {
    expect(
      fireAndMeasure('''
import core;
widget Root = Button(onPressed: [...for i in ${itemsOf(40000)}: event "${'n' * 65000}" {}]);
'''),
      lessThan(bound),
    );
  });

  test('2,800 events with a shared map of 15 keys of 65,000 characters', () {
    final String keys = <String>[
      for (int i = 0; i < 15; i += 1) '${'k' * 64990}$i: 1',
    ].join(', ');
    expect(
      fireAndMeasure('''
import core;
widget Root = let m = {$keys} in Button(onPressed: [...for i in ${itemsOf(2800)}: event "e" {m: m}]);
'''),
      lessThan(bound),
    );
  });
}
