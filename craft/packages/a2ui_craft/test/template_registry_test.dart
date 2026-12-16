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

// Unit tests for what the conformance cases in
// craft/conformance/craft/craft_template_registry.yaml cannot express: metadata
// that is not a value, the copies of a template library, a primitive library
// and a dependency declaration taken at registration, the registered template
// libraries a host can read back, and the function table the registry builds
// for each library.

import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:a2ui_craft/model.dart';
import 'package:test/test.dart';

const LibraryName _core = LibraryName(<String>['core']);
const LibraryName _main = LibraryName(<String>['main']);

class _Primitives extends PrimitiveLibrary {
  _Primitives(this.widgetMeta);

  @override
  final Map<String, Map<String, Object?>> widgetMeta;

  @override
  Iterable<String> get widgetNames => widgetMeta.keys;
}

Object _probe(TemplateRegistry registry, String expression) {
  final RemoteWidgetLibrary library = parseLibraryFile(
    'import core; widget probe = Result(value: $expression);',
  );
  registry.setTemplateLibrary(_main, library);
  return registry.evaluate(
    (library.widgets.single.root as ConstructorCall).arguments['value'],
    library: _main,
    declaration: 'probe',
  );
}

/// A library with every kind of node the text format makes.
const String _everyNode = '''
import core;
import core.extras;
widget Item { open: false, n: [1, {a: 2.5}] } = Column(
  children: [
    Text(text: args.title, size: 12, scale: 1.5, flag: true),
    ...for item in data.items:
      Text(text: item.name, wide: media.width, v: Logo.version.0),
    switch state.open {
      true: Text(text: "open"),
      default: Text(text: "closed"),
    },
    Button(
      onPressed: set state.open = true,
      onLongPress: event "long" { id: args.id },
      onChanged: set state.n = event.value,
    ),
    List(itemBuilder: (row) => Text(text: row.label)),
    Box(margin: [1.0, 2], extra: { a: "b" }),
  ],
);
export widget Other = Item(title: "x");
''';

/// The template `root`'s expansion from [registry], as canonical JSON.
Object? _expanded(TemplateRegistry registry) => canonicalExpansionValue(
  CraftRuntime(registry, library: _main, widget: 'root').expand().root,
);

