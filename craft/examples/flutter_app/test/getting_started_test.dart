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

// Runs the pieces of craft/docs/getting-started.md in this app: its template
// and the agent's messages are read from the doc, and the Dart code it shows
// is the code below (the first test checks createProcessor; docs_test.dart
// checks the other snippets). getting_started_app_test.dart builds the whole app of
// the guide from the doc.

import 'dart:convert';
import 'dart:io';

import 'package:a2ui_core/a2ui_core.dart';
import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:a2ui_craft_building_blocks/a2ui_craft_building_blocks.dart';
import 'package:a2ui_craft_flutter/a2ui_craft_flutter.dart';
import 'package:a2ui_craft_renderer_flutter/a2ui_craft_renderer_flutter.dart';
import 'package:a2ui_flutter/a2ui_flutter.dart';
import 'package:a2ui_flutter/basic_catalog.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'support/snippets.dart';

const LibraryName greetings = LibraryName(<String>['greetings']);

MessageProcessor<ComponentImplementation> createProcessor(
  String greetingsSource,
) {
  final PrimitiveWidgetLibrary blocks = craftBuildingBlocks();
  final TemplateRegistry registry = TemplateRegistry()
    ..setPrimitiveLibrary(coreLibrary, blocks)
    ..setTemplateLibrary(greetings, parseLibraryFile(greetingsSource));

  final CatalogImplementation catalog = templateCatalog(
    id: 'https://example.com/greetings/catalog.json',
    registry: registry,
    library: greetings,
    primitives: <LibraryName, PrimitiveWidgetLibrary>{coreLibrary: blocks},
    functions: basicCatalog().functions.values.toList(),
    onError: (String componentId, Object error) =>
        debugPrint('Template $componentId failed: $error'),
  );

  return MessageProcessor<ComponentImplementation>(
    catalogs: <CatalogImplementation>[catalog, basicCatalog()],
  );
}

Widget greetingApp(MessageProcessor<ComponentImplementation> processor) =>
    MaterialApp(
      home: Scaffold(
        body: A2uiSurface(surface: processor.model.getSurface('greeting')!),
      ),
    );

Future<RemoteWidgetLibrary> loadLibrary(String asset) async => parseLibraryFile(
  await rootBundle.loadString(asset),
  sourceIdentifier: asset,
);

/// What the app sent to the agent.
final List<A2uiRendererAction> sentToAgent = <A2uiRendererAction>[];

void sendToAgent(A2uiRendererAction action) => sentToAgent.add(action);

Uint8List compileOnTheServer(String greetingsSource) {
  final Uint8List bytes = encodeLibraryBlob(parseLibraryFile(greetingsSource));
  return bytes;
}

void registerSource(TemplateRegistry registry, String source) {
  try {
    registry.setTemplateLibrary(
      greetings,
      parseLibraryFile(source, sourceIdentifier: 'greetings.craft'),
    );
  } on ParserException catch (e) {
    debugPrint('greetings.craft:${e.line}:${e.column}: ${e.message}');
  } on CraftLimitException catch (e) {
    debugPrint('greetings.craft is beyond the ${e.limit.name} limit');
  }
}

void registerDownload(TemplateRegistry registry, Uint8List bytes) {
  try {
    registry.setTemplateLibrary(
      greetings,
      decodeLibraryBlob(bytes, limits: registry.limits),
    );
  } on BlobFormatException catch (e) {
    debugPrint('Bad library blob: ${e.kind.name} at byte ${e.offset}');
  }
}

TemplateRegistry createRegistryForSlowDevices() {
  final TemplateRegistry registry = TemplateRegistry(
    limits: CraftLimits(maxSteps: 20000, maxNodes: 20000),
  );
  return registry;
}

TemplateRegistry createRegistryWithLessText() {
  final TemplateRegistry registry = TemplateRegistry(
    limits: CraftLimits(maxTextLength: 2000, maxTextUnits: 50000),
  );
  return registry;
}

