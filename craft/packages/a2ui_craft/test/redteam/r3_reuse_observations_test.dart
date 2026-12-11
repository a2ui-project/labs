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

// Equal but new state or data read by many frames: deciding what to reuse
// compares at most maxSteps nodes (`craft_runtime`, requirement 15).
import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:test/test.dart';

import 'redteam_support.dart';

void main() {
  test('a tap that copies state does not make the next expansion slow', () {
    final String big = '[${List<String>.filled(20000, '0').join(',')}]';
    final CraftRuntime runtime = runtimeOf('''
import core;
widget T = Text(text: args.x.0);
widget Root {big: $big} = Column(children: [
  Button(onPressed: set state.big = [...for x in state.big: x, ...for y in event.e: y]),
  ...for i in ${itemsOf(20000)}: T(x: state.big),
]);
''');
    final Expansion first = runtime.expand();
    expect(first.errors, isEmpty);
    final FireResult fired = runtime.fire(
      handlersIn(first.root).single,
      const <String, Object?>{'e': <Object>[]},
    );
    expect(fired.errors, isEmpty);
    within(1000, runtime.expand);
  });

  test('host data set again does not make the next expansion slow', () {
    Map<String, Object?> data() => <String, Object?>{
      'items': <Object>[for (int i = 0; i < 90000; i += 1) i],
    };
    final CraftRuntime runtime = runtimeOf('''
import core;
widget T = Text(text: args.x.0);
widget Root = Column(children: [...for i in ${itemsOf(20000)}: T(x: data.items)]);
''', data: data());
    expect(runtime.expand().errors, isEmpty);
    runtime.data = data();
    within(1000, runtime.expand);
  });

  test('reusing frames that observe a map with a long key', () {
    final String longKey = 'k' * 65000;
    final CraftRuntime runtime = runtimeOf(
      '''
import core;
widget Item = Column(x: data.m);
widget Root = Column(children: [...for i in ${itemsOf(15000)}: Item()]);
''',
      data: <String, Object>{
        'm': <String, Object>{longKey: 1},
      },
    );
    expect(runtime.expand().errors, isEmpty);
    runtime.data = <String, Object>{
      'm': <String, Object>{longKey: 1},
    };
    expect(within(300, runtime.expand).errors, isEmpty);
  });

  test('reusing frames that read an argument of a long name', () {
    final String longName = 'n' * 65000;
    final CraftRuntime runtime = runtimeOf(
      '''
import core;
widget Item = Text(text: args.$longName);
widget Mid = Column(children: [
  Text(text: data.x),
  ...for i in ${itemsOf(15000)}: Item($longName: "ok"),
]);
widget Root = Mid();
''',
      data: <String, Object>{'x': 'a'},
    );
    expect(runtime.expand().errors, isEmpty);
    runtime.data = <String, Object>{'x': 'b'};
    expect(within(450, runtime.expand).errors, isEmpty);
  });

  test('reusing handlers that read a long argument name at fire time', () {
    final String longName = 'n' * 65000;
    final CraftRuntime runtime = runtimeOf(
      '''
import core;
widget Item = Button(onPressed: args.h);
widget Mid = Column(children: [
  Text(text: data.x),
  ...for i in ${itemsOf(15000)}: Item(h: event "e" {a: args.$longName, b: event.x}),
]);
widget Root = Mid($longName: "ok");
''',
      data: <String, Object>{'x': 'a'},
    );
    expect(runtime.expand().errors, isEmpty);
    runtime.data = <String, Object>{'x': 'b'};
    expect(within(1000, runtime.expand).errors, isEmpty);
  });
}