void _templateLibraryCopies() {
  group('the registered template library', () {
    test('is a copy with the same nodes and source ranges', () {
      final RemoteWidgetLibrary library = parseLibraryFile(
        _everyNode,
        sourceIdentifier: 'main.craft',
      );
      final TemplateRegistry registry = TemplateRegistry()
        ..setTemplateLibrary(_main, library);
      final RemoteWidgetLibrary copy = registry.templateLibrary(_main)!;
      expect(copy, isNot(same(library)));
      expect(copy.widgets.first, isNot(same(library.widgets.first)));
      expect(copy.toString(), library.toString());
      final Uint8List blob = encodeLibraryBlob(library);
      expect(encodeLibraryBlob(copy), blob);
      final ConstructorCall root =
          library.widgets.first.root as ConstructorCall;
      final ConstructorCall copiedRoot =
          copy.widgets.first.root as ConstructorCall;
      expect(copiedRoot.source, isNotNull);
      expect(copiedRoot.source!.start, root.source!.start);
      expect(copiedRoot.source!.end, root.source!.end);
      expect(
        copy.widgets.first.source!.start,
        library.widgets.first.source!.start,
      );
      expect(
        copy.imports.last.source!.start,
        library.imports.last.source!.start,
      );
    });

    test("doesn't change when the host changes the library it registered", () {
      final RemoteWidgetLibrary library = parseLibraryFile('''
        import core;
        export widget root = Text(text: "before", items: [1]);
      ''');
      final TemplateRegistry registry = TemplateRegistry()
        ..setPrimitiveLibrary(
          _core,
          _Primitives(<String, Map<String, Object?>>{
            'Text': <String, Object?>{},
          }),
        )
        ..setTemplateLibrary(_main, library);
      final Object? before = _expanded(registry);
      expect(registry.offeredComponents(_main), <String>['root']);

      final ConstructorCall root =
          library.widgets.single.root as ConstructorCall;
      root.arguments['text'] = 'after';
      (root.arguments['items']! as List<Object?>).add(2);
      library.widgets.add(
        WidgetDeclaration(
          'more',
          null,
          const ConstructorCall('Text', <String, Object?>{}),
          exported: true,
        ),
      );
      library.imports.single.name.parts.add('other');
      library.imports.clear();

      expect(_expanded(registry), before);
      expect(registry.offeredComponents(_main), <String>['root']);
      expect(registry.availability(_main)!.available, isTrue);
      expect(
        registry.templateLibrary(_main)!.toString(),
        isNot(library.toString()),
      );
    });

    test("doesn't change when the host changes a switch key's reference", () {
      final RemoteWidgetLibrary library = parseLibraryFile('''
        import core;
        widget root = Text(text: switch data.v { "a": "lit", data.k: "ref", default: "none" });
      ''');
      final TemplateRegistry registry = TemplateRegistry()
        ..setPrimitiveLibrary(
          _core,
          _Primitives(<String, Map<String, Object?>>{
            'Text': <String, Object?>{},
          }),
        )
        ..setTemplateLibrary(_main, library);
      Object? expanded() => canonicalExpansionValue(
        CraftRuntime(
          registry,
          library: _main,
          widget: 'root',
          data: <String, Object?>{'v': 'x', 'k': 'x', 'j': 'y'},
        ).expand().root,
      );
      final Object? before = expanded();
      expect(jsonEncode(before), contains('"ref"'));

      final Switch hostSwitch =
          (library.widgets.single.root as ConstructorCall).arguments['text']!
              as Switch;
      hostSwitch.outputs.keys.whereType<DataReference>().single.parts[0] = 'j';

      expect(expanded(), before);
      final Switch copied =
          (registry.templateLibrary(_main)!.widgets.single.root
                      as ConstructorCall)
                  .arguments['text']!
              as Switch;
      final DataReference key = copied.outputs.keys
          .whereType<DataReference>()
          .single;
      expect(key.parts, <Object>['k']);
      expect(() => key.parts[0] = 'j', throwsUnsupportedError);
    });

    test("can't move the positions of errors through what is read back", () {
      final TemplateRegistry registry = TemplateRegistry()
        ..setPrimitiveLibrary(
          _core,
          _Primitives(<String, Map<String, Object?>>{
            'Column': <String, Object?>{},
            'Text': <String, Object?>{},
          }),
        )
        ..setTemplateLibrary(
          _main,
          parseLibraryFile(
            'import core;\nwidget root = Column(children: [Text(text: nofn())]);',
            sourceIdentifier: 'main.craft',
          ),
        );
      List<String?> locations() => <String?>[
        for (final ExpansionError e in CraftRuntime(
          registry,
          library: _main,
          widget: 'root',
        ).expand().errors)
          e.location,
      ];
      final List<String?> before = locations();
      expect(before, isNotEmpty);
      expect(before.first, contains('main.craft'));

      final SourceRange elsewhere = parseLibraryFile(
        'import core;\n\n\n\nwidget q = Text(text: 1);',
        sourceIdentifier: 'other.craft',
      ).widgets.single.root.source!;
      void move(Object? value) {
        if (value is BlobNode) value.associateSource(elsewhere);
        switch (value) {
          case ConstructorCall(:final Map<String, Object?> arguments):
            arguments.values.forEach(move);
          case final List<Object?> list:
            list.forEach(move);
        }
      }

      for (final WidgetDeclaration d
          in registry.templateLibrary(_main)!.widgets) {
        d.associateSource(elsewhere);
        move(d.root);
      }

      expect(locations(), before);
    });

    test("can't be changed through the getter", () {
      final TemplateRegistry registry = TemplateRegistry()
        ..setTemplateLibrary(_main, parseLibraryFile(_everyNode));
      final RemoteWidgetLibrary copy = registry.templateLibrary(_main)!;
      final ConstructorCall root = copy.widgets.first.root as ConstructorCall;
      expect(() => copy.widgets.clear(), throwsUnsupportedError);
      expect(() => copy.imports.clear(), throwsUnsupportedError);
      expect(
        () => copy.imports.first.name.parts.add('x'),
        throwsUnsupportedError,
      );
      expect(() => root.arguments['x'] = 1, throwsUnsupportedError);
      expect(
        () => (root.arguments['children']! as List<Object?>).add(1),
        throwsUnsupportedError,
      );
      expect(
        () => copy.widgets.first.initialState!['open'] = true,
        throwsUnsupportedError,
      );
    });

    test("can't be moved by changing the name it was registered as", () {
      final List<String> parts = <String>['host', 'lib'];
      final List<String> primitiveParts = <String>['host', 'ui'];
      final TemplateRegistry registry = TemplateRegistry()
        ..setPrimitiveLibrary(
          LibraryName(primitiveParts),
          _Primitives(<String, Map<String, Object?>>{}),
        )
        ..setTemplateLibrary(LibraryName(parts), parseLibraryFile(''));
      parts.add('other');
      primitiveParts.add('other');
      expect(
        registry.templateLibrary(const LibraryName(<String>['host', 'lib'])),
        isNotNull,
      );
      expect(
        registry.removeLibrary(const LibraryName(<String>['host', 'ui'])),
        isTrue,
      );
      expect(
        () => registry.templateLibraryNames.single.parts.add('x'),
        throwsUnsupportedError,
      );
    });

    test('is null for a primitive library and an unregistered name', () {
      const LibraryName other = LibraryName(<String>['other']);
      final TemplateRegistry registry = TemplateRegistry()
        ..setPrimitiveLibrary(
          _core,
          _Primitives(<String, Map<String, Object?>>{}),
        )
        ..setTemplateLibrary(other, parseLibraryFile('import core;'))
        ..setTemplateLibrary(_main, parseLibraryFile('import core;'));
      expect(registry.templateLibrary(_core), isNull);
      expect(
        registry.templateLibrary(const LibraryName(<String>['x'])),
        isNull,
      );
      expect(registry.templateLibraryNames, <LibraryName>[other, _main]);
      registry.removeLibrary(other);
      expect(registry.templateLibrary(other), isNull);
      expect(registry.templateLibraryNames, <LibraryName>[_main]);
      registry.setPrimitiveLibrary(
        _main,
        _Primitives(<String, Map<String, Object?>>{}),
      );
      expect(registry.templateLibrary(_main), isNull);
      expect(registry.templateLibraryNames, isEmpty);
    });
  });
}

