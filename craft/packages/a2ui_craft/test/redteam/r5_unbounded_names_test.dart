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

// Long names (argument names, keys, reference parts) and long patterns
// copied into a string at each step and kept: messages, setter
// descriptions, and the keys of positions and instances. Names are bounded
// by maxStringBytes and messages quote them truncated, so an expansion keeps
// no more than its nodes allow. The loops are short enough that a regression
// shows as a slow test or long messages rather than running out of memory.
import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:test/test.dart';

import 'redteam_support.dart';

/// A name just within maxStringBytes.
final String longName = 'n' * 65000;

void expectShortMessages(Expansion e) {
  for (final ExpansionError error in e.errors) {
    expect(error.node.message.length, lessThan(400));
  }
}

void main() {
  test('a name longer than maxStringBytes is rejected when parsed', () {
    within(1000, () {
      expect(
        () => parseLibraryFile(
          'import core;\nwidget Root = Text(${'x' * 500000}: 1);',
        ),
        throwsA(
          isA<ParserException>().having(
            (ParserException e) => e.limit,
            'limit',
            CraftLimit.maxStringBytes,
          ),
        ),
      );
    });
  });

  test('a. a long unknown argument name in a loop', () {
    final CraftRuntime runtime = runtimeOf('''
import core;
widget Root = Column(children: [...for i in ${itemsOf(4000)}: Text(text: concat($longName: 1))]);
''');
    final Expansion e = within(1000, runtime.expand);
    expect(e.errors, hasLength(4000));
    expectShortMessages(e);
  });

  test('b. an invalid 64 KB pattern in a loop', () {
    final CraftRuntime runtime = runtimeOf('''
import core;
widget Root = let p = "${'a' * 65000}" in Column(children: [...for i in ${itemsOf(4000)}: Text(text: regex(value: "", pattern: p))]);
''');
    final Expansion e = within(1000, runtime.expand);
    expect(e.errors, hasLength(4000));
    expectShortMessages(e);
  });

  test('c. a long argument name above template calls', () {
    final CraftRuntime runtime = runtimeOf('''
import core;
widget T = Text(text: 1);
widget S {n: 0} = Text(text: state.n);
widget Root {n: 0} = Column($longName: [...for i in ${itemsOf(8000)}: [T(), S(), Button(onPressed: set state.n = i)]]);
''');
    final Expansion first = within(1000, runtime.expand);
    expect(first.errors, isEmpty);
    expect(first.states, hasLength(8001));
    // A tap changes the state that every frame reads; the next expansion
    // finds each frame's position again.
    runtime.fire(handlersIn(first.root).first, const <String, Object?>{});
    expect(within(1000, runtime.expand).errors, isEmpty);
  });

  test('d. setters with long paths', () {
    final String path = '.$longName' * 9;
    final CraftRuntime runtime = runtimeOf('''
import core;
widget Root {x: 0} = Button(onPressed: [...for i in ${itemsOf(4000)}: set state.x$path${'.a' * 90} = 1]);
''');
    final Expansion e = within(1000, runtime.expand);
    expect(e.errors, isEmpty);
    final FireResult fired = within(
      1000,
      () => runtime.fire(handlersIn(e.root).single, const <String, Object?>{}),
    );
    expect(fired.errors, hasLength(4000));
    for (final FireError error in fired.errors) {
      expect(error.message.length, lessThan(400));
    }
  });

  test('e. reading a long argument name in a loop hashes it once', () {
    final CraftRuntime runtime = runtimeOf('''
import core;
widget Use = Column(x: [...for i in ${itemsOf(60000)}: args.$longName]);
widget Root = Use($longName: "ok");
''');
    expect(within(1000, runtime.expand).errors, isEmpty);
  });

  test('f. reading a long builder argument name in a loop hashes it once', () {
    final CraftRuntime runtime = runtimeOf('''
import core;
widget Root = Column(
  b: ($longName) => Column(x: [...for i in ${itemsOf(60000)}: $longName.x]),
);
''');
    final Expansion e = runtime.expand();
    expect(e.errors, isEmpty);
    final BuilderNode builder =
        (e.root as WidgetNode).arguments['b']! as BuilderNode;
    expect(
      within(
        1000,
        () => runtime.expandBuilder(builder, 0, <String, Object>{'x': 'ok'}),
      ).errors,
      isEmpty,
    );
  });

  test('g. comparing maps with distinct long keys hashes neither', () {
    final String k1 = 'a' * 65000;
    final String k2 = 'b' * 65000;
    final CraftRuntime runtime = runtimeOf('''
import core;
widget Root {a: {$k1: 1}, b: {$k2: 1}} = Column(children: [
  ...for i in ${itemsOf(12000)}: Text(text: equals(a: state.a, b: state.b)),
]);
''');
    expect(within(1000, runtime.expand).errors, isEmpty);
  });
}
