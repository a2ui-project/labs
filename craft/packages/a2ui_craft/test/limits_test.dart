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

// Unit tests of the limits feature that the shared conformance cases cannot
// express: inputs at the engine's default limits that used to overflow the
// stack, and the Dart API.

import 'dart:typed_data';

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:a2ui_craft/model.dart';
import 'package:test/test.dart';

import 'support/time_bound.dart';

const LibraryName _main = LibraryName(<String>['main']);
const LibraryName _core = LibraryName(<String>['core']);

class _Core extends PrimitiveLibrary {
  @override
  Map<String, Map<String, Object?>> get widgetMeta =>
      const <String, Map<String, Object?>>{
        'Text': <String, Object?>{},
        'Button': <String, Object?>{},
        'List': <String, Object?>{},
      };

  @override
  Iterable<String> get widgetNames => widgetMeta.keys;
}

TemplateRegistry _registry(String source, {CraftLimits? limits}) =>
    TemplateRegistry(limits: limits)
      ..setPrimitiveLibrary(_core, _Core())
      ..setTemplateLibrary(_main, parseLibraryFile(source, limits: limits));

Object _nestedList(int depth) {
  Object value = 1;
  for (int i = 0; i < depth; i += 1) {
    value = <Object>[value];
  }
  return value;
}

Matcher _limit(CraftLimit limit) => anyOf(
  isA<ParserException>().having((ParserException e) => e.limit, 'limit', limit),
  isA<BlobFormatException>().having(
    (BlobFormatException e) => e.limit,
    'limit',
    limit,
  ),
  isA<CraftLimitException>().having(
    (CraftLimitException e) => e.limit,
    'limit',
    limit,
  ),
);

