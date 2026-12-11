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

// Stress tests of the `ui` adapter of craft/examples/ui_adapter: many
// wrappers, deep wrapper chains, live re-registration, missing libraries,
// bad input and expansion cost. Set UI_ADAPTER_STRESS_REPORT to a file path
// to have the measurements appended to it.

import 'dart:io';

import 'package:a2ui_core/a2ui_core.dart';
import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:a2ui_craft_flutter/a2ui_craft_flutter.dart';
import 'package:a2ui_craft_renderer_flutter/a2ui_craft_renderer_flutter.dart';
import 'package:a2ui_flutter/a2ui_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'ui_adapter_fixtures.dart';

const LibraryName _app = LibraryName(<String>['app']);
const String _catalogId = 'https://example.com/stress/catalog.json';

void _report(String line) {
  if (Platform.environment['UI_ADAPTER_STRESS_REPORT'] case final String path) {
    File(path).writeAsStringSync('$line\n', mode: FileMode.append);
  }
}

/// A registry with core and foundation, and the template libraries
/// [templates] by name (by default `eosc` and `ui` from the examples).
TemplateRegistry _registry(
  Map<String, String> templates, {
  CraftLimits? limits,
  bool examples = true,
  PrimitiveWidgetLibrary? foundation,
}) {
  final TemplateRegistry registry = TemplateRegistry(limits: limits)
    ..setPrimitiveLibrary(coreLibrary, core)
    ..setPrimitiveLibrary(foundationLibrary, foundation ?? foundationWidgets);
  for (final MapEntry<String, String> t in <String, String>{
    if (examples) 'eosc': example('eosc.craft'),
    if (examples) 'ui': example('ui.craft'),
    ...templates,
  }.entries) {
    registry.setTemplateLibrary(
      LibraryName(t.key.split('.')),
      parseLibraryFile(t.value),
    );
  }
  return registry;
}

Expansion _expand(
  TemplateRegistry registry,
  String widget, {
  LibraryName library = _app,
  Map<String, Object?> args = const <String, Object?>{},
  Object? data,
}) => CraftRuntime(
  registry,
  library: library,
  widget: widget,
  args: args,
  data: data,
).expand();

/// The widget and error nodes of [value], depth first.
Iterable<Object> _nodes(Object? value) sync* {
  switch (value) {
    case WidgetNode():
      yield value;
      yield* _nodes(value.arguments);
    case ErrorNode():
      yield value;
    case final Map<String, Object> map:
      for (final Object v in map.values) {
        yield* _nodes(v);
      }
    case final List<Object> list:
      for (final Object v in list) {
        yield* _nodes(v);
      }
  }
}

List<String> _primitives(Expansion e) => <String>[
  for (final Object n in _nodes(e.root))
    if (n is WidgetNode) widgetNameString(n.name),
];

/// The string arguments of the nodes of [e].
Set<String> _strings(Expansion e) => <String>{
  for (final Object n in _nodes(e.root))
    if (n is WidgetNode)
      for (final Object v in n.arguments.values)
        if (v is String) v,
};

/// The canonical form of [e]'s tree without absent arguments, which a
/// wrapper passes on and a direct call leaves out.
Object? _tree(Expansion e) => _withoutAbsent(canonicalExpansionValue(e.root));

Object? _withoutAbsent(Object? value) => switch (value) {
  final Map<String, Object?> map => <String, Object?>{
    for (final MapEntry<String, Object?> entry in map.entries)
      if (entry.value case final Object? v
          when !(v is Map && v[r'$'] == 'missing'))
        entry.key: _withoutAbsent(v),
  },
  final List<Object?> list => <Object?>[
    for (final Object? v in list) _withoutAbsent(v),
  ],
  _ => value,
};

bool _ok(Expansion e) => e.errors.isEmpty && e.root is WidgetNode;

