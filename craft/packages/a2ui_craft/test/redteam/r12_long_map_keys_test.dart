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

// A map key longer than maxStringBytes is beyond the limits at every entry
// point that checks values (craft_limits requirement 6): host input, host
// function results, values read in the evaluator, event arguments, builder
// arguments and A2UI values.
import 'package:a2ui_craft/a2ui_craft.dart' hide coreLibrary;
import 'package:a2ui_craft/model.dart' show DataReference;
import 'package:test/test.dart';

import 'redteam_support.dart';

/// A map whose one key is longer than the default maxStringBytes.
Map<String, Object?> longKey() => <String, Object?>{'k' * 70000: 1};

String? kindOf(Expansion e) =>
    e.errors.isEmpty ? null : e.errors.first.kind.name;

void main() {
  test('host data and arguments', () {
    final CraftRuntime runtime = runtimeOf(
      'import core; widget Root = Text(text: "x");',
    );
    runtime.data = longKey();
    expect(kindOf(within(500, runtime.expand)), 'stringTooLong');
    runtime
      ..data = null
      ..args = <String, Object?>{'a': longKey()};
    expect(kindOf(within(500, runtime.expand)), 'stringTooLong');
  });

  test('host function results', () {
    final TemplateRegistry registry =
        registryOf('''
import core;
import fx;
widget Root = Text(text: fx::f());
''')..setHostFunctions(
          const LibraryName(<String>['fx']),
          <String, LocalFunction>{
            'f': LocalFunction(
              arguments: const <String, FunctionArgType>{},
              implementation: (_) => longKey(),
            ),
          },
        );
    final CraftRuntime runtime = CraftRuntime(
      registry,
      library: mainLibrary,
      widget: 'Root',
    );
    expect(kindOf(within(500, runtime.expand)), 'stringTooLong');
  });

  test('a value read in the evaluator', () {
    expect(
      () => within(
        500,
        () => registryOf('import core; widget Root = Text();').evaluate(
          const DataReference(<Object>['m']),
          library: mainLibrary,
          data: <String, Object?>{'m': longKey()},
        ),
      ),
      throwsA(
        isA<EvaluationException>().having(
          (EvaluationException e) => e.kind,
          'kind',
          EvaluationErrorKind.stringTooLong,
        ),
      ),
    );
  });

  test('event arguments and builder arguments', () {
    final CraftRuntime runtime = runtimeOf('''
import core;
widget Root = Column(b: (x) => Text(text: "x"), children: [Button(onPressed: event "e" {})]);
''');
    final Expansion e = runtime.expand();
    expect(
      within(
        500,
        () => runtime.fire(handlersIn(e.root).single, longKey()),
      ).errors.single.kind,
      FireErrorKind.stringTooLong,
    );
    final BuilderNode builder =
        (e.root as WidgetNode).arguments['b']! as BuilderNode;
    expect(
      kindOf(within(500, () => runtime.expandBuilder(builder, 0, longKey()))),
      'stringTooLong',
    );
  });

  test('A2UI bound values', () {
    const TemplateInterface interface = TemplateInterface(<String, ArgKind>{
      'v': ArgKind.value,
    }, checkable: false);
    final TemplateArgs args = within(
      500,
      () => TemplateArgs.from(interface, <String, Object?>{
        'v': BoundValue(longKey()),
      }),
    );
    expect(args.beyondLimits?.limit, CraftLimit.maxStringBytes);
  });
}
