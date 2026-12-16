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

// Incremental expansion (craft_runtime requirement 15): which subtrees an
// update reuses, and corner cases where reusing must give way to expanding
// again. Every expansion is also compared with a runtime that does not
// reuse; incremental_equivalence_test.dart does that for random updates.

import 'dart:convert';

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:a2ui_craft/model.dart' show ConstructorCall;
import 'package:test/test.dart';

void main() {
  group('reuses', () {
    test('the rows of a list but the one that changed', () {
      final _Twins t = _Twins(
        '''
import core;
widget root = Column(children: [...for m in data.rows: Row(item: m, title: args.title)]);
widget Row = Text(text: concat(a: args.title, b: args.item.label));
''',
        data: _rows(<String>['a', 'b', 'c']),
        args: <String, Object?>{'title': 'T'},
      );
      final Expansion before = t.expand();
      t.data = _rows(<String>['a', 'x', 'c']);
      final Expansion after = t.expand();
      expect(_reused(before, after, <Object>['children']), <bool>[
        true,
        false,
        true,
      ]);
      expect(identical(before.root, after.root), isFalse);
    });

    test('the whole tree when nothing it read changed', () {
      final _Twins t = _Twins(
        '''
import core;
widget root { n: 0 } = Column(children: [Text(text: data.a), Button(onPressed: set state.n = 1)]);
''',
        data: <String, Object?>{'a': 'x', 'unread': 1},
      );
      final Expansion before = t.expand();
      t.data = <String, Object?>{'a': 'x', 'unread': 2};
      expect(identical(t.expand().root, before.root), isTrue);
    });

    test('the fields of a form but the one typed into', () {
      final _Twins t = _Twins('''
import core;
widget root { a: "", b: "", c: "" } = Column(children: [
  Field(value: state.a, onChanged: set state.a = event.value),
  Field(value: state.b, onChanged: set state.b = event.value),
  Field(value: state.c, onChanged: set state.c = event.value),
]);
widget Field = TextInput(value: args.value, onChanged: args.onChanged);
''');
      final Expansion before = t.expand();
      t.fire(
        <Object>['children', 1, 'onChanged'],
        <String, Object?>{'value': 'k'},
      );
      final Expansion after = t.expand();
      expect(_reused(before, after, <Object>['children']), <bool>[
        true,
        false,
        true,
      ]);
    });

    test('the templates that do not read a changed argument', () {
      final _Twins t = _Twins(
        '''
import core;
widget root = Column(children: [Title(text: args.title), Body(text: args.body), Footer()]);
widget Title = Text(text: args.text);
widget Body = Text(text: args.text);
widget Footer = Text(text: "footer");
''',
        args: <String, Object?>{'title': 'a', 'body': 'b'},
      );
      final Expansion before = t.expand();
      t.args = <String, Object?>{'title': 'A', 'body': 'b'};
      expect(_reused(before, t.expand(), <Object>['children']), <bool>[
        false,
        true,
        true,
      ]);
    });

    test('the templates that do not read the media context', () {
      final _Twins t = _Twins('''
import core;
widget root = Column(children: [Wide(), Plain()]);
widget Wide = Text(text: media.width);
widget Plain = Text(text: "plain");
''', media: MediaContext.fromSize(300, 600));
      final Expansion before = t.expand();
      t.media = MediaContext.fromSize(1300, 900);
      expect(_reused(before, t.expand(), <Object>['children']), <bool>[
        false,
        true,
      ]);
    });

    test('the templates that read nothing a registration changed', () {
      final _Twins t = _Twins(
        '''
import core;
import ext;
widget root = Column(children: [Local(), ext::Card(), Version()]);
widget Local = Text(text: "local");
widget Version = Text(text: appVersion());
''',
        libraries: <String, String>{
          'ext': 'import core; export widget Card = Text(text: "card");',
        },
      );
      final Expansion before = t.expand();
      t.register(
        'ext',
        'import core; export widget Card = Text(text: "new card");',
      );
      final Expansion afterExt = t.expand();
      // Introspection functions answer from every registration.
      expect(_reused(before, afterExt, <Object>['children']), <bool>[
        true,
        false,
        false,
      ]);
      t.registry.appVersion = '2.0';
      t.refresh();
      expect(_reused(afterExt, t.expand(), <Object>['children']), <bool>[
        true,
        true,
        false,
      ]);
    });

    test('the nodes of a template whose argument evaluates to the same', () {
      final _Twins t = _Twins(
        '''
import core;
widget root = Column(children: [Badge(on: greaterThan(a: data.n, b: 0)), Text(text: data.n)]);
widget Badge = Text(text: args.on);
''',
        data: <String, Object?>{'n': 1},
      );
      final Expansion before = t.expand();
      t.data = <String, Object?>{'n': 2};
      expect(_reused(before, t.expand(), <Object>['children']), <bool>[
        true,
        false,
      ]);
    });
  });

  group('expands again', () {
    test('a subtree that holds a builder', () {
      final _Twins t = _Twins(
        '''
import core;
widget root = Column(children: [Lazy(), Text(text: data.a)]);
widget Lazy = List(item: (i) => Text(text: i.label));
''',
        data: <String, Object?>{'a': 1},
      );
      final Expansion before = t.expand();
      t.data = <String, Object?>{'a': 2};
      expect(_reused(before, t.expand(), <Object>['children']), <bool>[
        false,
        false,
      ]);
    });

    test('a template that takes a widget, which is never the same', () {
      final _Twins t = _Twins(
        '''
import core;
widget root = Column(children: [Card(child: Text(text: "same")), Text(text: data.a)]);
widget Card = Box(child: args.child);
''',
        data: <String, Object?>{'a': 1},
      );
      final Expansion before = t.expand();
      t.data = <String, Object?>{'a': 2};
      expect(_reused(before, t.expand(), <Object>['children']), <bool>[
        false,
        false,
      ]);
    });

    test('every template of a library registered again as the same object', () {
      final _Twins t = _Twins('''
import core;
widget root = Counter();
widget Counter { n: 0 } = Button(onPressed: set state.n = add(a: state.n, b: 1), label: state.n);
''');
      t.expand();
      t.fire(<Object>['onPressed']);
      t.expand();
      t.registerSameObject('main');
      expect(((t.expand().root as WidgetNode).arguments['label']! as int), 0);
    });

    test('a widget argument placed first, where it was placed second', () {
      // The template call at `b` read its arguments after the one at `a`;
      // once `a` is gone, it evaluates them, which takes steps.
      final _Twins t = _Twins(
        '''
import core;
widget root = Pair(w: Item(v: concat(a: data.v, b: "!")));
widget Pair = Box(a: switch data.both { true: args.w, default: Text() }, b: args.w);
widget Item = Text(text: args.v);
''',
        data: <String, Object?>{'both': true, 'v': 'x'},
      );
      t.expand();
      t.data = <String, Object?>{'both': false, 'v': 'x'};
      t.expand();
    });

    test('a handler whose event payload reads a changed loop variable', () {
      final _Twins t = _Twins(
        '''
import core;
widget root { s: "" } = Column(children: [
  Text(text: state.s),
  ...for x in data.items: Item(h: set state.s = concat(a: x, b: event.value)),
]);
widget Item = Button(onPressed: args.h);
''',
        data: <String, Object?>{
          'items': <Object?>['a', 'b'],
        },
      );
      t.expand();
      t.data = <String, Object?>{
        'items': <Object?>['z', 'b'],
      };
      t.expand();
      t.fire(
        <Object>['children', 1, 'onPressed'],
        <String, Object?>{'value': '!'},
      );
      expect(
        ((t.expand().root as WidgetNode).arguments['children']! as List<Object>)
            .first,
        isA<WidgetNode>().having(
          (WidgetNode n) => n.arguments['text'],
          'text',
          'z!',
        ),
      );
    });

    test('a handler whose event payload reads a changed argument', () {
      final _Twins t = _Twins(
        '''
import core;
widget root = A(v: data.v);
widget A = B(h: event "e" { v: args.v, w: event.value });
widget B = Button(onPressed: args.h);
''',
        data: <String, Object?>{'v': 1},
      );
      t.expand();
      t.data = <String, Object?>{'v': 2};
      t.expand();
      expect(
        t.fire(<Object>['onPressed'], <String, Object?>{'value': 0}),
        <String>['TemplateEvent(e, {v: 2, w: 0, value: 0})'],
      );
    });

    test('a handler whose event payload reads changed data', () {
      final _Twins t = _Twins(
        '''
import core;
widget root = A();
widget A = B(h: event "e" { d: data.k, w: event.value });
widget B = Button(onPressed: args.h);
''',
        data: <String, Object?>{'k': 1},
      );
      t.expand();
      t.data = <String, Object?>{'k': 2};
      t.expand();
      expect(
        t.fire(<Object>['onPressed'], <String, Object?>{'value': 0}),
        <String>['TemplateEvent(e, {d: 2, w: 0, value: 0})'],
      );
    });

    test('an instance of a library registered again before a refresh', () {
      // The instance is still kept, but of an older generation of its
      // library: the next expansion starts it again.
      final _Twins t = _Twins(
        '''
import core;
widget root = Column(children: [Counter(), Text(text: data.a)]);
widget Counter { n: 0 } = Button(onPressed: set state.n = add(a: state.n, b: 1), label: state.n);
''',
        data: <String, Object?>{'a': 1},
      );
      t.expand();
      t.fire(<Object>['children', 0, 'onPressed']);
      t.expand();
      t.registerSameObject('main', refresh: false);
      final WidgetNode counter =
          ((t.expand().root as WidgetNode).arguments['children']!
                      as List<Object>)
                  .first
              as WidgetNode;
      expect(counter.arguments['label'], 0);
    });

    test('a handler whose event payload reads a changed media context', () {
      final _Twins t = _Twins('''
import core;
widget root { s: "" } = Column(children: [
  Text(text: state.s),
  Item(h: set state.s = concat(a: media.width, b: event.value)),
]);
widget Item = Button(onPressed: args.h);
''', media: MediaContext.fromSize(300, 600));
      t.expand();
      t.media = MediaContext.fromSize(1300, 900);
      t.expand();
      t.fire(
        <Object>['children', 1, 'onPressed'],
        <String, Object?>{'value': '!'},
      );
      t.expand();
    });

    test('a handler whose event payload reads a replaced instance', () {
      final _Twins t = _Twins('''
import core;
widget root { n: 0 } = Column(children: [
  Button(onPressed: set state.n = add(a: state.n, b: 1)),
  Item(h: event "e" { n: state.n, v: event.value }),
]);
widget Item = Button(onPressed: args.h);
''');
      t.expand();
      t.fire(<Object>['children', 0, 'onPressed']);
      t.expand();
      t.registerSameObject('main');
      t.expand();
      t.fire(
        <Object>['children', 1, 'onPressed'],
        <String, Object?>{'value': 1},
      );
    });

    test('a template whose map argument has its keys in a new order', () {
      final _Twins t = _Twins(
        '''
import core;
widget root = Show(m: data.m);
widget Show = Text(text: args.m);
''',
        data: <String, Object?>{
          'm': <String, Object?>{'a': 1, 'b': 2},
        },
      );
      t.expand();
      t.data = <String, Object?>{
        'm': <String, Object?>{'b': 2, 'a': 1},
      };
      t.expand();
    });

    test('a template call at a position where it was not before', () {
      final _Twins t = _Twins(
        '''
import core;
widget root = Pair(w: Item());
widget Pair = Box(a: switch data.both { true: args.w, default: Text() }, b: args.w);
widget Item = Box(child: Nope());
''',
        data: <String, Object?>{'both': true},
      );
      t.expand();
      t.data = <String, Object?>{'both': false};
      expect(t.expand().errors.single.path, <Object>['b']);
    });

    test('a template reached through other templates, for recursion', () {
      // Through A, the call A() in C is recursive; through B it is not.
      final _Twins t = _Twins(
        '''
import core;
widget root = switch data.first { true: A(), default: B() };
widget A = C();
widget B = C();
widget C = Box(child: switch data.deep { true: A(), default: Text() });
''',
        data: <String, Object?>{'first': true, 'deep': true},
      );
      t.expand();
      t.data = <String, Object?>{'first': false, 'deep': true};
      t.expand();
    });

    test(
      'an argument read multiple times at different depths charges identically on reuse',
      () {
        final _Twins t = _Twins(
          '''
import core;
widget root = Column(children: [
  Text(text: data.other),
  Card(item: { a: concat(a: "x", b: data.tag), b: "y", c: "z" }),
]);
widget Card = Row(children: [
  Text(text: args.item.a),
  Column(children: [Text(text: args.item.b), Text(text: args.item.c)]),
]);
''',
          data: <String, Object?>{'other': 'v1', 'tag': '1'},
        );
        final Expansion first = t.expand();
        t.data = <String, Object?>{'other': 'v2', 'tag': '1'};
        final Expansion reused = t.expand();
        expect(reused.steps, first.steps);
        expect(reused.nodes, first.nodes);
        t.data = <String, Object?>{'other': 'v2', 'tag': '2'};
        final Expansion updated = t.expand();
        expect(updated.steps, first.steps);
        expect(updated.nodes, first.nodes);
      },
    );
  });

  test('a call shared by two declarations is classified in each', () {
    // Built with the library model: in Foo, the call Foo() is a self-call.
    const ConstructorCall shared = ConstructorCall('Foo', <String, Object?>{});
    final TemplateRegistry registry = TemplateRegistry()
      ..setPrimitiveLibrary(const LibraryName(<String>['core']), _Core())
      ..setTemplateLibrary(
        _main,
        const RemoteWidgetLibrary(
          <Import>[
            Import(LibraryName(<String>['core'])),
          ],
          <WidgetDeclaration>[
            WidgetDeclaration(
              'Foo',
              null,
              ConstructorCall('Box', <String, Object?>{'child': shared}),
            ),
            WidgetDeclaration('root', null, shared),
          ],
        ),
      );
    for (final bool incremental in <bool>[true, false]) {
      final CraftRuntime runtime = CraftRuntime(
        registry,
        library: _main,
        widget: 'root',
        incremental: incremental,
      );
      expect(
        runtime.expand().errors.single.kind,
        ExpansionErrorKind.unknownFunction,
      );
    }
  });

  group('limits', () {
    test('apply to the whole tree, reused subtrees included', () {
      const String source = '''
import core;
widget root = Column(children: [...for m in data.rows: Row(item: m)]);
widget Row = Text(text: concat(a: args.item.label, b: "!"));
''';
      final int perRow = _Twins(
        source,
        data: _rows(<String>['a']),
      ).expand().steps;
      final _Twins t = _Twins(
        source,
        data: _rows(<String>[]),
        limits: CraftLimits(maxSteps: 10 * perRow),
      );
      final List<String> labels = <String>[];
      while (t.expand().root is WidgetNode) {
        labels.add('r${labels.length}');
        t.data = _rows(labels);
      }
      final Expansion stopped = t.expand();
      expect(stopped.errors.single.kind, ExpansionErrorKind.stepsExceeded);
      expect(stopped.steps, greaterThan(10 * perRow));
    });

    test('stop at the limit that a full expansion exceeds first', () {
      // A reused subtree adds its steps and nodes at once, where a full
      // expansion interleaves them: around the totals of the tree, the
      // first limit exceeded must still be the same.
      const String source = '''
import core;
widget root = Column(children: [...for x in data.list: Text(text: x)], tail: Big());
widget Big = Column(children: [Box(child: Box()), Text(text: concat(a: "a", b: "b")), Box()]);
''';
      final Map<String, Object?> more = <String, Object?>{
        'list': <Object?>[for (int i = 0; i < 20; i += 1) i],
      };
      final Expansion full = _Twins(source, data: more).expand();
      final Set<ExpansionErrorKind> kinds = <ExpansionErrorKind>{};
      for (int steps = full.steps - 12; steps <= full.steps; steps += 1) {
        for (int nodes = full.nodes - 12; nodes <= full.nodes; nodes += 1) {
          final _Twins t = _Twins(
            source,
            data: <String, Object?>{
              'list': <Object?>[for (int i = 0; i < 19; i += 1) i],
            },
            limits: CraftLimits(maxSteps: steps, maxNodes: nodes),
          );
          t.expand();
          t.data = more;
          kinds.addAll(t.expand().errors.map((ExpansionError e) => e.kind));
        }
      }
      expect(kinds, <ExpansionErrorKind>{
        ExpansionErrorKind.stepsExceeded,
        ExpansionErrorKind.nodesExceeded,
      });
    });

    test('count the steps and nodes of a full expansion', () {
      final _Twins t = _Twins(
        '''
import core;
widget root { n: 0 } = Column(children: [Field(v: state.n), Field(v: 1), Text(text: data.a)]);
widget Field = Text(text: add(a: args.v, b: 1));
''',
        data: <String, Object?>{'a': 1},
      );
      final Expansion first = t.expand();
      t.data = <String, Object?>{'a': 2};
      final Expansion second = t.expand();
      expect(
        (second.steps, second.nodes),
        (first.steps, first.nodes),
        reason: 'The same tree, with one text changed.',
      );
      expect(second.steps, greaterThan(0));
    });
  });

  test('a runtime that does not reuse gives new nodes each time', () {
    final TemplateRegistry registry = TemplateRegistry()
      ..setPrimitiveLibrary(const LibraryName(<String>['core']), _Core())
      ..setTemplateLibrary(
        _main,
        parseLibraryFile('import core; widget root = Text(text: "x");'),
      );
    final CraftRuntime runtime = CraftRuntime(
      registry,
      library: _main,
      widget: 'root',
      incremental: false,
    );
    expect(identical(runtime.expand().root, runtime.expand().root), isFalse);
  });

  test('does not collide frame positions on int vs string path segments', () {
    final _Twins t = _Twins(
      '''
import core;
widget Child { n: 0 } = Text(text: state.n);
widget root = let c = Child() in Box(
  a: switch data.mode {
    1: { "0": [c] },
    2: { "0": { "0": c } },
  },
);
''',
      data: <String, Object?>{'mode': 1},
    );
    t.expand();
    t.data = <String, Object?>{'mode': 2};
    t.expand();
  });

  test('does not collide frame positions on keys with a NUL character', () {
    final _Twins t = _Twins(
      '''
import core;
widget Child { n: 0 } = Text(text: state.n);
widget root = let c = Child() in Box(
  a: switch data.mode {
    1: { "x\\u0000y": { "z": [c] } },
    2: { "x": { "y\\u0000z": [c] } },
  },
);
''',
      data: <String, Object?>{'mode': 1},
    );
    t.expand();
    t.data = <String, Object?>{'mode': 2};
    t.expand();
  });
}

