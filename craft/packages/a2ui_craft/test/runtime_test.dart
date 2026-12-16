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

// Unit tests for what craft/conformance/craft/craft_runtime.yaml cannot
// express: nodes that only the binary format or the library model can hold,
// host input, and the runtime's notifications and snapshots.

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:a2ui_craft/model.dart';
import 'package:test/test.dart';

const LibraryName _main = LibraryName(<String>['main']);

class _Core extends PrimitiveLibrary {
  @override
  Iterable<String> get widgetNames => const <String>['Text', 'Button', 'Box'];

  @override
  Map<String, Map<String, Object?>> get widgetMeta =>
      <String, Map<String, Object?>>{
        for (final String name in widgetNames) name: const <String, Object?>{},
      };
}

TemplateRegistry _registry(RemoteWidgetLibrary main) => TemplateRegistry()
  ..setPrimitiveLibrary(coreLibrary, _Core())
  ..setTemplateLibrary(_main, main);

/// A runtime whose root is `root = Box(value: <value>)`, built in the model.
CraftRuntime _boxOf(Object value, {DynamicMap? state}) => CraftRuntime(
  _registry(
    RemoteWidgetLibrary(
      const <Import>[Import(coreLibrary)],
      <WidgetDeclaration>[
        WidgetDeclaration(
          'root',
          state,
          ConstructorCall('Box', <String, Object?>{'value': value}),
        ),
      ],
    ),
  ),
  library: _main,
  widget: 'root',
);

CraftRuntime _parsed(String source, {Object? data}) => CraftRuntime(
  _registry(parseLibraryFile(source)),
  library: _main,
  widget: 'root',
  data: data,
);

String? _errorKind(Expansion expansion) => switch (expansion.root) {
  ErrorNode(:final ExpansionErrorKind kind) => kind.name,
  _ => null,
};