void main() {
  group('deep input at the default limits fails cleanly', () {
    const int depth = 10000;

    test('a deeply nested source', () {
      final String list = '${'[' * depth}1${']' * depth}';
      expect(
        () => parseLibraryFile('widget A = Text(text: $list);'),
        throwsA(_limit(CraftLimit.maxDepth)),
      );
      expect(
        () => parseDataFile('{a: $list}'),
        throwsA(_limit(CraftLimit.maxDepth)),
      );
    });

    test('a data blob of 10,000 nested lists (about 90 KB)', () {
      final BytesBuilder blob = BytesBuilder()
        ..add(<int>[0xFE, 0x43, 0x52, 0x44, 1, 0, 1, 0]);
      for (int i = 0; i < depth; i += 1) {
        blob
          ..addByte(0x05)
          ..add(<int>[1, 0, 0, 0, 0, 0, 0, 0]);
      }
      blob.addByte(0x00);
      expect(
        () => decodeDataBlob(blob.toBytes()),
        throwsA(_limit(CraftLimit.maxDepth)),
      );
    });

    test('a deeply nested expression and value in the evaluator', () {
      final TemplateRegistry registry = TemplateRegistry();
      expect(
        () => registry.evaluate(_nestedList(depth), library: _main),
        throwsA(
          isA<EvaluationException>().having(
            (EvaluationException e) => e.kind,
            'kind',
            EvaluationErrorKind.depthExceeded,
          ),
        ),
      );
      expect(
        () => registry.evaluate(
          const ArgsReference(<Object>['a']),
          library: _main,
          args: <String, Object>{'a': _nestedList(depth)},
        ),
        throwsA(
          isA<EvaluationException>().having(
            (EvaluationException e) => e.kind,
            'kind',
            EvaluationErrorKind.depthExceeded,
          ),
        ),
      );
    });

    test('a library built with deep nesting is not registered', () {
      final TemplateRegistry registry = TemplateRegistry();
      final RemoteWidgetLibrary library = RemoteWidgetLibrary(
        const <Import>[],
        <WidgetDeclaration>[
          WidgetDeclaration(
            'A',
            null,
            ConstructorCall('Text', <String, Object?>{
              'text': _nestedList(depth),
            }),
          ),
        ],
      );
      expect(
        () => registry.setTemplateLibrary(_main, library),
        throwsA(_limit(CraftLimit.maxDepth)),
      );
    });

    test('a chain of 900 templates and deep host data', () {
      final StringBuffer source = StringBuffer('import core;\n');
      for (int i = 0; i < 900; i += 1) {
        source.writeln('widget W$i = W${i + 1}(c: args.c);');
      }
      source.writeln('widget W900 = Text(text: args.c);');
      final TemplateRegistry registry = _registry(source.toString());
      final CraftRuntime runtime = CraftRuntime(
        registry,
        library: _main,
        widget: 'W0',
        args: <String, Object?>{'c': 1},
      );
      expect(
        runtime.expand().errors.single.node.kind,
        ExpansionErrorKind.depthExceeded,
      );
      runtime
        ..args = <String, Object?>{'c': _nestedList(depth)}
        ..data = _nestedList(depth);
      expect(runtime.expand().toJson()['root'], <String, Object?>{
        r'$': 'error',
        'kind': 'depthExceeded',
      });
    });

    test('state that a setter nests deeper at each firing', () {
      final CraftRuntime runtime = CraftRuntime(
        _registry(
          'import core; widget S { v: 1 } = '
          'Button(onPressed: set state.v = [state.v]);',
        ),
        library: _main,
        widget: 'S',
      );
      FireResult? failed;
      for (int i = 0; i < 200 && failed == null; i += 1) {
        final WidgetNode root = runtime.expand().root as WidgetNode;
        final FireResult result = runtime.fire(root.arguments['onPressed']!);
        if (result.errors.isNotEmpty) failed = result;
      }
      expect(failed!.errors.single.kind, FireErrorKind.depthExceeded);
    });

    test('a string that doubles at each firing', () {
      final CraftRuntime runtime = CraftRuntime(
        _registry(
          'import core; widget S { s: "ab" } = Button('
          'onPressed: set state.s = concat(a: state.s, b: state.s));',
        ),
        library: _main,
        widget: 'S',
      );
      Expansion expansion = runtime.expand();
      for (int i = 0; i < 40 && expansion.errors.isEmpty; i += 1) {
        runtime.fire((expansion.root as WidgetNode).arguments['onPressed']!);
        expansion = runtime.expand();
      }
      expect(
        expansion.errors.single.node.kind,
        ExpansionErrorKind.stringTooLong,
      );
    });

    test('let bindings that would multiply a source exponentially', () {
      final StringBuffer source = StringBuffer('widget A = let a0 = [1, 1]');
      for (int i = 1; i < 40; i += 1) {
        source.write(', a$i = [a${i - 1}, a${i - 1}]');
      }
      source.write(' in Text(text: a39);');
      expect(
        () => parseLibraryFile(source.toString()),
        throwsA(_limit(CraftLimit.maxNodes)),
      );
    });

    test('nested loops over host data', () {
      final CraftRuntime runtime = CraftRuntime(
        _registry(
          'import core; widget L = Text(text: [...for a in data.l: '
          '[...for b in data.l: [...for c in data.l: Text(text: c)]]]);',
        ),
        library: _main,
        widget: 'L',
        data: <String, Object?>{'l': List<int>.generate(200, (int i) => i)},
      );
      expect(
        runtime.expand().errors.single.node.kind,
        ExpansionErrorKind.stepsExceeded,
      );
    });
  });

  group('firing does no more than an expansion counts', () {
    test('handler applications that double at each template', () {
      // 2^20 events from one firing if the handlers counted as one node.
      const int levels = 20;
      final StringBuffer source = StringBuffer('import core;\n')
        ..writeln('widget root = T0(h: event "boom" {});');
      for (int i = 0; i < levels - 1; i += 1) {
        source.writeln('widget T$i = T${i + 1}(h: call [args.h, args.h] {});');
      }
      source.writeln(
        'widget T${levels - 1} = Button(onTap: call [args.h, args.h] {});',
      );
      final Expansion expansion = CraftRuntime(
        _registry(source.toString()),
        library: _main,
        widget: 'root',
      ).expand();
      expect(
        expansion.errors.single.node.kind,
        ExpansionErrorKind.nodesExceeded,
      );
    });

    test('setters cannot grow the state beyond maxNodes across firings', () {
      final CraftRuntime runtime = CraftRuntime(
        _registry(
          'import core;\n'
          'widget S { step: 0, a: 0, b: 0, c: 0, d: 0 } = Button(\n'
          '  onPressed: switch state.step {\n'
          '    0: [set state.a = data.chunk, set state.step = 1],\n'
          '    1: [set state.b = data.chunk, set state.step = 2],\n'
          '    2: [set state.c = data.chunk, set state.step = 3],\n'
          '    default: set state.d = data.chunk,\n'
          '  },\n'
          ');',
          limits: CraftLimits(maxNodes: 60),
        ),
        library: _main,
        widget: 'S',
        data: <String, Object?>{'chunk': List<int>.filled(20, 0)},
      );
      final List<FireError> errors = <FireError>[];
      for (int i = 0; i < 4; i += 1) {
        final Expansion expansion = runtime.expand();
        expect(expansion.errors, isEmpty);
        final WidgetNode root = expansion.root as WidgetNode;
        errors.addAll(runtime.fire(root.arguments['onPressed']!).errors);
      }
      // The state has 6 nodes, then 26 and 46; a third chunk would make it
      // 66, in the third firing (`c`) and in the fourth (`d`).
      expect(errors.map((FireError e) => e.kind), <FireErrorKind>[
        FireErrorKind.nodesExceeded,
        FireErrorKind.nodesExceeded,
      ]);
    });
  });

  group('one firing does bounded work', () {
    // Each source replicates a handler 4^levels times through templates that
    // pass it on four times, in a few steps and source lines.
    String replicate(String name, String argument, int levels, String leaf) {
      final StringBuffer source = StringBuffer();
      for (int i = 0; i < levels; i += 1) {
        final String next = i == levels - 1 ? leaf : '$name${i + 1}';
        final String a = 'args.$argument';
        source.writeln('widget $name$i = $next($argument: [$a, $a, $a, $a]);');
      }
      return source.toString();
    }

    const Timeout timeout = Timeout(Duration(seconds: 60));
    final Duration quick = timeBound(10000);

    test('repeated setters on a large payload cannot cause quadratic work in '
        'fire()', () {
      // Small limits so the test runs fast while demonstrating
      // O(maxNodes^2) work: X0..X2 builds a 4^3 = 64-leaf (85-node) list;
      // U0..U2 repeats the setter 64 times. With maxNodes: 200, the
      // expansion must not succeed and then copy ~64 * 85 nodes in fire().
      const String source = '''
import core;
widget S = X0(x: [0, 0, 0, 0]);
widget X0 = X1(x: [args.x, args.x, args.x, args.x]);
widget X1 = X2(x: [args.x, args.x, args.x, args.x]);
widget X2 { v: 0 } = U0(s: set state.v = args.x);
widget U0 = U1(s: [args.s, args.s, args.s, args.s]);
widget U1 = U2(s: [args.s, args.s, args.s, args.s]);
widget U2 = Button(onPressed: [args.s, args.s, args.s, args.s]);
''';
      final CraftRuntime runtime = CraftRuntime(
        _registry(source, limits: CraftLimits(maxNodes: 200, maxSteps: 500)),
        library: _main,
        widget: 'S',
      );
      final Expansion expansion = runtime.expand();
      final List<FireError> fireErrors = expansion.errors.isEmpty
          ? runtime
                .fire((expansion.root as WidgetNode).arguments['onPressed']!)
                .errors
          : const <FireError>[];
      expect(expansion.errors.isNotEmpty || fireErrors.isNotEmpty, isTrue);
      expect(
        expansion.errors.single.node.kind,
        ExpansionErrorKind.nodesExceeded,
      );
    });

    test('setters of a large value count it at each place', () {
      // 4^7 = 16,384 setters of a 21,845-node list: 1.4 billion nodes
      // copied by one firing if a setter were one node.
      final String source =
          'import core;\n'
          'widget S = X0(x: [0, 0, 0, 0]);\n'
          '${replicate('X', 'x', 6, 'Y')}'
          'widget Y { v: 0 } = U0(s: set state.v = args.x);\n'
          '${replicate('U', 's', 7, 'Button')}';
      final Stopwatch watch = Stopwatch()..start();
      final Expansion expansion = CraftRuntime(
        _registry(source.replaceFirst('Button(s:', 'Button(onPressed:')),
        library: _main,
        widget: 'S',
      ).expand();
      expect(
        expansion.errors.single.node.kind,
        ExpansionErrorKind.nodesExceeded,
      );
      expect(watch.elapsed, lessThan(quick));
    }, timeout: timeout);

    // Roots whose onPressed fires [setters] on a state of 2,000 items of 5
    // nodes each (about 10,000 nodes) or more.
    String items(int count) => <String>[
      for (int i = 0; i < count; i += 1) '{ id: $i, a: "x", b: "y", c: false }',
    ].join(', ');

    FireResult fireRoot(CraftRuntime runtime, [int? child]) {
      final Expansion expansion = runtime.expand();
      expect(expansion.errors, isEmpty);
      WidgetNode node = expansion.root as WidgetNode;
      if (child != null) {
        node =
            (node.arguments['children']! as List<Object>)[child] as WidgetNode;
      }
      return runtime.fire(node.arguments['onPressed']!);
    }

    test('setters cost what they change, not the rest of the state', () {
      // 12 setters on about 10,000 nodes, and 4 on about 30,000: each costs
      // its copy of the state map and one node replaced and set.
      for (final (int count, int setters) in <(int, int)>[
        (2000, 12),
        (6000, 4),
      ]) {
        final String fields = <String>[
          for (int i = 0; i < setters; i += 1) 'f$i: ""',
        ].join(', ');
        final String fire = <String>[
          for (int i = 0; i < setters; i += 1) 'set state.f$i = "saved"',
        ].join(', ');
        final CraftRuntime runtime = CraftRuntime(
          _registry(
            'import core;\n'
            'widget S { items: [${items(count)}], $fields } = '
            'Button(onPressed: [$fire]);',
          ),
          library: _main,
          widget: 'S',
        );
        final FireResult result = fireRoot(runtime);
        expect(result.errors, isEmpty);
        expect(runtime.expand().states.single.value['f0'], 'saved');
      }
    });

    test('many setters on a large state are no quadratic work', () {
      // The first tap stores a 50,000-node list; the second fires 16,384
      // setters of another key, which copied the whole state each before.
      final String source =
          'import core;\n'
          'widget S { big: 0, x: 0 } = List(children: [\n'
          '  Button(onPressed: set state.big = data.big),\n'
          '  U0(s: set state.x = 1),\n'
          ']);\n'
          '${replicate('U', 's', 7, 'Button')}';
      final CraftRuntime runtime = CraftRuntime(
        _registry(source.replaceFirst('Button(s:', 'Button(onPressed:')),
        library: _main,
        widget: 'S',
        data: <String, Object?>{'big': List<int>.filled(49999, 0)},
      );
      expect(fireRoot(runtime, 0).errors, isEmpty);
      final Stopwatch watch = Stopwatch()..start();
      final FireResult result = fireRoot(runtime, 1);
      expect(watch.elapsed, lessThan(quick));
      expect(result.errors, isEmpty);
      expect(runtime.expand().states.single.value['x'], 1);
    }, timeout: timeout);

    test('setters that copy a wide state map stop at maxSteps', () {
      // 16,384 setters of one key of a 20,000-key map: each copies the map.
      final String keys = <String>[
        for (int i = 0; i < 20000; i += 1) 'k$i: 0',
      ].join(', ');
      final String source =
          'import core;\n'
          'widget S { $keys } = U0(s: set state.k0 = 1);\n'
          '${replicate('U', 's', 7, 'Button')}';
      final CraftRuntime runtime = CraftRuntime(
        _registry(source.replaceFirst('Button(s:', 'Button(onPressed:')),
        library: _main,
        widget: 'S',
      );
      final Stopwatch watch = Stopwatch()..start();
      final FireResult result = fireRoot(runtime);
      expect(watch.elapsed, lessThan(quick));
      expect(result.errors.single.kind, FireErrorKind.stepsExceeded);
      expect(result.stateChanged, isFalse);
      expect(runtime.expand().states.single.value['k0'], 0);
    }, timeout: timeout);

    test('at the default limits a setter beyond maxNodes fails alone', () {
      // Three taps each add 37,000 nodes; the third would give 111,003.
      final CraftRuntime runtime = CraftRuntime(
        _registry(
          'import core;\n'
          'widget S { step: 0, a: 0, b: 0, c: 0 } = Button(\n'
          '  onPressed: switch state.step {\n'
          '    0: [set state.a = data.chunk, set state.step = 1],\n'
          '    1: [set state.b = data.chunk, set state.step = 2],\n'
          '    default: [set state.c = data.chunk, event "after" {}],\n'
          '  },\n'
          ');',
        ),
        library: _main,
        widget: 'S',
        data: <String, Object?>{'chunk': List<int>.filled(36999, 0)},
      );
      expect(fireRoot(runtime).errors, isEmpty);
      expect(fireRoot(runtime).errors, isEmpty);
      final FireResult third = fireRoot(runtime);
      expect(third.errors.single.kind, FireErrorKind.nodesExceeded);
      expect(third.events.single, isA<TemplateEvent>());
    }, timeout: timeout);

    test('a setter subtracts the value it replaces', () {
      // The state reaches maxNodes (1,000) with a in the first tap, shrinks
      // to 15 nodes in the second and reaches 1,000 again with b in the
      // third, which only counts if the second subtracted the 986 nodes it
      // replaced; the fourth would give 1,985.
      final CraftRuntime runtime = CraftRuntime(
        _registry(
          'import core;\n'
          'widget S { a: 0, b: 0, step: 0, pad: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }'
          ' = Button(\n'
          '  onPressed: switch state.step {\n'
          '    0: [set state.a = data.chunk, set state.step = 1],\n'
          '    1: [set state.a = 0, set state.step = 2],\n'
          '    2: [set state.b = data.chunk, set state.step = 3],\n'
          '    default: set state.a = data.chunk,\n'
          '  },\n'
          ');',
          limits: CraftLimits(maxNodes: 1000),
        ),
        library: _main,
        widget: 'S',
        data: <String, Object?>{'chunk': List<int>.filled(985, 0)},
      );
      for (int tap = 0; tap < 3; tap += 1) {
        expect(fireRoot(runtime).errors, isEmpty, reason: 'tap $tap');
      }
      expect(runtime.expand().states.single.value['step'], 3);
      expect(fireRoot(runtime).errors.single.kind, FireErrorKind.nodesExceeded);
    });

    test('instances share their initial state', () {
      // 2,000 instances of a 90,001-node initial state: 180 million nodes
      // copied by one expansion if each instance copied it.
      final String zeros = List<String>.filled(90000, '0').join(', ');
      final CraftRuntime runtime = CraftRuntime(
        _registry(
          'import core;\n'
          'widget root = List(children: [...for i in data.items: S()]);\n'
          'widget S { l: [$zeros] } = Button(onPressed: set state.l.0 = 1);',
        ),
        library: _main,
        widget: 'root',
        data: <String, Object?>{'items': List<int>.filled(2000, 0)},
      );
      final Stopwatch watch = Stopwatch()..start();
      final Expansion expansion = runtime.expand();
      // About 0.1 s shared; seconds when each instance copies.
      expect(watch.elapsed, lessThan(timeBound(2000)));
      expect(expansion.errors, isEmpty);
      expect(expansion.states, hasLength(2000));
      expect(fireRoot(runtime, 0).errors, isEmpty);
      final List<ExpandedState> states = runtime.expand().states;
      expect((states[0].value['l']! as List<Object>).first, 1);
      expect((states[1].value['l']! as List<Object>).first, 0);
    }, timeout: timeout);

    test('events under a handler application with many arguments stop at '
        'maxSteps', () {
      // 4^7 = 16,384 events, each given the 10,000 arguments of the
      // application around them: 163.8 million map entries in one firing's
      // events without the budget.
      final String arguments = <String>[
        for (int i = 0; i < 10000; i += 1) 'k$i: 0',
      ].join(', ');
      final String source =
          'import core;\n'
          'widget S = H0(h: event "e" {});\n'
          '${replicate('H', 'h', 7, 'A')}'
          'widget A = Button(onPressed: call args.h {$arguments});\n';
      final CraftRuntime runtime = CraftRuntime(
        _registry(source),
        library: _main,
        widget: 'S',
      );
      final Expansion expansion = runtime.expand();
      expect(expansion.errors, isEmpty);
      final Stopwatch watch = Stopwatch()..start();
      final FireResult result = runtime.fire(
        (expansion.root as WidgetNode).arguments['onPressed']!,
      );
      expect(watch.elapsed, lessThan(quick));
      expect(result.errors.single.kind, FireErrorKind.stepsExceeded);
      expect(result.events, isEmpty);
    }, timeout: timeout);
  });

  group('let bindings that stand for many nodes', () {
    // Found by the work-bound fuzz test. 1,000 declarations, each binding a
    // chain that doubles 15 times to a list of 65,535 nodes and using it
    // once: within the limits, and a 300 KB source that parses quickly, but
    // 65 million nodes. Registering copied and checked every node (10 s),
    // deriving the catalog walked them (1 s), and the expansion walked each
    // payload's (6 s, 3,000 steps).
    String library({required bool calls}) {
      final StringBuffer source = StringBuffer('import core;\n');
      // With the root, the most declarations a library may have.
      final int n = calls ? 999 : 1000;
      if (calls) {
        source.writeln(
          'widget root = List(children: '
          '[${<String>[for (int i = 0; i < n; i += 1) 'W$i()'].join(', ')}]);',
        );
      }
      for (int i = 0; i < n; i += 1) {
        source.write('export widget W$i { x: 0 } = let a0 = [1, 1]');
        for (int k = 1; k < 15; k += 1) {
          source.write(', a$k = [a${k - 1}, a${k - 1}]');
        }
        source.writeln(' in Button(onPressed: set state.x = [event.v, a14]);');
      }
      return source.toString();
    }

    final Duration quick = timeBound(500);

    test('register and give their catalog in proportion to the source', () {
      final RemoteWidgetLibrary parsed = parseLibraryFile(
        library(calls: false),
      );
      final Stopwatch watch = Stopwatch()..start();
      final TemplateRegistry registry = TemplateRegistry()
        ..setPrimitiveLibrary(_core, _Core())
        ..setTemplateLibrary(_main, parsed);
      final RemoteWidgetLibrary copy = registry.templateLibrary(_main)!;
      expect(watch.elapsed, lessThan(quick), reason: 'registering');
      expect(copy.widgets, hasLength(1000));
      watch.reset();
      expect(templateCatalogSchemas(registry, _main), hasLength(1000));
      expect(watch.elapsed, lessThan(quick), reason: 'the catalog');
    });

    test('are checked as the nodes they stand for', () {
      // One use more is beyond maxNodes, though the check walks the
      // binding once.
      final RemoteWidgetLibrary parsed = parseLibraryFile(
        'widget W { x: 0 } = let a0 = [1, 1], a1 = [a0, a0], a2 = [a1, a1] '
        'in Button(onPressed: set state.x = [a2, a2]);',
      );
      void register(int maxNodes) => TemplateRegistry(
        limits: CraftLimits(maxNodes: maxNodes),
      ).setTemplateLibrary(_main, parsed);
      // The state (2), the button, its setter, the list and 2 × 15.
      register(35);
      expect(() => register(34), throwsA(_limit(CraftLimit.maxNodes)));
      final RemoteWidgetLibrary deep = parseLibraryFile(
        'widget W = let a0 = [1], a1 = [a0], a2 = [a1] in A(x: a2, y: [a2]);',
      );
      void registerDeep(int maxDepth) => TemplateRegistry(
        limits: CraftLimits(maxDepth: maxDepth),
      ).setTemplateLibrary(_main, deep);
      // A (1), y's list (2), a2 (3), a1 (4), a0 (5), 1 (6).
      registerDeep(6);
      expect(() => registerDeep(5), throwsA(_limit(CraftLimit.maxDepth)));
    });

    test('expand in proportion to the steps', () {
      final CraftRuntime runtime = CraftRuntime(
        _registry(library(calls: true)),
        library: _main,
        widget: 'root',
      );
      final Stopwatch watch = Stopwatch()..start();
      final Expansion expansion = runtime.expand();
      expect(watch.elapsed, lessThan(quick));
      expect(expansion.errors, isEmpty);
    });
  });

  group('CraftLimits', () {
    test('limits must be positive and maxDepth at most the ceiling', () {
      expect(() => CraftLimits(maxSteps: 0), throwsArgumentError);
      expect(
        () => CraftLimits(maxDepth: CraftLimits.maxDepthCeiling + 1),
        throwsArgumentError,
      );
      expect(
        CraftLimits(maxDepth: CraftLimits.maxDepthCeiling).maxDepth,
        CraftLimits.maxDepthCeiling,
      );
    });

    test('utf8Length counts as utf8.encode does', () {
      expect(utf8Length('a\u00E9\u20AC\u{1F600}'), 1 + 2 + 3 + 4);
      expect(utf8Length('\uD800a'), 3 + 1);
    });
  });

  test('an expansion reports the steps and nodes it counted', () {
    // Steps: the List call, its list, the loop and its input, and one call
    // per row; per row, the Text call, concat, args.item, the argument's
    // value m, "!", and concat's two arguments checked as values. Nodes:
    // the list, a text and a Text per row, the List.
    const String source = '''
      import core;
      widget root = List(children: [...for m in data.rows: Row(item: m)]);
      widget Row = Text(text: concat(a: args.item, b: "!"));
    ''';
    for (final bool incremental in <bool>[true, false]) {
      final CraftRuntime runtime = CraftRuntime(
        _registry(source),
        library: _main,
        widget: 'root',
        data: <String, Object?>{
          'rows': <Object?>['a', 'b'],
        },
        incremental: incremental,
      );
      final Expansion expansion = runtime.expand();
      expect((expansion.steps, expansion.nodes), (20, 6));
      final CraftRuntime limited = CraftRuntime(
        _registry(source, limits: CraftLimits(maxSteps: 19)),
        library: _main,
        widget: 'root',
        data: <String, Object?>{
          'rows': <Object?>['a', 'b'],
        },
        incremental: incremental,
      );
      expect(limited.expand().steps, 20, reason: 'the step beyond the limit');
    }
  });

  test('a rejected library leaves the registry unchanged', () {
    final TemplateRegistry registry = _registry(
      'import core; widget A = Text(text: "a");',
      limits: CraftLimits(maxNodes: 2),
    );
    expect(
      () => registry.setTemplateLibrary(
        _main,
        parseLibraryFile('import core; widget A = Text(text: [1]);'),
      ),
      throwsA(_limit(CraftLimit.maxNodes)),
    );
    expect(registry.generation(_main), 1);
    expect(
      CraftRuntime(registry, library: _main, widget: 'A').expand().toJson(),
      <String, Object?>{
        'root': <String, Object?>{
          r'$': 'widget',
          'name': 'core::Text',
          'args': <String, Object?>{'text': 'a'},
        },
        'states': <Object?>[],
        'errors': <Object?>[],
      },
    );
  });

  test('a builder output that runs out of steps does not keep the failure in '
      'the arguments it was reading', () {
    // The output takes 9 steps plus one per item of i.l; with 3 items it
    // runs out while it evaluates args.x, which an output without items
    // then reads again.
    final TemplateRegistry registry = _registry(
      'import core;\n'
      'widget root = W(x: [1, 2, 3]);\n'
      'widget W = List(item: (i) => '
      'Text(a: [...for k in i.l: k], b: args.x));',
      limits: CraftLimits(maxSteps: 10),
    );
    final CraftRuntime runtime = CraftRuntime(
      registry,
      library: _main,
      widget: 'root',
    );
    final BuilderNode builder =
        (runtime.expand().root as WidgetNode).arguments['item']! as BuilderNode;
    final Expansion stopped = runtime.expandBuilder(
      builder,
      0,
      <String, Object?>{
        'l': <int>[1, 2, 3],
      },
    );
    expect(stopped.errors.single.node.kind, ExpansionErrorKind.stepsExceeded);
    final Expansion output = runtime.expandBuilder(
      builder,
      1,
      <String, Object?>{'l': <int>[]},
    );
    expect(output.errors, isEmpty);
    expect((output.root as WidgetNode).arguments['b'], <Object>[1, 2, 3]);
  });

  group('names and reference parts', () {
    final Duration quick = timeBound(1000);

    void rejectedQuickly(void Function() body, CraftLimit limit) {
      final Stopwatch watch = Stopwatch()..start();
      expect(
        body,
        throwsA(
          allOf(
            _limit(limit),
            predicate((Object e) => '$e'.length < 400, 'quotes no long name'),
          ),
        ),
      );
      expect(watch.elapsed, lessThan(quick));
    }

    test('a source with a long name or a long reference is rejected', () {
      rejectedQuickly(
        () => parseLibraryFile('widget A = T(${'n' * 1000000}: 1);'),
        CraftLimit.maxStringBytes,
      );
      rejectedQuickly(
        () => parseLibraryFile('widget A = T(a: data${'.a' * 450000});'),
        CraftLimit.maxDepth,
      );
      rejectedQuickly(
        () => parseDataFile('{${'k' * 70000}: 1}'),
        CraftLimit.maxStringBytes,
      );
    });

    Uint8List blob(List<int> body) => Uint8List.fromList(<int>[
      0xFE, 0x43, 0x52, 0x46, 1, 0, 1, 0, // signature, versions
      ...List<int>.filled(8, 0), // no imports
      1, 0, 0, 0, 0, 0, 0, 0, // one declaration
      1, 0, 0, 0, 0, 0, 0, 0, 0x41, // "A"
      ...List<int>.filled(16, 0), // flags, no initial state
      0x09, ...body,
    ]);
    List<int> int64(int n) => <int>[
      for (int i = 0; i < 8; i += 1) (n >> (8 * i)) & 0xFF,
    ];

    test('a blob with a long name or many parts fails before reading it', () {
      rejectedQuickly(
        () => decodeLibraryBlob(
          blob(<int>[...int64(1000000), ...List<int>.filled(1000000, 0x61)]),
        ),
        CraftLimit.maxStringBytes,
      );
      rejectedQuickly(
        () => decodeLibraryBlob(
          blob(<int>[
            ...int64(1), 0x54, ...int64(1), ...int64(1), 0x61, // T(a: ...
            0x0A, ...int64(100000), // an args reference of 100,000 parts
            for (int i = 0; i < 100000; i += 1) ...<int>[0x02, ...int64(0)],
            ...int64(0),
          ]),
        ),
        CraftLimit.maxDepth,
      );
      expect(
        () => decodeDataBlob(
          Uint8List.fromList(<int>[
            0xFE, 0x43, 0x52, 0x44, 1, 0, 1, 0, 0x07, ...int64(1), //
            ...int64(4), 0x61, 0x62, 0x63, 0x64, 0x01,
          ]),
          limits: CraftLimits(maxStringBytes: 3),
        ),
        throwsA(
          isA<BlobFormatException>().having(
            (BlobFormatException e) => e.offset,
            'offset',
            17,
          ),
        ),
      );
    });

    test('an import of more than maxDepth parts is rejected', () {
      rejectedQuickly(
        () => parseLibraryFile('import ${'a.' * 450000}a; widget A = T();'),
        CraftLimit.maxDepth,
      );
      rejectedQuickly(
        () => decodeLibraryBlob(
          Uint8List.fromList(<int>[
            0xFE, 0x43, 0x52, 0x46, 1, 0, 1, 0, ...int64(1), //
            ...int64(100000), // an import of 100,000 parts
            for (int i = 0; i < 100000; i += 1) ...<int>[...int64(1), 0x61],
            ...int64(0),
          ]),
        ),
        CraftLimit.maxDepth,
      );
      final CraftLimits limits = CraftLimits(maxDepth: 64);
      final RemoteWidgetLibrary deep = RemoteWidgetLibrary(<Import>[
        Import(LibraryName(List<String>.filled(65, 'a'))),
      ], const <WidgetDeclaration>[]);
      expect(
        () => TemplateRegistry(limits: limits).setTemplateLibrary(_main, deep),
        throwsA(_limit(CraftLimit.maxDepth)),
      );
      TemplateRegistry(limits: limits).setTemplateLibrary(
        _main,
        RemoteWidgetLibrary(<Import>[
          Import(LibraryName(List<String>.filled(64, 'a'))),
        ], const <WidgetDeclaration>[]),
      );
    });

    test('a value with a map key longer than maxStringBytes is rejected', () {
      final CraftLimits limits = CraftLimits(maxStringBytes: 16384);
      for (final Map<String, Object> value in <Map<String, Object>>[
        <String, Object>{'K' * 20000: 1},
        <String, Object>{'é' * 8193: 1}, // 16,386 bytes in UTF-8
        <String, Object>{
          'a': <String, Object>{'K' * 20000: 1},
        },
      ]) {
        expect(
          () => limitedValue(value, limits),
          throwsA(_limit(CraftLimit.maxStringBytes)),
        );
      }
      expect(
        limitedValue(<String, Object>{'é' * 8192: 1}, limits),
        hasLength(1),
      );
    });

    test('a library built in code is checked like a parsed one', () {
      final CraftLimits limits = CraftLimits(maxStringBytes: 5, maxDepth: 4);
      void register(RemoteWidgetLibrary library) =>
          TemplateRegistry(limits: limits).setTemplateLibrary(_main, library);
      RemoteWidgetLibrary root(Object value) =>
          RemoteWidgetLibrary(const <Import>[], <WidgetDeclaration>[
            WidgetDeclaration(
              'A',
              null,
              ConstructorCall('T', <String, Object?>{'a': value}),
            ),
          ]);
      register(root(const DataReference(<Object>['a', 'b', 'c', 'd'])));
      for (final (Object value, CraftLimit limit) in <(Object, CraftLimit)>[
        (
          const ConstructorCall('Abcdef', <String, Object?>{}),
          CraftLimit.maxStringBytes,
        ),
        (
          const ConstructorCall('T', <String, Object?>{'abcdef': 1}),
          CraftLimit.maxStringBytes,
        ),
        (
          const EventHandler('abcdef', <String, Object?>{}),
          CraftLimit.maxStringBytes,
        ),
        (
          const DataReference(<Object>['a', 'b', 'c', 'd', 'e']),
          CraftLimit.maxDepth,
        ),
        (
          SetStateHandler(const StateReference(<Object>[0, 1, 2, 3, 4]), 1),
          CraftLimit.maxDepth,
        ),
      ]) {
        expect(() => register(root(value)), throwsA(_limit(limit)));
      }
      expect(
        () => register(
          const RemoteWidgetLibrary(<Import>[
            Import(LibraryName(<String>['abcdef'])),
          ], <WidgetDeclaration>[]),
        ),
        throwsA(_limit(CraftLimit.maxStringBytes)),
      );
      expect(
        () => register(root(const SymbolReference('a b', <Object>[]))),
        throwsArgumentError,
      );
    });
  });
}