const LibraryName _main = LibraryName(<String>['main']);

Map<String, Object?> _rows(List<String> labels) => <String, Object?>{
  'rows': <Object?>[
    for (final String label in labels) <String, Object?>{'label': label},
  ],
};

/// For each element of the list at [path] of the root, whether the node is
/// the same object in [after] as in [before].
List<bool> _reused(Expansion before, Expansion after, List<Object> path) {
  List<Object> at(Expansion e) {
    Object node = e.root;
    for (final Object step in path) {
      node = (node as WidgetNode).arguments[step]!;
    }
    return node as List<Object>;
  }

  final List<Object> a = at(before);
  final List<Object> b = at(after);
  return <bool>[for (int i = 0; i < b.length; i += 1) identical(a[i], b[i])];
}

/// A runtime that reuses and one that does not, over one registry; every
/// expansion and firing of the first must be those of the second.
class _Twins {
  _Twins(
    String source, {
    Map<String, String> libraries = const <String, String>{},
    Object? data,
    Map<String, Object?> args = const <String, Object?>{},
    MediaContext? media,
    CraftLimits? limits,
  }) : registry = TemplateRegistry(limits: limits)
         ..setPrimitiveLibrary(const LibraryName(<String>['core']), _Core()) {
    for (final MapEntry<String, String> l in <String, String>{
      ...libraries,
      'main': source,
    }.entries) {
      _set(l.key, parseLibraryFile(l.value));
    }
    for (final bool incremental in <bool>[true, false]) {
      runtimes.add(
        CraftRuntime(
          registry,
          library: _main,
          widget: 'root',
          args: args,
          data: data,
          media: media,
          incremental: incremental,
        ),
      );
    }
  }