void main() {
  group('nodes the text format does not produce', () {
    test('theme references are not evaluated', () {
      expect(
        _errorKind(_boxOf(const ThemeReference(<Object>['color'])).expand()),
        'notEvaluated',
      );
    });

    test('a loop outside a list is an invalid value', () {
      expect(
        _errorKind(_boxOf(const Loop(<Object?>[1], 'x')).expand()),
        'invalidValue',
      );
    });

    test('a loop whose output is a loop gives the inner elements', () {
      final Object value =
          (_boxOf(<Object?>[
                    const Loop(<Object?>[
                      1,
                      2,
                    ], Loop(<Object?>['a', 'b'], LoopReference(1, <Object>[]))),
                  ]).expand().root
                  as WidgetNode)
              .arguments['value']!;
      expect(value, <Object>[1, 1, 2, 2]);
    });

    test('a loop reference without its loop is an invalid value', () {
      expect(
        _errorKind(_boxOf(const LoopReference(0, <Object>[])).expand()),
        'invalidValue',
      );
      expect(
        _errorKind(_boxOf(const LoopReference(-1, <Object>[])).expand()),
        'invalidValue',
      );
    });

    test('a builder argument reference without its builder is invalid', () {
      expect(
        _errorKind(
          _boxOf(const WidgetBuilderArgReference('x', <Object>[])).expand(),
        ),
        'invalidValue',
      );
    });

    test('an event reference outside a payload is an invalid value', () {
      expect(
        _errorKind(_boxOf(const EventArgReference(<Object>['value'])).expand()),
        'invalidValue',
      );
    });

    test('an event reference read through an argument is outside it', () {
      // The text format rejects event.value outside a payload; built with the
      // model, the argument is evaluated where it is written, at expansion.
      final CraftRuntime runtime = CraftRuntime(
        _registry(
          RemoteWidgetLibrary(
            const <Import>[Import(coreLibrary)],
            <WidgetDeclaration>[
              WidgetDeclaration(
                'F',
                const <String, Object?>{'v': 0},
                ConstructorCall('Box', <String, Object?>{
                  'value': const SetStateHandler(
                    StateReference(<Object>['v']),
                    ArgsReference(<Object>['x']),
                  ),
                }),
              ),
              const WidgetDeclaration(
                'root',
                null,
                ConstructorCall('F', <String, Object?>{
                  'x': EventArgReference(<Object>['value']),
                }),
              ),
            ],
          ),
        ),
        library: _main,
        widget: 'root',
      );
      expect(_errorKind(runtime.expand()), 'invalidValue');
    });

    test('a setter without parts names no existing state', () {
      final CraftRuntime runtime = _boxOf(
        const SetStateHandler(StateReference(<Object>[]), 1),
        state: <String, Object?>{'a': 0},
      );
      final WidgetNode box = runtime.expand().root as WidgetNode;
      final FireResult result = runtime.fire(box.arguments['value']!);
      expect(result.errors.single.kind, FireErrorKind.unknownState);
      expect(result.stateChanged, isFalse);
    });
  });

  group('host input', () {
    test('arguments and data must be values', () {
      final TemplateRegistry registry = _registry(
        parseLibraryFile('import core; widget root = Text();'),
      );
      expect(
        () => CraftRuntime(
          registry,
          library: _main,
          widget: 'root',
          args: <String, Object?>{'x': Object()},
        ),
        throwsArgumentError,
      );
      expect(
        () => CraftRuntime(
          registry,
          library: _main,
          widget: 'root',
          data: <String, Object?>{'h': const HostHandler('id')},
        ),
        throwsArgumentError,
        reason: 'host handlers are allowed only in arguments',
      );
      expect(
        () => CraftRuntime(
          registry,
          library: _main,
          widget: 'root',
          data: <Object?>[const HostWidget('id')],
        ),
        throwsArgumentError,
        reason: 'host widgets are allowed only in arguments',
      );
      final CraftRuntime runtime = CraftRuntime(
        registry,
        library: _main,
        widget: 'root',
        args: <String, Object?>{
          'h': <Object?>[const HostHandler('id'), null],
          'w': <String, Object?>{'a': const HostWidget('w')},
        },
        data: <Object?, Object?>{'untyped': 1},
      );
      expect(runtime.args['h'], <Object>[const HostHandler('id'), missing]);
      expect(runtime.args['w'], <String, Object>{'a': const HostWidget('w')});
      expect(() => runtime.data = <int, Object?>{1: 2}, throwsArgumentError);
      expect(
        () => runtime.fire(missing, <String, Object?>{'x': Object()}),
        throwsArgumentError,
      );
    });

    test('a builder key is a string or an integer, its argument a value', () {
      final CraftRuntime runtime = _parsed(
        'import core; widget root = Box(b: (x) => Text());',
      );
      final WidgetNode box = runtime.expand().root as WidgetNode;
      final BuilderNode builder = box.arguments['b']! as BuilderNode;
      expect(
        () => runtime.expandBuilder(builder, 1.5, null),
        throwsArgumentError,
      );
      expect(runtime.expandBuilder(builder, 'k', null).root, isA<WidgetNode>());
      expect(
        () => runtime.expandBuilder(builder, 'k', const HostWidget('w')),
        throwsArgumentError,
        reason: 'a builder argument is a value',
      );
    });
  });

  group('builder keys', () {
    const String source = '''
      import core;
      widget C { n: 0 } = Box(n: state.n, set: set state.n = add(a: state.n, b: 1));
      widget root = Box(children: [
        Box(b: (x) => C()),
        Box(b: (x) => Box(inner: (y) => C())),
      ]);
    ''';
    BuilderNode builderAt(CraftRuntime runtime, int child) =>
        (((runtime.expand().root as WidgetNode).arguments['children']!
                        as List<Object>)[child]
                    as WidgetNode)
                .arguments['b']!
            as BuilderNode;

    test('keys are strings or integers', () {
      final CraftRuntime runtime = _parsed(source);
      expect(
        () => runtime.keepBuilderKeys(builderAt(runtime, 0), <Object>[1.5]),
        throwsArgumentError,
      );
    });

    test('a long-lived list of unique ids keeps only its current keys', () {
      final CraftRuntime runtime = _parsed(source);
      final BuilderNode builder = builderAt(runtime, 0);
      final List<Object> setters = <Object>[];
      for (int i = 0; i < 2000; i += 1) {
        final WidgetNode output =
            runtime.expandBuilder(builder, 'id$i', null).root as WidgetNode;
        setters.add(output.arguments['set']!);
        // The items change: the root is expanded again, then the list says
        // which keys it has.
        runtime.expand();
        runtime.keepBuilderKeys(builder, <Object>['id$i']);
      }
      for (int i = 0; i < 1999; i += 1) {
        expect(
          runtime.fire(setters[i]).errors.single.kind,
          FireErrorKind.unknownState,
          reason: 'id$i was dropped',
        );
      }
      expect(runtime.fire(setters.last).errors, isEmpty);
      expect(runtime.retained, (instances: 1, builders: 1));
    });

    test('dropped outputs leave no record of the builders in them', () {
      final CraftRuntime runtime = _parsed(source);
      final BuilderNode outer = builderAt(runtime, 1);
      for (int i = 0; i < 1000; i += 1) {
        final BuilderNode inner =
            (runtime.expandBuilder(outer, 'id$i', null).root as WidgetNode)
                    .arguments['inner']!
                as BuilderNode;
        runtime.expandBuilder(inner, 'x', null);
        runtime.keepBuilderKeys(outer, <Object>['id$i']);
      }
      expect(runtime.retained, (instances: 1, builders: 2));
    });

    test('dropping a key drops the outputs of the builders in it', () {
      final CraftRuntime runtime = _parsed(source);
      final BuilderNode outer = builderAt(runtime, 1);
      final BuilderNode inner =
          (runtime.expandBuilder(outer, 0, null).root as WidgetNode)
                  .arguments['inner']!
              as BuilderNode;
      final Object set =
          (runtime.expandBuilder(inner, 'x', null).root as WidgetNode)
              .arguments['set']!;
      runtime.keepBuilderKeys(outer, const <Object>[]);
      expect(runtime.fire(set).errors.single.kind, FireErrorKind.unknownState);
    });

    test('a nested builder drops keys after the root is expanded again', () {
      final CraftRuntime runtime = _parsed(source);
      final BuilderNode outer = builderAt(runtime, 1);
      final BuilderNode inner =
          (runtime.expandBuilder(outer, 0, null).root as WidgetNode)
                  .arguments['inner']!
              as BuilderNode;
      final Object set =
          (runtime.expandBuilder(inner, 'x', null).root as WidgetNode)
              .arguments['set']!;
      runtime.expand();
      runtime.keepBuilderKeys(inner, const <Object>['y']);
      expect(runtime.fire(set).errors.single.kind, FireErrorKind.unknownState);
    });
  });

  group('reloads', () {
    test('registering the same library object again resets the state', () {
      final RemoteWidgetLibrary library = parseLibraryFile('''
        import core;
        widget root { n: 0 } = Box(value: state.n, set: set state.n = 5);
      ''');
      final TemplateRegistry registry = _registry(library);
      final CraftRuntime runtime = CraftRuntime(
        registry,
        library: _main,
        widget: 'root',
      );
      Object value() =>
          (runtime.expand().root as WidgetNode).arguments['value']!;
      final WidgetNode box = runtime.expand().root as WidgetNode;
      runtime.fire(box.arguments['set']!);
      expect(value(), 5);
      registry.setPrimitiveLibrary(
        const LibraryName(<String>['other']),
        _Core(),
      );
      expect(value(), 5, reason: 'another library changed');
      registry.setTemplateLibrary(_main, library);
      expect(value(), 0);
      expect(
        runtime.fire(box.arguments['set']!).errors.single.kind,
        FireErrorKind.unknownState,
        reason: 'a setter of the old instance',
      );
    });

    test('every registration or removal of a name is a new generation', () {
      final TemplateRegistry registry = TemplateRegistry();
      const LibraryName name = LibraryName(<String>['x']);
      expect(registry.generation(name), 0);
      final RemoteWidgetLibrary library = parseLibraryFile('widget a = B();');
      registry.setTemplateLibrary(name, library);
      registry.setTemplateLibrary(name, library);
      expect(registry.generation(name), 2);
      registry.setPrimitiveLibrary(name, _Core());
      registry.removeLibrary(name);
      expect(registry.generation(name), 4);
      expect(registry.removeLibrary(name), isFalse);
      expect(registry.generation(name), 4, reason: 'nothing was removed');
      expect(registry.generation(const LibraryName(<String>['y'])), 0);
    });
  });

  group('notifications and snapshots', () {
    const String counter = '''
      import core;
      widget root { list: [0] } = Box(
        value: state.list,
        inc: set state.list.0 = 1,
        noop: event "e" {},
      );
    ''';

    test('listeners hear updates, setters that set state and refresh', () {
      final CraftRuntime runtime = _parsed(counter);
      int calls = 0;
      void listener() => calls += 1;
      runtime.addListener(listener);
      final WidgetNode box = runtime.expand().root as WidgetNode;
      runtime.data = 1;
      runtime.args = const <String, Object?>{};
      runtime.refresh();
      expect(calls, 3);
      expect(runtime.fire(box.arguments['noop']!).stateChanged, isFalse);
      expect(calls, 3);
      expect(runtime.fire(box.arguments['inc']!).stateChanged, isTrue);
      expect(calls, 4);
      runtime.removeListener(listener);
      runtime.refresh();
      expect(calls, 4);
    });

    test('refresh drops the state of a library registered again', () {
      final RemoteWidgetLibrary library = parseLibraryFile(counter);
      final TemplateRegistry registry = _registry(library);
      final CraftRuntime runtime = CraftRuntime(
        registry,
        library: _main,
        widget: 'root',
      );
      final WidgetNode box = runtime.expand().root as WidgetNode;
      registry.setPrimitiveLibrary(
        const LibraryName(<String>['other']),
        _Core(),
      );
      runtime.refresh();
      expect(
        runtime.fire(box.arguments['inc']!).stateChanged,
        isTrue,
        reason: 'another registration keeps the state',
      );
      registry.setTemplateLibrary(_main, library);
      runtime.refresh();
      final FireResult result = runtime.fire(box.arguments['inc']!);
      expect(result.stateChanged, isFalse);
      expect(result.errors.single.kind, FireErrorKind.unknownState);
      expect(runtime.expand().states.single.value, <String, Object>{
        'list': <Object>[0],
      });
    });

    test('an expansion keeps what it read when state changes', () {
      final CraftRuntime runtime = _parsed(counter);
      final Expansion before = runtime.expand();
      final WidgetNode box = before.root as WidgetNode;
      runtime.fire(box.arguments['inc']!);
      expect(box.arguments['value'], <Object>[0]);
      expect(before.states.single.value, <String, Object>{
        'list': <Object>[0],
      });
      expect((runtime.expand().root as WidgetNode).arguments['value'], <Object>[
        1,
      ]);
    });

    test('a payload that reads event is evaluated only when fired', () {
      int calls = 0;
      final TemplateRegistry registry =
          _registry(
            parseLibraryFile('''
              import core;
              import count;
              widget root { q: "" } = Box(
                value: state.q,
                onChanged: set state.q = count::tick(value: event.value),
              );
            '''),
          )..setHostFunctions(
            const LibraryName(<String>['count']),
            <String, LocalFunction>{
              'tick': LocalFunction(
                arguments: const <String, FunctionArgType>{
                  'value': FunctionArgType.string,
                },
                implementation: (DynamicMap arguments) {
                  calls += 1;
                  return arguments['value'];
                },
              ),
            },
          );
      final CraftRuntime runtime = CraftRuntime(
        registry,
        library: _main,
        widget: 'root',
      );
      int notified = 0;
      runtime.addListener(() => notified += 1);
      final Expansion before = runtime.expand();
      final WidgetNode box = before.root as WidgetNode;
      expect(calls, 0);
      expect(box.arguments['onChanged'], isA<SetStateValue>());
      expect(
        (box.arguments['onChanged']! as SetStateValue).value,
        isA<FireTimeValue>(),
      );
      final FireResult result = runtime.fire(
        box.arguments['onChanged']!,
        <String, Object?>{'value': 'abc'},
      );
      expect(result.errors, isEmpty);
      expect(result.stateChanged, isTrue);
      expect(calls, 1);
      expect(notified, 1);
      expect(box.arguments['value'], '', reason: 'expansions do not change');
      expect((runtime.expand().root as WidgetNode).arguments['value'], 'abc');
    });

    test('a failed payload says what failed', () {
      final CraftRuntime runtime = _parsed('''
        import core;
        widget root { q: "" } = Box(onChanged: set state.q = nope(v: event.value));
      ''');
      final WidgetNode box = runtime.expand().root as WidgetNode;
      final FireResult result = runtime.fire(
        box.arguments['onChanged']!,
        <String, Object?>{'value': 1},
      );
      expect(result.errors.single.kind, FireErrorKind.unknownFunction);
      expect(result.errors.single.message, contains('nope'));
      expect(result.stateChanged, isFalse);
    });

    test('errors carry a message for authors', () {
      final Expansion expansion = _parsed(
        'import core; widget root = Text(text: nope());',
      ).expand();
      expect(expansion.errors.single.node.message, contains('nope'));
      expect(expansion.errors.single.toString(), contains('unknownFunction'));
    });
  });
}
