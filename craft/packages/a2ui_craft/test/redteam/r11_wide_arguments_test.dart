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

// Work in proportion to a template's arguments or a payload's references,
// repeated in a loop, is charged as steps (or not done): from the review of
// #106. Each source stays within maxSteps and maxNodes before the fix.
import 'package:a2ui_craft/a2ui_craft.dart' hide coreLibrary;
import 'package:a2ui_craft/model.dart';
import 'package:test/test.dart';

import 'redteam_support.dart';

/// [count] arguments `a0: 0, a1: 0, ...`, as written in a call.
String arguments(int count) =>
    List<String>.generate(count, (int i) => 'a$i: 0').join(', ');

/// A runtime whose `Use` is `Column(children: [...for i in <25,000 items>:
/// [element]])`, called by `Root` with [count] arguments. The text format
/// has no bare `args`, so `Use` is built in the model and goes through a
/// blob, as an untrusted source can give it.
CraftRuntime loopIn(Object element, int count) {
  final RemoteWidgetLibrary parsed = parseLibraryFile(
    'import core; widget Root = Use(${arguments(count)});',
  );
  final ConstructorCall use = ConstructorCall('Column', <String, Object?>{
    'children': <Object?>[
      Loop(
        ConstructorCall('split', <String, Object?>{
          'value': 'a' * 25000,
          'separator': '',
        }),
        element,
      ),
    ],
  });
  final RemoteWidgetLibrary library = decodeLibraryBlob(
    encodeLibraryBlob(
      RemoteWidgetLibrary(parsed.imports, <WidgetDeclaration>[
        WidgetDeclaration('Use', null, use),
        ...parsed.widgets,
      ]),
    ),
  );
  return CraftRuntime(
    TemplateRegistry()
      ..setPrimitiveLibrary(coreLibrary, const Primitives())
      ..setTemplateLibrary(mainLibrary, library),
    library: mainLibrary,
    widget: 'Root',
  );
}

void main() {
  test('a payload left for firing reads args.<name> without a scan', () {
    final String prefix = 'a' * 64999;
    // 13 such names, and the reference, fit in maxSourceBytes. Comparing
    // them was quick even when the names were scanned; the test keeps the
    // case covered.
    final String args = List<String>.generate(
      13,
      (int i) => '$prefix${String.fromCharCode(97 + i)}: 0',
    ).join(', ');
    final CraftRuntime runtime = runtimeOf('''
import core;
widget Use = Column(children: [
  ...for i in ${itemsOf(25000)}: Button(onPressed: event "e" {a: args.${prefix}a, b: event.x}),
]);
widget Root = Use($args);
''');
    expect(within(1000, runtime.expand).errors, isEmpty);
  });

  test('a payload left for firing reads args.<name> of 64,000 arguments', () {
    final CraftRuntime runtime = runtimeOf('''
import core;
widget Use = Column(children: [
  ...for i in ${itemsOf(25000)}: Button(onPressed: event "e" {a: args.a0, b: event.x}),
]);
widget Root = Use(${arguments(64000)});
''');
    expect(within(1000, runtime.expand).errors, isEmpty);
  });

  test('a payload left for firing reading bare args counts the arguments', () {
    final CraftRuntime runtime = loopIn(
      const ConstructorCall('Button', <String, Object?>{
        'onPressed': EventHandler('e', <String, Object?>{
          'a': ArgsReference(<Object>[]),
          'b': EventArgReference(<Object>['x']),
        }),
      }),
      16000,
    );
    expect(
      within(1000, runtime.expand).errors.single.kind,
      ExpansionErrorKind.stepsExceeded,
    );
  });

  test('a payload left for firing counts its references', () {
    final String refs = List<String>.generate(
      5000,
      (int i) => 'k$i: data.a',
    ).join(', ');
    final CraftRuntime runtime = runtimeOf('''
import core;
widget Root = Column(children: [
  ...for i in ${itemsOf(25000)}: Button(onPressed: event "e" {e: event.x, $refs}),
]);
''');
    expect(
      within(1000, runtime.expand).errors.single.kind,
      ExpansionErrorKind.stepsExceeded,
    );
  });

  test('a payload that reads no event is not walked for its references', () {
    // The references sit in a switch case that is never taken, so
    // evaluating the payload takes no step for them.
    final String refs = List<String>.filled(90000, 'data.a').join(',');
    final CraftRuntime runtime = runtimeOf('''
import core;
widget Root = Column(children: [
  ...for i in ${itemsOf(9000)}: Button(onPressed: event "e" {k: switch 1 {1: 0, default: [$refs]}}),
]);
''');
    within(750, runtime.expand);
  });

  test('reading bare args counts the arguments', () {
    final CraftRuntime runtime = loopIn(
      const Loop(
        ArgsReference(<Object>[]),
        ConstructorCall('Text', <String, Object?>{'text': 'ok'}),
      ),
      16000,
    );
    expect(
      within(1000, runtime.expand).errors.single.kind,
      ExpansionErrorKind.stepsExceeded,
    );
  });

  test('a template call counts its arguments, read or not', () {
    final CraftRuntime runtime = runtimeOf('''
import core;
widget Empty = Text(text: "ok");
widget Root = Column(children: [
  ...for i in ${itemsOf(25000)}: Empty(${arguments(16000)}),
]);
''');
    expect(
      within(1000, runtime.expand).errors.single.kind,
      ExpansionErrorKind.stepsExceeded,
    );
  });
}