  final TemplateRegistry registry;
  final List<CraftRuntime> runtimes = <CraftRuntime>[];
  final List<Expansion> _last = <Expansion>[];

  set data(Object? value) {
    for (final CraftRuntime r in runtimes) {
      r.data = value;
    }
  }

  set args(Map<String, Object?> value) {
    for (final CraftRuntime r in runtimes) {
      r.args = value;
    }
  }

  set media(MediaContext? value) {
    for (final CraftRuntime r in runtimes) {
      r.media = value;
    }
  }

  void refresh() {
    for (final CraftRuntime r in runtimes) {
      r.refresh();
    }
  }

  /// The library objects registered, by name.
  final Map<String, RemoteWidgetLibrary> _objects =
      <String, RemoteWidgetLibrary>{};

  void _set(String name, RemoteWidgetLibrary library) {
    registry.setTemplateLibrary(LibraryName(<String>[name]), library);
    _objects[name] = library;
  }

  void register(String name, String source) {
    _set(name, parseLibraryFile(source));
    refresh();
  }

  void registerSameObject(String name, {bool refresh = true}) {
    _set(name, _objects[name]!);
    if (refresh) this.refresh();
  }

  /// Expands both roots, checks that they are the same and returns the
  /// reusing runtime's expansion.
  Expansion expand() {
    _last
      ..clear()
      ..addAll(<Expansion>[for (final CraftRuntime r in runtimes) r.expand()]);
    expect(_describe(_last[0]), _describe(_last[1]));
    return _last[0];
  }