void main() {
  _templateLibraryCopies();
  test('a listener removed during a notification is not called', () {
    final TemplateRegistry registry = TemplateRegistry();
    final List<String> calls = <String>[];
    void second() => calls.add('second');
    void added() => calls.add('added');
    registry
      ..addListener(() {
        calls.add('first');
        registry
          ..removeListener(second)
          ..addListener(added);
      })
      ..addListener(second)
      ..appVersion = '1';
    expect(calls, <String>['first']);
    registry.appVersion = '2';
    expect(calls, <String>['first', 'first', 'added']);
  });

  test('a throwing listener neither fails the change nor stops others', () {
    final List<Object> reported = <Object>[];
    final TemplateRegistry registry = TemplateRegistry(
      onListenerError: (Object error, StackTrace stackTrace) =>
          reported.add(error),
    );
    int later = 0;
    registry
      ..addListener(() => throw StateError('listener'))
      ..addListener(() => later += 1);
    expect(() => registry.appVersion = '1', returnsNormally);
    expect(registry.appVersion, '1');
    expect(later, 1);
    expect(reported.single, isA<StateError>());
  });

  test('without a callback a listener failure goes to the zone', () {
    final List<Object> uncaught = <Object>[];
    runZonedGuarded(() {
      final TemplateRegistry registry = TemplateRegistry()
        ..addListener(() => throw StateError('listener'));
      registry.appVersion = '1';
      expect(registry.appVersion, '1');
    }, (Object error, StackTrace stackTrace) => uncaught.add(error));
    expect(uncaught.single, isA<StateError>());
  });

  test('listeners hear each change, already applied, until removed', () {
    final TemplateRegistry registry = TemplateRegistry();
    final List<bool> seen = <bool>[];
    void listener() => seen.add(registry.availability(_main) != null);
    registry
      ..addListener(listener)
      ..setTemplateLibrary(_main, parseLibraryFile('widget A = B();'))
      ..removeLibrary(_main)
      ..removeListener(listener)
      ..setTemplateLibrary(_main, parseLibraryFile('widget A = B();'));
    expect(seen, <bool>[true, false]);
  });

  test('metadata that is not a value is rejected at registration', () {
    final TemplateRegistry registry = TemplateRegistry()
      ..setPrimitiveLibrary(
        _core,
        _Primitives(<String, Map<String, Object?>>{
          'Text': <String, Object?>{'version': 1},
        }),
      );
    for (final Map<String, Object?> meta in <Map<String, Object?>>[
      <String, Object?>{'when': DateTime(2026)},
      <String, Object?>{
        'args': <Object?>[1, Object()],
      },
      <String, Object?>{
        'keys': <int, Object?>{1: 'a'},
      },
    ]) {
      expect(
        () => registry.setPrimitiveLibrary(
          _core,
          _Primitives(<String, Map<String, Object?>>{'Text': meta}),
        ),
        throwsArgumentError,
        reason: '$meta',
      );
    }
    expect(_probe(registry, 'meta(w: "Text", path: "version")'), 1);
  });

  test('null in metadata is absent', () {
    final TemplateRegistry registry = TemplateRegistry()
      ..setPrimitiveLibrary(
        _core,
        _Primitives(<String, Map<String, Object?>>{
          'Text': <String, Object?>{
            'args': <String, Object?>{'text': null},
            'list': <Object?>[null],
          },
        }),
      );
    expect(
      _probe(registry, 'hasWidgetArg(widget: "Text", arg: "text")'),
      false,
    );
    expect(_probe(registry, 'Text.list'), <Object>[missing]);
    expect(_probe(registry, 'Text.list.0'), missing);
  });

  test('a primitive library is copied at registration', () {
    final Map<String, Map<String, Object?>> meta =
        <String, Map<String, Object?>>{
          'Text': <String, Object?>{'version': 1},
        };
    final TemplateRegistry registry = TemplateRegistry()
      ..setPrimitiveLibrary(_core, _Primitives(meta));
    meta['Text']!['version'] = 2;
    meta['Box'] = <String, Object?>{};
    expect(_probe(registry, 'Text.version'), 1);
    expect(_probe(registry, 'hasWidget(name: "Box")'), false);
    expect(registry.offeredComponents(_core), <String>['Text']);
  });

  test('host functions need a library that can qualify them', () {
    final TemplateRegistry registry = TemplateRegistry();
    final int revision = registry.revision;
    for (final List<String> parts in <List<String>>[
      <String>[],
      <String>['a', ''],
      <String>['core'],
      <String>['a b'],
      <String>['state'],
    ]) {
      for (final Map<String, LocalFunction> functions
          in <Map<String, LocalFunction>>[
            <String, LocalFunction>{},
            <String, LocalFunction>{
              'f': LocalFunction(
                arguments: const <String, FunctionArgType>{},
                implementation: (_) => 1,
              ),
            },
          ]) {
        expect(
          () => registry.setHostFunctions(LibraryName(parts), functions),
          throwsArgumentError,
          reason: '$parts',
        );
      }
    }
    expect(registry.revision, revision);
  });

  test('host functions keep the library name as registered', () {
    final List<String> parts = <String>['fmt'];
    final TemplateRegistry registry = TemplateRegistry()
      ..setHostFunctions(LibraryName(parts), <String, LocalFunction>{
        'hi': LocalFunction(
          arguments: const <String, FunctionArgType>{},
          implementation: (_) => 'hello',
        ),
      });
    parts[0] = 'evil';
    registry.setHostFunctions(
      const LibraryName(<String>['other']),
      const <String, LocalFunction>{},
    );
    const LibraryName evil = LibraryName(<String>['evil']);
    expect(registry.functionsFor(evil).contains('evil::hi'), isFalse);
    expect(
      registry.removeHostFunctions(const LibraryName(<String>['fmt'])),
      isTrue,
    );
  });

  test('a dependency declaration is copied at registration', () {
    final Set<LibraryName> optional = <LibraryName>{};
    final List<HostRequirement> requires = <HostRequirement>[];
    final List<HostRequirement> cardNeeds = <HostRequirement>[];
    final Map<String, List<HostRequirement>> components =
        <String, List<HostRequirement>>{'Card': cardNeeds};
    final TemplateRegistry registry = TemplateRegistry()
      ..setTemplateLibrary(
        _main,
        parseLibraryFile(
          'import gone; export widget Card = Box(); widget Helper = Box();',
        ),
        dependencies: LibraryDependencies(
          optional: optional,
          requires: requires,
          components: components,
        ),
      );
    optional.add(const LibraryName(<String>['gone']));
    requires.add(const WidgetRequirement('Nope'));
    cardNeeds.add(const FunctionRequirement('nope'));
    components['Helper'] = <HostRequirement>[const FunctionRequirement('add')];
    final LibraryAvailability availability = registry.availability(_main)!;
    expect(availability.available, false);
    expect(availability.unmet, <Requirement>[
      const ImportRequirement(LibraryName(<String>['gone'])),
    ]);
    expect(availability.components.keys, <String>['Card']);
    expect(availability.components['Card']!.unmet, isEmpty);
  });

  test('each library gets its own introspection functions', () {
    final TemplateRegistry registry = TemplateRegistry()
      ..setPrimitiveLibrary(
        const LibraryName(<String>['maps']),
        _Primitives(<String, Map<String, Object?>>{'Map': <String, Object?>{}}),
      );
    final RemoteWidgetLibrary withMaps = parseLibraryFile('import maps;');
    final RemoteWidgetLibrary without = parseLibraryFile('');
    registry
      ..setTemplateLibrary(_main, withMaps)
      ..setTemplateLibrary(const LibraryName(<String>['other']), without);
    Object hasMap(String library) => registry
        .functionsFor(LibraryName(<String>[library]))['hasWidget']!
        .implementation(<String, Object?>{'name': 'maps::Map'})!;
    expect(hasMap('main'), true);
    expect(hasMap('other'), false);
    expect(registry.functionsFor(_main).keys.toSet(), <String>{
      ...standardFunctions.keys,
      ...introspectionFunctionNames,
      ...mediaFunctions.keys,
    });
  });

  test('requirements print and compare by kind, name and argument', () {
    expect(
      const WidgetRequirement('maps::Map', arg: 'zoom').toJson(),
      <String, Object?>{'widget': 'maps::Map', 'arg': 'zoom'},
    );
    expect(
      const FunctionRequirement('add'),
      isNot(const WidgetRequirement('add')),
    );
    expect(
      const ImportRequirement(_core),
      const ImportRequirement(LibraryName(<String>['core'])),
    );
  });
}
