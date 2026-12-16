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

// Widget tests of CraftView with a tiny test-only primitive library: it
// renders the expansion, forwards events and errors, and follows the
// runtime's changes.

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:a2ui_craft_flutter/a2ui_craft_flutter.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

const LibraryName _main = LibraryName(<String>['main']);

/// Text shows a value; Button is a tappable child, disabled without a
/// handler; Field fires its handler with a value; List builds `count` items
/// with its builder.
final PrimitiveWidgetLibrary _testWidgets = PrimitiveWidgetLibrary(
  <String, PrimitiveWidget>{
    'Column': PrimitiveWidget(
      (BuildContext context, PrimitiveArguments args) =>
          Column(children: args.children('children')),
    ),
    'Row': PrimitiveWidget(
      (BuildContext context, PrimitiveArguments args) =>
          Row(children: args.children('children')),
    ),
    'Text': PrimitiveWidget(
      (BuildContext context, PrimitiveArguments args) =>
          Text(switch (args['text']) {
            Missing() => '',
            final Object value => '$value',
          }),
    ),
    'Button': PrimitiveWidget(
      (BuildContext context, PrimitiveArguments args) => GestureDetector(
        key: switch (args.value<String>('key')) {
          final String key => ValueKey<String>(key),
          null => null,
        },
        onTap: args.handler('onPressed'),
        child: args.child('child') ?? const SizedBox(),
      ),
    ),
    'Field': PrimitiveWidget(
      (BuildContext context, PrimitiveArguments args) =>
          _Field(onChanged: args.valueHandler('onChanged')),
    ),
    'List': PrimitiveWidget(
      (BuildContext context, PrimitiveArguments args) => Column(
        children: <Widget>[
          for (int i = 0; i < (args.value<int>('count') ?? 0); i += 1)
            args.builder('builder')!(i, <String, Object?>{'index': i}),
        ],
      ),
    ),
  },
);

class _Field extends StatelessWidget {
  const _Field({required this.onChanged});

  final ValueChanged<Object?>? onChanged;

  @override
  Widget build(BuildContext context) => const SizedBox();
}

class _Harness {
  _Harness(
    String source, {
    Object? data,
    Map<String, Object?>? args,
    CraftLimits? limits,
  }) : registry = TemplateRegistry(limits: limits) {
    registry
      ..setPrimitiveLibrary(coreLibrary, _testWidgets)
      ..setTemplateLibrary(_main, parseLibraryFile(source));
    runtime = CraftRuntime(
      registry,
      library: _main,
      widget: 'root',
      args: args ?? const <String, Object?>{},
      data: data,
    );
  }

  final TemplateRegistry registry;
  late final CraftRuntime runtime;
  final List<HostEvent> events = <HostEvent>[];
  final List<Object> errors = <Object>[];

  Widget view({
    Map<LibraryName, PrimitiveWidgetLibrary>? libraries,
    Widget Function(BuildContext context, HostWidgetNode node)?
    hostWidgetBuilder,
  }) => Directionality(
    textDirection: TextDirection.ltr,
    child: CraftView(
      runtime: runtime,
      libraries:
          libraries ??
          <LibraryName, PrimitiveWidgetLibrary>{coreLibrary: _testWidgets},
      onEvent: events.add,
      onError: errors.add,
      hostWidgetBuilder: hostWidgetBuilder,
    ),
  );
}