  /// Fires the value at [path] of the last expansion in both runtimes, and
  /// gives the events of the first.
  List<String> fire(
    List<Object> path, [
    Map<String, Object?> arguments = const <String, Object?>{},
  ]) {
    final List<FireResult> results = <FireResult>[
      for (int i = 0; i < runtimes.length; i += 1)
        runtimes[i].fire(_at(_last[i].root, path), arguments),
    ];
    expect(_describeFiring(results[0]), _describeFiring(results[1]));
    return <String>[for (final HostEvent e in results[0].events) '$e'];
  }
}

String _describe(Expansion e) => jsonEncode(<String, Object?>{
  ...e.toJson(),
  'steps': e.steps,
  'nodes': e.nodes,
  'errors': <Object?>[
    for (final ExpansionError error in e.errors) error.toString(),
  ],
});

String _describeFiring(FireResult r) => jsonEncode(<Object?>[
  for (final HostEvent e in r.events) e.toString(),
  for (final FireError e in r.errors) e.toString(),
  r.stateChanged,
]);

Object _at(Object root, List<Object> path) {
  Object current = root;
  for (final Object step in path) {
    current = switch (current) {
      WidgetNode() => current.arguments[step]!,
      List<Object>() => current[step as int],
      _ => throw StateError('Nothing at $path'),
    };
  }
  return current;
}

class _Core extends PrimitiveLibrary {
  @override
  Iterable<String> get widgetNames => widgetMeta.keys;

  @override
  final Map<String, Map<String, Object?>> widgetMeta =
      <String, Map<String, Object?>>{
        for (final String name in <String>[
          'Column',
          'Text',
          'TextInput',
          'Button',
          'Box',
          'List',
        ])
          name: const <String, Object?>{},
      };
}