/// The least value of [limit] under which [expand] succeeds, with the other
/// limits at their defaults.
int _least(CraftLimit limit, Expansion Function(CraftLimits limits) expand) {
  bool passes(int value) {
    try {
      return _ok(
        expand(CraftLimits.fromJson(<String, Object?>{limit.name: value})),
      );
    } on CraftLimitException {
      return false;
    }
  }

  int low = 1;
  int high = CraftLimits.defaults[limit];
  expect(passes(high), isTrue, reason: '${limit.name} at its default');
  while (low < high) {
    final int mid = (low + high) ~/ 2;
    if (passes(mid)) {
      high = mid;
    } else {
      low = mid + 1;
    }
  }
  return low;
}

typedef _Cost = ({int steps, int depth, int nodes});

_Cost _cost(Expansion Function(CraftLimits limits) expand) => (
  steps: _least(CraftLimit.maxSteps, expand),
  depth: _least(CraftLimit.maxDepth, expand),
  nodes: _least(CraftLimit.maxNodes, expand),
);

/// A `ui` of [count] generated one-line wrappers over the EOSC templates,
/// and an `app` template that calls each of them once.
(String ui, String app) _manyWrappers(int count) {
  final StringBuffer ui = StringBuffer('import eosc;\n');
  final StringBuffer app = StringBuffer(
    'import core;\nimport ui;\nexport widget All = core::Column(children: [\n',
  );
  for (int i = 0; i < count; i++) {
    final (String body, String call) = switch (i % 6) {
      0 => ('eosc::Text(text: args.text)', 'text: "w$i"'),
      1 => (
        'eosc::Button(labelText: args.label, action: args.onPress)',
        'label: "w$i", onPress: args.on$i',
      ),
      2 => (
        'eosc::TextField(label: args.label, value: args.value, setValue: args.setValue)',
        'label: "w$i", value: args.v$i, setValue: args.setV$i',
      ),
      3 => (
        'eosc::Card(title: args.title, children: args.children)',
        'title: "w$i", children: [core::Text(text: "in$i")]',
      ),
      4 => (
        'eosc::Column(gap: args.gap, children: args.children)',
        'gap: 4, children: [core::Text(text: "w$i")]',
      ),
      _ => (
        'eosc::Row(gap: args.gap, children: args.children)',
        'gap: 4, children: [core::Text(text: "w$i")]',
      ),
    };
    ui.writeln('export widget W$i = $body;');
    app.writeln('  ui::W$i($call),');
  }
  app.writeln(']);');
  return (ui.toString(), app.toString());
}

/// [levels] libraries of one-line wrappers over `ui` (`l1` imports `ui`,
/// `l2` imports `l1`, ...), and an `app` screen written against the last.
Map<String, String> _chain(int levels) {
  final Map<String, String> libraries = <String, String>{};
  String below = 'ui';
  for (int level = 1; level <= levels; level++) {
    final String name = 'l$level';
    libraries[name] =
        '''
import $below;
export widget Card = $below::Card(title: args.title, children: args.children);
export widget Column = $below::Column(gap: args.gap, children: args.children);
export widget Text = $below::Text(text: args.text);
export widget Button = $below::Button(labelText: args.labelText, action: args.action);
''';
    below = name;
  }
  libraries['app'] =
      '''
import $below;
export widget Screen = $below::Card(title: args.title, children: [
  $below::Column(gap: 8, children: [
    $below::Text(text: args.body),
    $below::Button(labelText: "Go"),
  ]),
]);
''';
  return libraries;
}

/// The screen of [_chain] written directly in core, as the EOSC templates
/// expand it.
const String _screenInCore = '''
import core;
export widget Screen = core::Box(color: "#FFF7F2FA", border: 1, cornerRadius: 12, padding: 16,
  child: core::Column(crossAxisAlignment: "stretch", gap: 8, children: [
    core::Text(text: args.title, variant: "title"),
    core::Column(gap: 8, children: [
      core::Text(text: args.body),
      core::Button(variant: "filled", label: "Go", child: core::Text(text: "Go")),
    ]),
  ]));
''';