void main() {
  testWidgets('renders the expansion with the primitive widgets', (
    WidgetTester tester,
  ) async {
    final _Harness h = _Harness('''
      import core;
      widget Label = Text(text: args.t);
      widget root = Column(children: [Label(t: "a"), Row(children: [Label(t: 1), absent])]);
    ''');
    await tester.pumpWidget(h.view());
    expect(find.text('a'), findsOneWidget);
    expect(find.text('1'), findsOneWidget);
    expect(
      find.descendant(of: find.byType(Row), matching: find.byType(Text)),
      findsOneWidget,
      reason: 'an absent element is no child',
    );
    expect(h.errors, isEmpty);
  });

  testWidgets('host widget nodes render through the host', (
    WidgetTester tester,
  ) async {
    final _Harness h = _Harness(
      '''
      import core;
      widget root = Column(children: [args.first, Button(child: args.second), ...for w in args.rest: w]);
    ''',
      args: <String, Object?>{
        'first': const HostWidget('a'),
        'second': const HostWidget('b'),
        'rest': <Object?>[const HostWidget('c')],
      },
    );
    await tester.pumpWidget(
      h.view(
        hostWidgetBuilder: (BuildContext context, HostWidgetNode node) =>
            Text('host ${node.id} at ${node.path.join('.')}'),
      ),
    );
    expect(find.text('host a at children.0'), findsOneWidget);
    expect(find.text('host b at children.1.child'), findsOneWidget);
    expect(find.text('host c at children.2'), findsOneWidget);

    await tester.pumpWidget(h.view());
    expect(find.byType(Text), findsNothing);
    expect(h.errors, isEmpty);
  });

  testWidgets('a tap fires the handler and the view follows the state', (
    WidgetTester tester,
  ) async {
    final _Harness h = _Harness('''
      import core;
      widget root { count: 0 } = Column(children: [
        Text(text: state.count),
        Button(key: "inc", onPressed: set state.count = add(a: state.count, b: 1), child: Text(text: "+")),
      ]);
    ''');
    await tester.pumpWidget(h.view());
    expect(find.text('0'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey<String>('inc')));
    await tester.pump();
    expect(find.text('1'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey<String>('inc')));
    await tester.pump();
    expect(find.text('2'), findsOneWidget);
  });

  testWidgets('a field stores what is typed in local state', (
    WidgetTester tester,
  ) async {
    final _Harness h = _Harness('''
      import core;
      widget root { q: "" } = Column(children: [
        Text(text: concat(a: "q=", b: state.q)),
        Field(onChanged: set state.q = event.value),
      ]);
    ''');
    await tester.pumpWidget(h.view());
    tester.widget<_Field>(find.byType(_Field)).onChanged!('abc');
    await tester.pump();
    expect(find.text('q=abc'), findsOneWidget);
    expect(h.errors, isEmpty);
  });

  testWidgets('changes in one frame add up when the setter reads event', (
    WidgetTester tester,
  ) async {
    final _Harness h = _Harness('''
      import core;
      widget root { n: 0, m: 0 } = Column(children: [
        Text(text: concat(a: "n=", b: state.n)),
        Text(text: concat(a: "m=", b: state.m)),
        Field(onChanged: set state.n = add(a: state.n, b: event.value)),
        Button(key: "inc", onPressed: set state.m = add(a: state.m, b: 1), child: Text(text: "+")),
      ]);
    ''');
    await tester.pumpWidget(h.view());
    final ValueChanged<Object?> onChanged = tester
        .widget<_Field>(find.byType(_Field))
        .onChanged!;
    for (int i = 0; i < 3; i += 1) {
      onChanged(1);
      await tester.tap(find.byKey(const ValueKey<String>('inc')));
    }
    await tester.pump();
    expect(find.text('n=3'), findsOneWidget);
    // A setter that does not read event keeps the value computed when it
    // was expanded, so taps before the next frame set it once.
    expect(find.text('m=1'), findsOneWidget);
  });

  testWidgets('events and host handlers go to the host', (
    WidgetTester tester,
  ) async {
    final _Harness h = _Harness(
      '''
      import core;
      widget root = Column(children: [
        Button(key: "go", onPressed: [event "pressed" { id: 1 }, args.action], child: Text(text: "go")),
        Field(onChanged: event "changed" {}),
      ]);
    ''',
      args: <String, Object?>{'action': const HostHandler('approve')},
    );
    await tester.pumpWidget(h.view());
    await tester.tap(find.byKey(const ValueKey<String>('go')));
    tester.widget<_Field>(find.byType(_Field)).onChanged!('typed');
    expect(h.events, hasLength(3));
    expect(
      h.events[0],
      isA<TemplateEvent>()
          .having((TemplateEvent e) => e.name, 'name', 'pressed')
          .having(
            (TemplateEvent e) => e.arguments,
            'arguments',
            <String, Object>{'id': 1},
          ),
    );
    expect(
      h.events[1],
      isA<HostHandlerEvent>().having(
        (HostHandlerEvent e) => e.handler.id,
        'id',
        'approve',
      ),
    );
    expect((h.events[2] as TemplateEvent).arguments, <String, Object>{
      'value': 'typed',
    }, reason: 'a value handler passes {value: v}');
  });

  testWidgets('a control whose handler does nothing is disabled', (
    WidgetTester tester,
  ) async {
    final _Harness h = _Harness('''
      import core;
      widget root = Column(children: [
        Button(key: "none", onPressed: call args.missing {}, child: Text(text: "x")),
        Field(onChanged: absent),
      ]);
    ''');
    await tester.pumpWidget(h.view());
    expect(
      tester
          .widget<GestureDetector>(find.byKey(const ValueKey<String>('none')))
          .onTap,
      isNull,
    );
    expect(tester.widget<_Field>(find.byType(_Field)).onChanged, isNull);
  });

  testWidgets('a data update renders again and keeps the state', (
    WidgetTester tester,
  ) async {
    final _Harness h = _Harness(
      '''
      import core;
      widget root { open: false } = Column(children: [
        Text(text: concat(a: data.name, b: switch state.open { true: " (open)", default: "" })),
        Button(key: "open", onPressed: set state.open = true, child: Text(text: "open")),
      ]);
    ''',
      data: <String, Object?>{'name': 'Ann'},
    );
    await tester.pumpWidget(h.view());
    await tester.tap(find.byKey(const ValueKey<String>('open')));
    await tester.pump();
    expect(find.text('Ann (open)'), findsOneWidget);
    h.runtime.data = <String, Object?>{'name': 'Grace'};
    await tester.pump();
    expect(find.text('Grace (open)'), findsOneWidget);
  });

  testWidgets('a change during a build is rendered after that frame', (
    WidgetTester tester,
  ) async {
    final _Harness h = _Harness(
      '''
      import core;
      widget root = Text(text: data.v);
    ''',
      data: <String, Object?>{'v': 'first'},
    );
    Widget page(String value) => Directionality(
      textDirection: TextDirection.ltr,
      child: Column(
        children: <Widget>[
          Builder(
            key: ValueKey<String>(value),
            builder: (BuildContext context) {
              h.runtime.data = <String, Object?>{'v': value};
              return const SizedBox();
            },
          ),
          h.view(),
        ],
      ),
    );
    await tester.pumpWidget(page('first'));
    await tester.pumpWidget(page('second'));
    expect(tester.takeException(), isNull);
    await tester.pump();
    expect(find.text('second'), findsOneWidget);
  });

  testWidgets('error nodes render placeholders and are reported once', (
    WidgetTester tester,
  ) async {
    final _Harness h = _Harness('''
      import core;
      widget root = Column(children: [Text(text: nope()), Text(text: "ok")]);
    ''');
    await tester.pumpWidget(h.view());
    expect(find.byType(ErrorWidget), findsOneWidget);
    expect(find.text('ok'), findsOneWidget);
    expect(h.errors, hasLength(1));
    expect(
      (h.errors.single as ExpansionError).kind,
      ExpansionErrorKind.unknownFunction,
    );
    await tester.pump();
    expect(h.errors, hasLength(1));
  });

  testWidgets('a primitive without a widget is a reported placeholder', (
    WidgetTester tester,
  ) async {
    final _Harness h = _Harness('''
      import core;
      widget root = Column(children: [Text(text: "ok")]);
    ''');
    await tester.pumpWidget(
      h.view(
        libraries: <LibraryName, PrimitiveWidgetLibrary>{
          coreLibrary: PrimitiveWidgetLibrary(<String, PrimitiveWidget>{
            'Column': _testWidgets.widgets['Column']!,
          }),
        },
      ),
    );
    expect(find.byType(ErrorWidget), findsOneWidget);
    await tester.pump();
    expect(h.errors.single, isA<MissingPrimitiveWidget>());
  });

  testWidgets('builders render their outputs, with their own state', (
    WidgetTester tester,
  ) async {
    final _Harness h = _Harness(
      '''
      import core;
      widget Item { taps: 0 } = Button(
        key: concat(a: "item", b: args.i),
        onPressed: set state.taps = add(a: state.taps, b: 1),
        child: Text(text: concat(a: args.i, b: concat(a: ":", b: state.taps))),
      );
      widget root = List(count: data.n, builder: (item) => Item(i: item.index));
    ''',
      data: <String, Object?>{'n': 2},
    );
    await tester.pumpWidget(h.view());
    expect(find.text('0:0'), findsOneWidget);
    expect(find.text('1:0'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey<String>('item1')));
    await tester.pump();
    expect(find.text('1:1'), findsOneWidget);
    expect(find.text('0:0'), findsOneWidget);
  });

  testWidgets('the builder outputs of a frame share one budget', (
    WidgetTester tester,
  ) async {
    const String source = '''
      import core;
      widget root = List(count: 10, builder: (item) => Text(text: concat(a: item.index, b: data.v)));
    ''';
    final CraftRuntime probe = _Harness(
      source,
      data: <String, Object?>{'v': 'a'},
    ).runtime;
    final WidgetNode list = probe.expand().root as WidgetNode;
    final int output = probe.expandBuilder(
      list.arguments['builder']! as BuilderNode,
      0,
      <String, Object?>{'index': 0},
    ).steps;
    // Each output takes the same steps; a budget of three outputs and a half.
    final int steps = output * 7 ~/ 2;
    final _Harness h = _Harness(
      source,
      data: <String, Object?>{'v': 'a'},
      limits: CraftLimits(maxSteps: steps),
    );
    expect(h.runtime.limits.maxSteps, steps);
    int shown(String v) => <int>[
      for (int i = 0; i < 10; i++) i,
    ].where((int i) => find.text('$i$v').evaluate().isNotEmpty).length;
    await tester.pumpWidget(h.view());
    final int first = shown('a');
    expect(first, inInclusiveRange(1, 9));
    expect(find.text('0a'), findsOneWidget, reason: 'outputs in build order');
    await tester.pumpAndSettle();
    expect(shown('a'), 10);
    expect(h.errors, isEmpty);

    // The outputs not expanded again yet show what they showed.
    h.runtime.data = <String, Object?>{'v': 'b'};
    await tester.pump();
    expect(shown('b'), first);
    expect(shown('a'), 10 - first);
    await tester.pumpAndSettle();
    expect(shown('b'), 10);
    expect(h.errors, isEmpty);
  });

  testWidgets('the root counts in its frame\'s budget, and outputs get what '
      'is left', (WidgetTester tester) async {
    const String source = '''
      import core;
      widget root = Column(children: [
        Text(text: "a"), Text(text: "b"), Text(text: "c"),
        List(count: 10, builder: (item) => Text(text: concat(a: item.index, b: "x"))),
      ]);
    ''';
    final CraftRuntime probe = _Harness(source).runtime;
    final Expansion root = probe.expand();
    final WidgetNode list =
        ((root.root as WidgetNode).arguments['children']! as List<Object>)[3]
            as WidgetNode;
    final int output = probe.expandBuilder(
      list.arguments['builder']! as BuilderNode,
      0,
      <String, Object?>{'index': 0},
    ).steps;
    // The root's steps and those of two outputs and a half. Outputs used to
    // share a budget of their own, a fresh one for each, so the first frame
    // built at least three.
    final _Harness h = _Harness(
      source,
      limits: CraftLimits(maxSteps: root.steps + output * 5 ~/ 2),
    );
    int shown() => <int>[
      for (int i = 0; i < 10; i++) i,
    ].where((int i) => find.text('${i}x').evaluate().isNotEmpty).length;
    await tester.pumpWidget(h.view());
    expect(shown(), 2);
    await tester.pumpAndSettle();
    expect(shown(), 10);
    expect(h.errors, isEmpty);
  });

  testWidgets('the root and the outputs shown hold at most maxNodes nodes, '
      'across frames', (WidgetTester tester) async {
    const String source = '''
      import core;
      widget root = List(count: 10, builder: (item) => Row(children: [Text(text: item.index), Text(text: "y")]));
    ''';
    final CraftRuntime probe = _Harness(source).runtime;
    final Expansion root = probe.expand();
    final int output = probe.expandBuilder(
      (root.root as WidgetNode).arguments['builder']! as BuilderNode,
      0,
      <String, Object?>{'index': 0},
    ).nodes;
    // Room for three outputs and a half beside the root. Each frame used to
    // build more, until all ten were shown.
    final _Harness h = _Harness(
      source,
      limits: CraftLimits(maxNodes: root.nodes + output * 7 ~/ 2),
    );
    await tester.pumpWidget(h.view());
    expect(find.text('y'), findsNWidgets(3));
    for (int frame = 0; frame < 5; frame++) {
      await tester.pump(const Duration(milliseconds: 16));
    }
    expect(find.text('y'), findsNWidgets(3));
    expect(tester.binding.hasScheduledFrame, isFalse);
    expect(h.errors, isEmpty);
  });

  testWidgets('an output beyond what the root leaves is an error', (
    WidgetTester tester,
  ) async {
    // The root's expansion is larger than its declaration, which maxNodes
    // also bounds.
    const String source = '''
      import core;
      widget root = Column(children: [
        ...for i in data.items: Text(text: "abcd"),
        List(count: 1, builder: (item) => Text(text: "e")),
      ]);
    ''';
    final Map<String, Object?> data = <String, Object?>{
      'items': List<int>.filled(20, 0),
    };
    final int rootNodes = _Harness(source, data: data).runtime.expand().nodes;
    final _Harness h = _Harness(
      source,
      data: data,
      limits: CraftLimits(maxNodes: rootNodes),
    );
    await tester.pumpWidget(h.view());
    await tester.pump();
    expect(find.text('abcd'), findsNWidgets(20));
    expect(find.text('e'), findsNothing);
    expect(
      <Object?>[for (final Object e in h.errors) (e as ExpansionError).kind],
      <Object?>[ExpansionErrorKind.nodesExceeded],
    );
  });

  testWidgets('outputs within the budget build in the first frame', (
    WidgetTester tester,
  ) async {
    final _Harness h = _Harness('''
      import core;
      widget root = List(count: 30, builder: (item) => Text(text: item.index));
    ''');
    await tester.pumpWidget(h.view());
    expect(find.byType(Text), findsNWidgets(30));
    expect(tester.binding.hasScheduledFrame, isFalse);
  });

  testWidgets('a disposed view stops listening to the runtime', (
    WidgetTester tester,
  ) async {
    final _Harness h = _Harness(
      '''
      import core;
      widget root = Text(text: data.v);
    ''',
      data: <String, Object?>{'v': 'a'},
    );
    await tester.pumpWidget(h.view());
    await tester.pumpWidget(const SizedBox());
    expect(() => h.runtime.data = <String, Object?>{'v': 'b'}, returnsNormally);
    expect(tester.takeException(), isNull);
  });

  testWidgets('changes during one build give one expansion', (
    WidgetTester tester,
  ) async {
    int expansions = 0;
    final _Harness h = _Harness(
      '''
      import core;
      import t;
      widget root = Text(text: concat(a: data.v, b: t::count()));
    ''',
      data: <String, Object?>{'v': 'first'},
    );
    h.registry.setHostFunctions(
      const LibraryName(<String>['t']),
      <String, LocalFunction>{
        'count': LocalFunction(
          arguments: const <String, FunctionArgType>{},
          implementation: (DynamicMap arguments) => '#${expansions += 1}',
        ),
      },
    );
    Widget page(String value) => Directionality(
      textDirection: TextDirection.ltr,
      child: Column(
        children: <Widget>[
          Builder(
            key: ValueKey<String>(value),
            builder: (BuildContext context) {
              for (int i = 0; i < 3; i += 1) {
                h.runtime.data = <String, Object?>{'v': '$value$i'};
              }
              return const SizedBox();
            },
          ),
          h.view(),
        ],
      ),
    );
    await tester.pumpWidget(page('a'));
    final int before = expansions;
    await tester.pumpWidget(page('b'));
    await tester.pump();
    expect(expansions, before + 1);
    expect(find.text('b2#${before + 1}'), findsOneWidget);
  });

  testWidgets('a registration renders again, until the view is gone', (
    WidgetTester tester,
  ) async {
    final _Harness h = _Harness('import core; widget root = Text(text: "v1");');
    await tester.pumpWidget(h.view());
    expect(find.text('v1'), findsOneWidget);
    h.registry.setTemplateLibrary(
      _main,
      parseLibraryFile('import core; widget root = Text(text: "v2");'),
    );
    await tester.pump();
    expect(find.text('v2'), findsOneWidget);

    await tester.pumpWidget(const SizedBox());
    int notified = 0;
    h.runtime.addListener(() => notified += 1);
    h.registry.setTemplateLibrary(
      _main,
      parseLibraryFile('import core; widget root = Text(text: "v3");'),
    );
    expect(notified, 0, reason: 'the view no longer refreshes the runtime');
  });

  testWidgets('errors of an expansion replaced in the same frame are dropped', (
    WidgetTester tester,
  ) async {
    final _Harness h = _Harness('''
      import core;
      widget root = switch media.width { "compact": Text(text: "phone") };
    ''');
    await tester.pumpWidget(
      MediaQuery(
        data: const MediaQueryData(size: Size(1300, 1000)),
        child: Align(
          alignment: Alignment.topLeft,
          child: SizedBox(width: 400, height: 800, child: h.view()),
        ),
      ),
    );
    await tester.pump();
    expect(find.text('phone'), findsOneWidget);
    expect(h.errors, isEmpty, reason: 'the expansion for the window failed');
  });

  testWidgets('errors are not reported once the view is gone', (
    WidgetTester tester,
  ) async {
    final _Harness h = _Harness('''
      import core;
      widget root { n: 0 } = Button(key: "b", onPressed: set state.n = absent, child: Text(text: "b"));
    ''');
    await tester.pumpWidget(h.view());
    await tester.tap(find.byKey(const ValueKey<String>('b')));
    await tester.pumpWidget(const SizedBox());
    expect(h.errors, isEmpty);
  });

  testWidgets('a rendering error is reported once per expansion', (
    WidgetTester tester,
  ) async {
    final _Harness h = _Harness(
      '''
      import core;
      widget root = Column(children: [Text(text: data.v), List(count: 1, builder: (i) => Text(text: nope()))]);
    ''',
      data: <String, Object?>{'v': 'a'},
    );
    final Map<LibraryName, PrimitiveWidgetLibrary> withoutText =
        <LibraryName, PrimitiveWidgetLibrary>{
          coreLibrary: PrimitiveWidgetLibrary(<String, PrimitiveWidget>{
            'Column': _testWidgets.widgets['Column']!,
            'List': _testWidgets.widgets['List']!,
          }),
        };
    await tester.pumpWidget(h.view(libraries: withoutText));
    await tester.pump();
    expect(h.errors, hasLength(2));
    await tester.pumpWidget(h.view(libraries: withoutText));
    await tester.pump();
    expect(h.errors, hasLength(2), reason: 'a rebuild reports nothing new');
    h.runtime.data = <String, Object?>{'v': 'b'};
    await tester.pump();
    expect(h.errors, hasLength(4), reason: 'a new expansion reports again');
    expect(h.errors.whereType<MissingPrimitiveWidget>(), hasLength(2));
  });

  testWidgets('a firing error is reported', (WidgetTester tester) async {
    final _Harness h = _Harness('''
      import core;
      widget root { n: 0 } = Button(key: "b", onPressed: set state.n = divide(a: 1, b: 0), child: Text(text: state.n));
    ''');
    await tester.pumpWidget(h.view());
    await tester.tap(find.byKey(const ValueKey<String>('b')));
    await tester.pump();
    expect((h.errors.single as FireError).kind, FireErrorKind.absentValue);
    expect(find.text('0'), findsOneWidget);
  });

  testWidgets('a pending error is dropped when onError is removed', (
    WidgetTester tester,
  ) async {
    final _Harness h = _Harness('''
      import core;
      widget root { n: 0 } = Button(key: "b", onPressed: set state.n = absent, child: Text(text: "b"));
    ''');
    await tester.pumpWidget(h.view());
    await tester.tap(find.byKey(const ValueKey<String>('b')));
    await tester.pumpWidget(
      Directionality(
        textDirection: TextDirection.ltr,
        child: CraftView(
          runtime: h.runtime,
          libraries: <LibraryName, PrimitiveWidgetLibrary>{
            coreLibrary: _testWidgets,
          },
        ),
      ),
    );
    expect(tester.takeException(), isNull);
    expect(h.errors, isEmpty);
  });

  testWidgets('a view without onEvent still fires handlers', (
    WidgetTester tester,
  ) async {
    final _Harness h = _Harness('''
      import core;
      widget root = Button(key: "b", onPressed: event "x" {}, child: Text(text: "b"));
    ''');
    await tester.pumpWidget(
      Directionality(
        textDirection: TextDirection.ltr,
        child: CraftView(
          runtime: h.runtime,
          libraries: <LibraryName, PrimitiveWidgetLibrary>{
            coreLibrary: _testWidgets,
          },
        ),
      ),
    );
    await tester.tap(find.byKey(const ValueKey<String>('b')));
    await tester.pump();
    expect(tester.takeException(), isNull);
  });

  testWidgets('a problem a primitive reports goes to onError once', (
    WidgetTester tester,
  ) async {
    final PrimitiveWidgetLibrary reporting =
        PrimitiveWidgetLibrary(<String, PrimitiveWidget>{
          'Picky': PrimitiveWidget((
            BuildContext context,
            PrimitiveArguments args,
          ) {
            args.reportError('bad ${args['n']}');
            return const SizedBox();
          }),
        });
    final _Harness h = _Harness(
      '''
      import core;
      widget root = Picky(n: data.n);
    ''',
      data: <String, Object?>{'n': 1},
    );
    h.registry.setPrimitiveLibrary(coreLibrary, reporting);
    await tester.pumpWidget(
      h.view(
        libraries: <LibraryName, PrimitiveWidgetLibrary>{
          coreLibrary: reporting,
        },
      ),
    );
    await tester.pump();
    await tester.pumpWidget(
      h.view(
        libraries: <LibraryName, PrimitiveWidgetLibrary>{
          coreLibrary: reporting,
        },
      ),
    );
    await tester.pump();
    expect(h.errors, hasLength(1));
    final PrimitiveArgumentError error =
        h.errors.single as PrimitiveArgumentError;
    expect(error.message, 'bad 1');
    expect(error.node.path, isEmpty);
    expect(
      error.toString(),
      'PrimitiveArgumentError(core::Picky at the root: bad 1)',
    );
  });
}
