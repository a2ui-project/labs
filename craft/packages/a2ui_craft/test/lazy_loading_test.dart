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

// Async loading of template libraries: pending and failed libraries in the
// registry, pending nodes in expansions, and the host-side loader.

import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:test/test.dart';

const LibraryName _app = LibraryName(<String>['app']);
const LibraryName _charts = LibraryName(<String>['charts']);

class _Core extends PrimitiveLibrary {
  @override
  Iterable<String> get widgetNames => const <String>['Column', 'Text', 'Box'];

  @override
  Map<String, Map<String, Object?>> get widgetMeta =>
      <String, Map<String, Object?>>{
        for (final String name in widgetNames) name: const <String, Object?>{},
      };
}

const String _chartsSource = '''
  import core;
  export widget Bar = Box(value: args.values);
''';

const String _appSource = '''
  import core;
  import charts;
  widget Header = Text(text: "Sales");
  export widget root { n: 0 } = Column(children: [
    Header(),
    Box(value: state.n, set: set state.n = 5),
    charts::Bar(values: [state.n]),
    Text(text: switch hasWidget(name: "charts::Bar") { true: "yes", default: "no" }),
  ]);
''';

TemplateRegistry _registry({String app = _appSource, CraftLimits? limits}) =>
    TemplateRegistry(limits: limits)
      ..setPrimitiveLibrary(coreLibrary, _Core())
      ..setPendingLibrary(_charts)
      ..setTemplateLibrary(_app, parseLibraryFile(app));

CraftRuntime _runtime(TemplateRegistry registry, {bool incremental = true}) =>
    CraftRuntime(
      registry,
      library: _app,
      widget: 'root',
      incremental: incremental,
    );

List<Object> _children(Expansion expansion) =>
    (expansion.root as WidgetNode).arguments['children']! as List<Object>;

Object? _json(Object node) => canonicalExpansionValue(node);