/// [count] components through `ui` (or, with [direct], the same primitives
/// written in core), each showing `data.items.<i>.t`.
String _screenOf(int count, {required bool direct}) {
  final StringBuffer out = StringBuffer(
    direct ? 'import core;\n' : 'import core;\nimport ui;\n',
  )..writeln('export widget Screen = core::Column(children: [');
  for (int i = 0; i < count; i++) {
    final String t = 'data.items.$i.t';
    out.writeln(switch ((i % 4, direct)) {
      (0, false) => 'ui::Text(text: $t),',
      (0, true) => 'core::Text(text: $t),',
      (1, false) => 'ui::Button(labelText: $t),',
      (1, true) =>
        'core::Button(variant: "filled", label: $t, child: core::Text(text: $t)),',
      (2, false) => 'ui::TextField(label: $t, value: ""),',
      (2, true) =>
        'core::Column(crossAxisAlignment: "stretch", gap: 4, children: [core::TextInput(label: $t, value: "", invalid: false)]),',
      (_, false) =>
        'ui::Card(title: $t, children: [core::Text(text: "body")]),',
      (_, true) =>
        'core::Box(color: "#FFF7F2FA", border: 1, cornerRadius: 12, padding: 16, child: core::Column(crossAxisAlignment: "stretch", gap: 8, children: [core::Text(text: $t, variant: "title"), core::Text(text: "body")])),',
    });
  }
  out.writeln(']);');
  return out.toString();
}

Map<String, Object?> _items(
  int count, {
  String changed = '',
}) => <String, Object?>{
  'items': <Object?>[
    for (int i = 0; i < count; i++)
      <String, Object?>{'t': i == count ~/ 2 ? 'item $i$changed' : 'item $i'},
  ],
};

/// The median of [runs] timings of [body], in microseconds, after a warm-up.
int _medianMicros(void Function(int run) body, {int runs = 20}) {
  for (int i = 0; i < 30; i++) {
    body(i);
  }
  final List<int> times = <int>[];
  for (int i = 0; i < runs; i++) {
    final Stopwatch watch = Stopwatch()..start();
    body(i);
    times.add(watch.elapsedMicroseconds);
  }
  times.sort();
  return times[runs ~/ 2];
}

/// A registry that counts its listeners.
class _CountingRegistry extends TemplateRegistry {
  int listeners = 0;

  @override
  void addListener(void Function() listener) {
    listeners += 1;
    super.addListener(listener);
  }

  @override
  void removeListener(void Function() listener) {
    listeners -= 1;
    super.removeListener(listener);
  }
}

/// A template with local state, a two-way field and a core part.
const String _tally = '''
import core;
import ui;
export widget Tally { n: 0 } = core::Column(children: [
  ui::Card(title: "Tally", children: [ui::Text(text: concat(a: "n=", b: state.n))]),
  ui::Button(labelText: "more", action: set state.n = add(a: state.n, b: 1)),
  ui::TextField(label: "Note", value: args.note, setValue: args.setNote),
  core::Text(text: "core part"),
]);
''';

/// [template]'s component [component] on an A2UI surface over [registry].
Future<SurfaceModel<ComponentImplementation>> _show(
  WidgetTester tester,
  TemplateRegistry registry,
  String component, {
  Map<String, Object?> props = const <String, Object?>{},
  Map<String, Object?> data = const <String, Object?>{},
  List<Object>? errors,
}) async {
  final MessageProcessor<ComponentImplementation> processor =
      MessageProcessor<ComponentImplementation>(
        catalogs: <CatalogImplementation>[
          templateCatalog(
            id: _catalogId,
            registry: registry,
            library: _app,
            primitives: <LibraryName, PrimitiveWidgetLibrary>{
              coreLibrary: core,
              foundationLibrary: foundationWidgets,
            },
            onError: (String id, Object error) => errors?.add(error),
          ),
        ],
      );
  addTearDown(processor.model.dispose);
  processor.processMessages(<Map<String, Object?>>[
    <String, Object?>{
      'version': '1.0',
      'createSurface': <String, Object?>{
        'surfaceId': 's',
        'catalogId': _catalogId,
        'dataModel': data,
      },
    },
    <String, Object?>{
      'version': '1.0',
      'updateComponents': <String, Object?>{
        'surfaceId': 's',
        'components': <Object?>[
          <String, Object?>{'id': 'root', 'component': component, ...props},
        ],
      },
    },
  ]);
  final SurfaceModel<ComponentImplementation> surface = processor.model
      .getSurface('s')!;
  await tester.pumpWidget(
    MaterialApp(
      home: Scaffold(
        body: SingleChildScrollView(child: A2uiSurface(surface: surface)),
      ),
    ),
  );
  return surface;
}

