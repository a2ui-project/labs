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

// One tap that fans out events: each event, handler application and host
// handler counts the size of the argument maps it merges, so a firing gives
// the host (and, through the A2UI integration, the agent) no more than its
// steps allow.
import 'package:a2ui_craft/a2ui_craft.dart' hide coreLibrary;
import 'package:test/test.dart';

import 'redteam_support.dart';

/// Fires the one handler of [source] with [arguments] and converts its events
/// as `A2uiProps.effects` does, within a time bound.
FireResult fireAndConvert(String source, Map<String, Object?> arguments) {
  final CraftRuntime runtime = runtimeOf(source);
  final Expansion e = runtime.expand();
  expect(e.errors, isEmpty);
  return within(1000, () {
    final FireResult r = runtime.fire(handlersIn(e.root).single, arguments);
    for (final HostEvent event in r.events) {
      a2uiJson(event.arguments);
    }
    return r;
  });
}

void main() {
  final String events =
      '''
import core;
widget Root = Button(onPressed: [...for i in ${itemsOf(16000)}: event "e" {}]);
''';

  test('host event arguments of 50,000 numbers merged into 16,000 events', () {
    final FireResult r = fireAndConvert(events, <String, Object?>{
      'v': <Object>[for (int i = 0; i < 50000; i += 1) i],
    });
    expect(r.errors.single.kind, FireErrorKind.stepsExceeded);
  });

  test('a host event argument of 64 KB merged into 16,000 events', () {
    final FireResult r = fireAndConvert(events, <String, Object?>{
      'v': 'v' * 65536,
    });
    expect(r.errors.single.kind, FireErrorKind.stepsExceeded);
  });

  test('a 64 KB string in the arguments of 16,000 events', () {
    final FireResult r = fireAndConvert('''
import core;
widget Root = let s = "${'s' * 65000}" in Button(onPressed: [...for i in ${itemsOf(16000)}: event "e" {s: s}]);
''', const <String, Object?>{});
    expect(r.errors.single.kind, FireErrorKind.stepsExceeded);
  });

  test('a host handler under 8,000 handler applications', () {
    final CraftRuntime runtime = CraftRuntime(
      registryOf('''
import core;
widget Root = Button(onPressed: [...for i in ${itemsOf(8000)}: call args.h {}]);
'''),
      library: mainLibrary,
      widget: 'Root',
      args: <String, Object?>{'h': const HostHandler('h')},
    );
    final Expansion e = runtime.expand();
    expect(e.errors, isEmpty);
    final FireResult r = within(
      1000,
      () => runtime.fire(handlersIn(e.root).single, <String, Object?>{
        'v': 'v' * 65536,
      }),
    );
    expect(r.errors.single.kind, FireErrorKind.stepsExceeded);
  });

  test('a fan-out within the budget gives its events', () {
    final FireResult r = fireAndConvert(events, <String, Object?>{'v': 1});
    expect(r.errors, isEmpty);
    expect(r.events, hasLength(16000));
  });
}