void main() {
  group('pending libraries', () {
    test('a call of a pending library is a pending node, not an error', () {
      final TemplateRegistry registry = _registry();
      final Expansion expansion = _runtime(registry).expand();
      final List<Object> children = _children(expansion);
      expect(_json(children[2]), <String, Object?>{
        r'$': 'pending',
        'library': 'charts',
      });
      expect((children[2] as PendingNode).path, <Object>['children', 2]);
      expect(_json(children[0]), <String, Object?>{
        r'$': 'widget',
        'name': 'core::Text',
        'args': <String, Object?>{'text': 'Sales'},
      });
      expect((children[1] as WidgetNode).arguments['value'], 0);
      expect(
        (children[3] as WidgetNode).arguments['text'],
        'no',
        reason: "a pending library's widgets are not provided yet",
      );
      expect(expansion.errors, isEmpty);
      expect(expansion.pendingLibraries, <LibraryName>{_charts});
      expect(registry.loadState(_charts), LibraryLoadState.pending);
    });

    test('a pending import counts as provided for availability', () {
      final TemplateRegistry registry = _registry();
      expect(registry.availability(_app)!.available, isTrue);
      expect(registry.offeredComponents(_app), <String>['root']);
      expect(registry.availability(_charts), isNull);
    });

    test('known exports: other names of the library are not found', () {
      final TemplateRegistry registry = _registry(
        app: 'import core; import charts; widget root = charts::Pie();',
      )..setPendingLibrary(_charts, exports: <String>['Bar']);
      final Expansion expansion = _runtime(registry).expand();
      expect(expansion.errors.single.kind, ExpansionErrorKind.unknownFunction);
      expect(expansion.pendingLibraries, isEmpty);
    });

    test('a library that does not import it gets no pending node', () {
      final TemplateRegistry registry = _registry(
        app: 'import core; widget root = charts::Bar();',
      );
      expect(
        _runtime(registry).expand().errors.single.kind,
        ExpansionErrorKind.unknownFunction,
      );
    });

    for (final bool incremental in <bool>[true, false]) {
      test(
        'state survives the library arriving (incremental: $incremental)',
        () {
          final TemplateRegistry registry = _registry();
          final CraftRuntime runtime = _runtime(
            registry,
            incremental: incremental,
          );
          int notified = 0;
          runtime.addListener(() => notified += 1);
          final WidgetNode box = _children(runtime.expand())[1] as WidgetNode;
          expect(runtime.fire(box.arguments['set']!).stateChanged, isTrue);
          expect(
            (_children(runtime.expand())[1] as WidgetNode).arguments['value'],
            5,
          );

          registry.setTemplateLibrary(_charts, parseLibraryFile(_chartsSource));
          runtime.refresh();
          expect(notified, 2);
          final Expansion after = runtime.expand();
          final List<Object> children = _children(after);
          expect(_json(children[2]), <String, Object?>{
            r'$': 'widget',
            'name': 'core::Box',
            'args': <String, Object?>{
              'value': <Object?>[
                <String, Object?>{r'$': 'int', 'value': 5},
              ],
            },
          });
          expect((children[1] as WidgetNode).arguments['value'], 5);
          expect((children[3] as WidgetNode).arguments['text'], 'yes');
          expect(after.states.single.value, <String, Object>{'n': 5});
          expect(after.pendingLibraries, isEmpty);
          expect(after.errors, isEmpty);
        },
      );
    }

    test('a failed library is an error node libraryUnavailable', () {
      final TemplateRegistry registry = _registry()..setFailedLibrary(_charts);
      final Expansion expansion = _runtime(registry).expand();
      final ExpansionError error = expansion.errors.single;
      expect(error.kind, ExpansionErrorKind.libraryUnavailable);
      expect(error.path, <Object>['children', 2]);
      expect(error.template, FullyQualifiedWidgetName(_app, 'root'));
      expect(_children(expansion)[0], isA<WidgetNode>());
      expect(expansion.pendingLibraries, isEmpty);
      expect(registry.loadState(_charts), LibraryLoadState.failed);
      expect(
        registry.offeredComponents(_app),
        isEmpty,
        reason: 'a failed import is not provided',
      );
    });

    test('pending and failed are registrations that notify', () {
      final TemplateRegistry registry = _registry();
      int notified = 0;
      registry.addListener(() => notified += 1);
      registry.setFailedLibrary(_charts);
      registry.setPendingLibrary(_charts);
      expect(registry.removeLibrary(_charts), isTrue);
      expect(notified, 3);
      expect(registry.loadState(_charts), isNull);
      expect(registry.templateLibraryNames, <LibraryName>[_app]);
    });
  });

  test('incremental and full expansions agree across loading', () {
    final TemplateRegistry registry = _registry();
    final CraftRuntime incremental = _runtime(registry);
    final CraftRuntime full = _runtime(registry, incremental: false);
    final List<void Function()> steps = <void Function()>[
      () {},
      () {
        for (final CraftRuntime r in <CraftRuntime>[incremental, full]) {
          r.fire((_children(r.expand())[1] as WidgetNode).arguments['set']!);
        }
      },
      () =>
          registry.setTemplateLibrary(_charts, parseLibraryFile(_chartsSource)),
      () => registry.setFailedLibrary(_charts),
      () => registry.setPendingLibrary(_charts),
      () => registry.removeLibrary(_charts),
      () => registry.setPendingLibrary(_charts, exports: <String>['Bar']),
    ];
    Object? header;
    for (final void Function() step in steps) {
      step();
      incremental.refresh();
      full.refresh();
      final Expansion a = incremental.expand();
      final Expansion b = full.expand();
      expect(a.toJson(), b.toJson());
      expect((a.steps, a.nodes), (b.steps, b.nodes));
      expect(a.pendingLibraries, b.pendingLibraries);
      // Once removed, charts::Bar is unknown, which fails the whole Column.
      if (a.root is! WidgetNode) {
        header = null;
        continue;
      }
      if (header != null) {
        expect(
          identical(_children(a)[0], header),
          isTrue,
          reason: 'the unrelated Header subtree is reused',
        );
      }
      header = _children(a)[0];
    }
  });

  group('limits', () {
    const String heavy = '''
      import core;
      import charts;
      widget root = Column(children: [charts::Bar(values: [1, 2, 3, 4, 5, 6])]);
    ''';
    const String light = '''
      import core;
      import charts;
      widget root = Column(children: [charts::Bar()]);
    ''';

    test('a pending node is one node and one step, whatever its arguments', () {
      final Expansion h = _runtime(_registry(app: heavy)).expand();
      final Expansion l = _runtime(_registry(app: light)).expand();
      expect((h.steps, h.nodes), (l.steps, l.nodes));
      final Expansion loaded = _runtime(
        _registry(app: heavy)
          ..setTemplateLibrary(_charts, parseLibraryFile(_chartsSource)),
      ).expand();
      expect(loaded.steps, greaterThan(h.steps));
      expect(loaded.nodes, greaterThan(h.nodes));
    });

    test('maxSteps stops at the same count with a pending node', () {
      final Expansion counted = _runtime(_registry(app: light)).expand();
      final Expansion fits = _runtime(
        _registry(
          app: light,
          limits: CraftLimits(maxSteps: counted.steps),
        ),
      ).expand();
      expect(fits.errors, isEmpty);
      final Expansion over = _runtime(
        _registry(
          app: light,
          limits: CraftLimits(maxSteps: counted.steps - 1),
        ),
      ).expand();
      expect(over.errors.single.kind, ExpansionErrorKind.stepsExceeded);
    });
  });

  group('loader', () {
    final Uint8List chartsBytes = utf8.encode(_chartsSource);
    // A stand-in for SHA-256, which a host would compute with package:crypto.
    String digestOf(Uint8List bytes) => 'len:${bytes.length}';

    test('dedupes concurrent loads, then registers the library', () async {
      final TemplateRegistry registry = _registry();
      final Completer<LoadedLibrary> fetched = Completer<LoadedLibrary>();
      int fetches = 0;
      final CraftLibraryLoader loader = CraftLibraryLoader(
        registry,
        fetch: (LibraryName name) {
          fetches += 1;
          return fetched.future;
        },
        digests: <LibraryName, String>{_charts: digestOf(chartsBytes)},
        verify: (Uint8List bytes, String digest) => digestOf(bytes) == digest,
      );
      final CraftRuntime runtime = _runtime(registry);
      final Future<bool> first = loader.loadPending(runtime.expand());
      final Future<bool> second = loader.load(_charts);
      expect(fetches, 1);
      expect(registry.loadState(_charts), LibraryLoadState.pending);
      fetched.complete(LoadedLibrary(chartsBytes));
      expect(await first, isTrue);
      expect(await second, isTrue);
      expect(registry.loadState(_charts), isNull);
      expect(registry.templateLibraryNames, contains(_charts));
      expect(_children(runtime.expand())[2], isA<WidgetNode>());
      expect(await loader.load(_charts), isTrue);
      expect(fetches, 1, reason: 'a registered library is not fetched again');
    });

    test('rejects a digest mismatch: failed, never registered', () async {
      final TemplateRegistry registry = _registry();
      final List<Object> errors = <Object>[];
      final CraftLibraryLoader loader = CraftLibraryLoader(
        registry,
        fetch: (LibraryName name) async => LoadedLibrary(chartsBytes),
        digests: <LibraryName, String>{_charts: 'len:0'},
        verify: (Uint8List bytes, String digest) => digestOf(bytes) == digest,
        onError: (LibraryName name, Object error) => errors.add(error),
      );
      expect(await loader.load(_charts), isFalse);
      expect(registry.loadState(_charts), LibraryLoadState.failed);
      expect(registry.templateLibraryNames, isNot(contains(_charts)));
      expect(errors.single, isA<FormatException>());
    });

    test('loads the binary format', () async {
      final TemplateRegistry registry = _registry();
      final CraftLibraryLoader loader = CraftLibraryLoader(
        registry,
        fetch: (LibraryName name) async => LoadedLibrary(
          encodeLibraryBlob(parseLibraryFile(_chartsSource)),
          format: LibraryFormat.binary,
        ),
      );
      expect(await loader.loadAll(<LibraryName>[_charts]), isTrue);
      expect(registry.templateLibraryNames, contains(_charts));
    });

    test(
      'a fetch that times out or a source that fails to parse fails',
      () async {
        final TemplateRegistry registry = _registry();
        final CraftLibraryLoader slow = CraftLibraryLoader(
          registry,
          fetch: (LibraryName name) => Completer<LoadedLibrary>().future,
          timeout: const Duration(milliseconds: 10),
        );
        expect(await slow.load(_charts), isFalse);
        expect(registry.loadState(_charts), LibraryLoadState.failed);
        final CraftLibraryLoader broken = CraftLibraryLoader(
          registry,
          fetch: (LibraryName name) async =>
              LoadedLibrary(utf8.encode('widget = ;')),
        );
        expect(await broken.load(_charts), isFalse);
        expect(registry.loadState(_charts), LibraryLoadState.failed);
      },
    );

    test('digests without a verifier are rejected', () {
      expect(
        () => CraftLibraryLoader(
          TemplateRegistry(),
          fetch: (LibraryName name) async => LoadedLibrary(Uint8List(0)),
          digests: <LibraryName, String>{_charts: 'x'},
        ),
        throwsArgumentError,
      );
    });
  });
}