void main() {
  test('a ui of 50 wrappers expands and derives every schema', () {
    const int count = 50;
    final (String ui, String app) = _manyWrappers(count);
    final Stopwatch watch = Stopwatch()..start();
    final TemplateRegistry registry = _registry(<String, String>{
      'ui': ui,
      'app': app,
    });
    final Expansion e = _expand(registry, 'All');
    final Map<String, TemplateInterface> wrappers = templateInterfaces(
      registry,
      uiLibrary,
    );
    final Map<String, Object?> all = templateCatalogSchemas(
      registry,
      _app,
    )['All']!;
    final int micros = watch.elapsedMicroseconds;

    expect(e.errors, isEmpty);
    expect(
      _strings(e),
      containsAll(<String>[for (int i = 0; i < count; i++) 'w$i']),
    );
    expect(wrappers, hasLength(count));
    for (int i = 0; i < count; i++) {
      final Map<String, ArgKind> p = wrappers['W$i']!.properties;
      expect(p, switch (i % 6) {
        0 => <String, ArgKind>{'text': ArgKind.string},
        1 => <String, ArgKind>{
          'label': ArgKind.string,
          'onPress': ArgKind.action,
        },
        2 => <String, ArgKind>{
          'label': ArgKind.string,
          'value': ArgKind.string,
        },
        3 => <String, ArgKind>{
          'title': ArgKind.string,
          'children': ArgKind.children,
        },
        _ => <String, ArgKind>{
          'gap': ArgKind.number,
          'children': ArgKind.children,
        },
      }, reason: 'W$i');
    }
    final Map<String, Object?> props =
        ((all['allOf']! as List<Object?>).last!
                as Map<String, Object?>)['properties']!
            as Map<String, Object?>;
    expect(
      props.keys,
      unorderedEquals(<String>[
        'component',
        for (int i = 1; i < count; i += 6) 'on$i',
        for (int i = 2; i < count; i += 6) 'v$i',
      ]),
    );
    final CraftRuntime runtime = CraftRuntime(
      registry,
      library: _app,
      widget: 'All',
    );
    final int expandMicros = _medianMicros((_) => runtime.expand());
    final int freshMicros = _medianMicros((_) => _expand(registry, 'All'));
    final int schemaMicros = _medianMicros(
      (_) => templateCatalogSchemas(
        _registry(<String, String>{'ui': ui, 'app': app}),
        _app,
      ),
    );
    _report(
      'many: $count wrappers, ${_primitives(e).length} primitives; first '
      'register + expand + schemas ${micros ~/ 1000} ms; median expand '
      '${expandMicros}us (new runtime each time ${freshMicros}us), register + derive schemas ${schemaMicros}us',
    );
  });

  test('deep wrapper chains expand the same, at a fixed cost per level', () {
    final Map<String, Object?> args = <String, Object?>{
      'title': 'Hello',
      'body': 'World',
    };
    final Expansion direct = _expand(
      _registry(<String, String>{'app': _screenInCore}, examples: false),
      'Screen',
      args: args,
    );
    final _Cost directCost = _cost(
      (CraftLimits l) => _expand(
        _registry(
          <String, String>{'app': _screenInCore},
          limits: l,
          examples: false,
        ),
        'Screen',
        args: args,
      ),
    );
    _report('chain core-direct: $directCost');
    final Map<int, _Cost> costs = <int, _Cost>{};
    for (final int levels in <int>[0, 1, 5, 10]) {
      final Expansion e = _expand(
        _registry(_chain(levels)),
        'Screen',
        args: args,
      );
      expect(e.errors, isEmpty, reason: '$levels levels');
      expect(_tree(e), _tree(direct), reason: '$levels levels');
      costs[levels] = _cost(
        (CraftLimits l) =>
            _expand(_registry(_chain(levels), limits: l), 'Screen', args: args),
      );
      _report('chain ui+$levels: ${costs[levels]}');
    }
    // Each level costs the same.
    final int perLevel = costs[1]!.steps - costs[0]!.steps;
    expect(costs[10]!.steps - costs[5]!.steps, 5 * perLevel);
    expect(costs[10]!.depth, greaterThan(costs[0]!.depth));
  });

  testWidgets('swapping ui on screen 10 times, and 10 times in one frame', (
    WidgetTester tester,
  ) async {
    final _CountingRegistry registry = _CountingRegistry();
    final List<Object> errors = <Object>[];
    registry
      ..setPrimitiveLibrary(coreLibrary, core)
      ..setPrimitiveLibrary(foundationLibrary, foundationWidgets)
      ..setTemplateLibrary(eoscLibrary, parseLibraryFile(example('eosc.craft')))
      ..setTemplateLibrary(uiLibrary, parseLibraryFile(example('ui.craft')))
      ..setTemplateLibrary(_app, parseLibraryFile(_tally));
    final RemoteWidgetLibrary toEosc = parseLibraryFile(example('ui.craft'));
    final RemoteWidgetLibrary toFoundation = parseLibraryFile(
      example('ui_foundation.craft'),
    );
    final SurfaceModel<ComponentImplementation> surface = await _show(
      tester,
      registry,
      'Tally',
      props: <String, Object?>{
        'note': <String, Object?>{'@path': '/note'},
      },
      data: <String, Object?>{'note': ''},
      errors: errors,
    );
    final int listening = registry.listeners;
    await tester.tap(find.text('more'));
    await tester.pump();
    await tester.tap(find.text('more'));
    await tester.pump();
    expect(find.text('n=2'), findsOneWidget);
    await tester.enterText(find.byType(TextField), 'draft');
    await tester.pump();
    expect(surface.dataModel.get('/note'), 'draft');
    bool focused() =>
        FocusManager.instance.primaryFocus?.context
            ?.findAncestorWidgetOfExactType<TextField>() !=
        null;
    expect(focused(), isTrue);
    bool? focusKept;

    for (int i = 0; i < 10; i++) {
      registry.setTemplateLibrary(uiLibrary, i.isEven ? toFoundation : toEosc);
      await tester.pump();
      focusKept ??= focused();
      expect(find.byType(Card), i.isEven ? findsOneWidget : findsNothing);
      expect(find.text('core part'), findsOneWidget);
    }
    // The template's own state survives: only its imports changed.
    expect(find.text('n=2'), findsOneWidget);
    for (int i = 0; i < 10; i++) {
      registry.setTemplateLibrary(uiLibrary, i.isEven ? toFoundation : toEosc);
    }
    await tester.pump();
    expect(find.byType(Card), findsNothing, reason: 'the last swap is to EOSC');
    expect(tester.takeException(), isNull);
    expect(errors, isEmpty);
    expect(surface.dataModel.get('/note'), 'draft');
    expect(
      tester.widget<TextField>(find.byType(TextField)).controller!.text,
      'draft',
    );
    expect(registry.listeners, listening);

    await tester.pumpWidget(const SizedBox());
    expect(registry.listeners, 0);
    _report(
      'swap: template state kept; focus kept after the first swap: $focusKept; '
      'listeners while shown $listening, after 20 swaps ${registry.listeners}',
    );
  });

  test('missing libraries: what the host and the agent see', () {
    const String mixed = """
import core;
import ui;
export widget Mixed = core::Column(children: [
  ui::Button(labelText: "ui part"),
  ui::Text(text: "ui text"),
  core::Text(text: "core part"),
]);
export widget CoreOnly = core::Text(text: "core only");
""";
    const String promo =
        'import core;\nexport widget Promo = core::Text(text: "promo");';
    const LibraryName promoLibrary = LibraryName(<String>['promo']);
    String seen(TemplateRegistry r) {
      final LibraryAvailability? ui = r.availability(uiLibrary);
      final LibraryAvailability app = r.availability(_app)!;
      return 'ui ${ui == null
              ? 'unregistered'
              : ui.available
              ? 'available'
              : 'unavailable ${ui.unmet}'}; '
          'app ${app.available ? 'available' : 'unavailable ${app.unmet}'}; '
          'offered app ${r.offeredComponents(_app)}, promo ${r.offeredComponents(promoLibrary)}';
    }

    // eosc missing.
    TemplateRegistry r = _registry(<String, String>{
      'ui': example('ui.craft'),
      'app': mixed,
      'promo': promo,
    }, examples: false);
    expect(r.availability(uiLibrary)!.available, isFalse);
    expect(r.offeredComponents(_app), isEmpty, reason: 'CoreOnly too');
    expect(r.offeredComponents(promoLibrary), <String>['Promo']);
    _report('missing eosc: ${seen(r)}');

    // ui missing.
    r = _registry(<String, String>{
      'eosc': example('eosc.craft'),
      'app': mixed,
      'promo': promo,
    }, examples: false);
    expect(r.offeredComponents(_app), isEmpty);
    _report('missing ui: ${seen(r)}');

    // foundation without Text: everything is offered, and expanding fails
    // only where ui::Text is.
    r = _registry(
      <String, String>{
        'ui': example('ui_foundation.craft'),
        'app': mixed,
        'promo': promo,
      },
      foundation: PrimitiveWidgetLibrary(<String, PrimitiveWidget>{
        for (final String name in <String>['Card', 'Button'])
          name: foundationWidgets.widgets[name]!,
      }),
    );
    expect(r.offeredComponents(_app), <String>['Mixed', 'CoreOnly']);
    final Expansion e = _expand(r, 'Mixed');
    expect(
      e.errors.map((ExpansionError x) => x.node.kind),
      <ExpansionErrorKind>[ExpansionErrorKind.unknownFunction],
    );
    expect(_strings(e), containsAll(<String>['ui part', 'core part']));
    _report(
      'half foundation: ${seen(r)}; expanding Mixed: '
      '${e.errors.single.node.kind.name}: ${e.errors.single.node.message}',
    );
  });

  testWidgets('removing eosc while on screen keeps the core parts', (
    WidgetTester tester,
  ) async {
    final List<Object> errors = <Object>[];
    final TemplateRegistry registry = _registry(<String, String>{
      'app':
          'import core;\nimport ui;\nexport widget Mixed = core::Column(children: '
          '[ui::Button(labelText: "ui part"), core::Text(text: "core part")]);',
    });
    await _show(tester, registry, 'Mixed', errors: errors);
    expect(find.text('ui part'), findsOneWidget);

    registry.removeLibrary(eoscLibrary);
    await tester.pump();
    expect(find.text('ui part'), findsNothing);
    expect(find.text('core part'), findsOneWidget);
    expect(tester.takeException(), isNull);
    expect(errors, isNotEmpty);
    _report(
      'removed eosc on screen: core part shown, ui part replaced; '
      'reported ${errors.first}',
    );
  });

  // Wrong kinds and unknown props pass without a diagnostic; cycles and
  // self-calls are reported.
  test('bad input never crashes or hangs', () {
    final Map<String, (Map<String, String>, bool)>
    cases = <String, (Map<String, String>, bool)>{
      'a string for a child list': (
        <String, String>{
          'app':
              'import ui;\nexport widget X = ui::Card(title: "t", children: "oops");',
        },
        false,
      ),
      'a number in a child list': (
        <String, String>{
          'app':
              'import ui;\nexport widget X = ui::Card(title: "t", children: [1]);',
        },
        false,
      ),
      'a number for a handler': (
        <String, String>{
          'app':
              'import ui;\nexport widget X = ui::Button(labelText: "b", action: 5);',
        },
        false,
      ),
      'an unknown prop': (
        <String, String>{
          'app': 'import ui;\nexport widget X = ui::Text(text: "x", bogus: 1);',
        },
        false,
      ),
      'an unqualified ui name': (
        <String, String>{
          'app': 'import ui;\nexport widget X = Card(title: "t");',
        },
        true,
      ),
      'ui and eosc importing each other': (
        <String, String>{
          'ui':
              'import eosc;\nexport widget Text = eosc::Text(text: args.text);',
          'eosc': 'import ui;\nexport widget Text = ui::Text(text: args.text);',
          'app': 'import ui;\nexport widget X = ui::Text(text: "x");',
        },
        true,
      ),
      'a wrapper calling itself': (
        <String, String>{
          'ui':
              'import eosc;\nexport widget Card = ui::Card(title: args.title);',
          'app': 'import ui;\nexport widget X = ui::Card(title: "t");',
        },
        true,
      ),
      'two wrappers calling each other': (
        <String, String>{
          'ui':
              'export widget A = B(t: args.t);\nexport widget B = A(t: args.t);',
          'app': 'import ui;\nexport widget X = ui::A(t: "t");',
        },
        true,
      ),
    };
    for (final MapEntry<String, (Map<String, String>, bool)> c
        in cases.entries) {
      final (Map<String, String> libraries, bool fails) = c.value;
      final TemplateRegistry r = _registry(libraries);
      final Stopwatch watch = Stopwatch()..start();
      final Expansion e = _expand(r, 'X');
      expect(
        watch.elapsed,
        lessThan(const Duration(seconds: 1)),
        reason: c.key,
      );
      expect(e.errors.isNotEmpty, fails, reason: c.key);
      final String outcome = e.errors.isEmpty
          ? 'no error: ${_withoutAbsent(canonicalExpansionValue(e.root))}'
          : <String>[
              for (final ExpansionError x in e.errors)
                '${x.node.kind.name}: ${x.node.message}',
            ].join(' | ');
      _report(
        'bad input, ${c.key}: $outcome; '
        'app offered ${r.offeredComponents(_app)}',
      );
    }
  });

  test('expansion cost: 200 components through ui vs written in core', () {
    const int n = 200;
    final Map<bool, List<String>> shapes = <bool, List<String>>{};
    for (final bool direct in <bool>[false, true]) {
      final String source = _screenOf(n, direct: direct);
      final CraftRuntime runtime = CraftRuntime(
        _registry(<String, String>{'app': source}),
        library: _app,
        widget: 'Screen',
        data: _items(n),
      );
      final Expansion e = runtime.expand();
      expect(e.errors, isEmpty);
      shapes[direct] = _primitives(e);
      final int full = _medianMicros((_) => runtime.expand());
      final int again = _medianMicros((int run) {
        runtime.data = _items(n, changed: run.isEven ? '*' : '');
        runtime.expand();
      });
      final _Cost cost = _cost(
        (CraftLimits l) => CraftRuntime(
          _registry(<String, String>{'app': source}, limits: l),
          library: _app,
          widget: 'Screen',
          data: _items(n),
        ).expand(),
      );
      _report(
        'perf ${direct ? 'core' : 'ui->eosc->core'} N=$n: '
        'median expand ${full}us, data change + expand ${again}us, $cost',
      );
    }
    expect(shapes[false], shapes[true]);
  });
}