const String _doc = '../../docs/getting-started.md';

/// Runs [body] and returns what it printed with [debugPrint].
List<String> _printed(void Function() body) {
  final List<String> printed = <String>[];
  final DebugPrintCallback original = debugPrint;
  debugPrint = (String? message, {int? wrapWidth}) => printed.add(message!);
  try {
    body();
  } finally {
    debugPrint = original;
  }
  return printed;
}

TemplateRegistry _registry() =>
    TemplateRegistry()..setPrimitiveLibrary(coreLibrary, craftBuildingBlocks());

void main() {
  final String greetingsSource = snippetWith(
    _doc,
    'craft',
    'export widget Greeting',
  ).code;
  final List<Map<String, Object?>> messages =
      (jsonDecode(snippetWith(_doc, 'json', 'createSurface').code)
              as List<Object?>)
          .cast<Map<String, Object?>>();

  setUp(sentToAgent.clear);

  test('createProcessor is the doc\'s', () {
    expect(
      containsLines(
        File('test/getting_started_test.dart').readAsStringSync(),
        snippetWith(
          _doc,
          'dart',
          'ComponentImplementation> createProcessor(',
        ).code,
      ),
      isTrue,
    );
  });

  testWidgets('the greeting renders, binds its field and waves to the agent', (
    WidgetTester tester,
  ) async {
    final MessageProcessor<ComponentImplementation> processor = createProcessor(
      greetingsSource,
    );
    addTearDown(processor.model.dispose);
    processor.processMessages(messages);
    processor.model.onAction.subscribe(sendToAgent);
    await tester.pumpWidget(greetingApp(processor));
    expect(find.text('Hello, Ada!'), findsOneWidget);
    expect(find.text('0 waves'), findsOneWidget);

    await tester.enterText(find.byType(TextField), 'Grace');
    await tester.pump();
    await tester.pump();
    final SurfaceModel<ComponentImplementation> surface = processor.model
        .getSurface('greeting')!;
    expect(surface.dataModel.get('/user/name'), 'Grace');
    expect(find.text('Hello, Grace!'), findsOneWidget);

    await tester.tap(find.text('Wave'));
    await tester.pump();
    await tester.tap(find.text('Wave'));
    await tester.pump();
    expect(find.text('2 waves'), findsOneWidget);
    expect(
      <Object?>[
        for (final A2uiRendererAction a in sentToAgent)
          <Object?>[a.name, a.sourceComponentId, a.context],
      ],
      <Object?>[
        for (int i = 0; i < 2; i++)
          <Object?>[
            'wave',
            'root',
            <String, Object?>{'to': 'Grace'},
          ],
      ],
    );
    expect(tester.takeException(), isNull);
  });

  test('the schema in the doc is the one the catalog derives', () {
    final TemplateRegistry registry = _registry()
      ..setTemplateLibrary(greetings, parseLibraryFile(greetingsSource));
    expect(
      templateCatalogSchemas(registry, greetings)['Greeting'],
      jsonDecode(snippetWith(_doc, 'json', '"allOf"').code),
    );
  });

  testWidgets('loadLibrary keeps source positions', (
    WidgetTester tester,
  ) async {
    final RemoteWidgetLibrary library = (await tester.runAsync(
      () => loadLibrary('assets/templates/ui.craft'),
    ))!;
    expect(library.widgets.first.name, 'Card');
    expect(
      library.widgets.first.root.source?.start.source,
      'assets/templates/ui.craft',
    );
  });

  test('compiled bytes register, and bad bytes are reported', () {
    final Uint8List bytes = compileOnTheServer(greetingsSource);
    final TemplateRegistry registry = _registry();
    expect(_printed(() => registerDownload(registry, bytes)), isEmpty);
    expect(registry.offeredComponents(greetings), <String>['Greeting']);

    expect(
      _printed(
        () => registerDownload(registry, Uint8List.sublistView(bytes, 0, 20)),
      ),
      <Matcher>[startsWith('Bad library blob: truncated at byte ')],
    );
    expect(registry.offeredComponents(greetings), <String>[
      'Greeting',
    ], reason: 'the previous version stays');
  });

  test('syntax errors and limits are reported when registering', () {
    expect(
      _printed(
        () => registerSource(
          _registry(),
          'import core;\n\nwidget A = Text(text: "a")\n',
        ),
      ).single,
      startsWith('greetings.craft:4:'),
    );

    final TemplateRegistry small = TemplateRegistry(
      limits: CraftLimits(maxDeclarations: 1),
    );
    expect(
      _printed(() => registerSource(small, 'widget A = B(); widget B = C();')),
      <String>['greetings.craft is beyond the maxDeclarations limit'],
    );
  });

  testWidgets('lower limits stop a large expansion with stepsExceeded', (
    WidgetTester tester,
  ) async {
    final TemplateRegistry registry = createRegistryForSlowDevices();
    final PrimitiveWidgetLibrary blocks = craftBuildingBlocks();
    const LibraryName lists = LibraryName(<String>['lists']);
    registry
      ..setPrimitiveLibrary(coreLibrary, blocks)
      ..setTemplateLibrary(
        lists,
        parseLibraryFile('''
          import core;
          export widget Names = Column(children: [...for n in args.names: Text(text: n)]);
        '''),
      );
    final List<Object> errors = <Object>[];
    final MessageProcessor<ComponentImplementation> processor =
        MessageProcessor<ComponentImplementation>(
          catalogs: <CatalogImplementation>[
            templateCatalog(
              id: 'lists',
              registry: registry,
              library: lists,
              primitives: <LibraryName, PrimitiveWidgetLibrary>{
                coreLibrary: blocks,
              },
              onError: (String id, Object error) => errors.add(error),
            ),
          ],
        );
    addTearDown(processor.model.dispose);
    processor.processMessages(<Map<String, Object?>>[
      <String, Object?>{
        'version': '1.0',
        'createSurface': <String, Object?>{
          'surfaceId': 'greeting',
          'catalogId': 'lists',
        },
      },
      <String, Object?>{
        'version': '1.0',
        'updateComponents': <String, Object?>{
          'surfaceId': 'greeting',
          'components': <Object?>[
            <String, Object?>{
              'id': 'root',
              'component': 'Names',
              // Numbers: their text doesn't count toward maxTextUnits, so
              // the steps run out first.
              'names': <int>[for (int i = 0; i < 10000; i++) i],
            },
          ],
        },
      },
    ]);
    await tester.pumpWidget(greetingApp(processor));
    expect(find.text('0'), findsNothing);
    expect(
      errors.map((Object e) => (e as ExpansionError).kind),
      <ExpansionErrorKind>[ExpansionErrorKind.stepsExceeded],
    );
  });

  test('the text limits a host sets stop long text', () {
    final TemplateRegistry registry = createRegistryWithLessText()
      ..setPrimitiveLibrary(coreLibrary, craftBuildingBlocks())
      ..setTemplateLibrary(
        greetings,
        parseLibraryFile('''
          import core;
          widget Names = Column(children: [...for n in data.names: Text(text: n)]);
        '''),
      );
    List<ExpansionErrorKind> expand(List<String> names) => <ExpansionErrorKind>[
      for (final ExpansionError e in CraftRuntime(
        registry,
        library: greetings,
        widget: 'Names',
        data: <String, Object?>{'names': names},
      ).expand().errors)
        e.kind,
    ];
    expect(expand(<String>['a' * 2000]), isEmpty);
    expect(expand(<String>['a' * 2001]), <ExpansionErrorKind>[
      ExpansionErrorKind.textTooLong,
    ]);
    expect(expand(List<String>.filled(25, 'a' * 2000)), isEmpty);
    expect(expand(List<String>.filled(26, 'a' * 2000)), <ExpansionErrorKind>[
      ExpansionErrorKind.textExceeded,
    ]);
  });
}
