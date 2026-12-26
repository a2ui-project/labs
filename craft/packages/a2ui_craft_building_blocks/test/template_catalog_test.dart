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

// Realistic templates built from the building blocks, rendered through the
// A2UI template catalog on a real surface: a flight card and a settings
// form, with data bindings, two-way bound controls and actions.

import 'package:a2ui_core/a2ui_core.dart';
import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:a2ui_craft_building_blocks/a2ui_craft_building_blocks.dart';
import 'package:a2ui_craft_flutter/a2ui_craft_flutter.dart';
import 'package:a2ui_craft_renderer_flutter/a2ui_craft_renderer_flutter.dart';
import 'package:a2ui_flutter/a2ui_flutter.dart';
import 'package:a2ui_flutter/basic_catalog.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

const String _catalogId = 'https://example.com/travel/catalog.json';
const LibraryName _travel = LibraryName(<String>['travel']);

const String _templates = '''
  import core;

  export widget FlightCard = Box(width: "fill", padding: 16, border: 1, cornerRadius: 12, clip: true, child: Column(gap: 8, crossAxisAlignment: "stretch", children: [
    Row(gap: 8, children: [
      Icon(name: "send", label: "Flight"),
      Text(text: args.flight, variant: "title", level: 3),
      Box(flex: 1),
      Text(text: args.price, weight: "bold"),
    ]),
    Text(text: concat(a: args.from, b: concat(a: " to ", b: args.to)), variant: "caption"),
    Divider(),
    Row(gap: 8, mainAxisAlignment: "end", children: [
      Button(variant: "text", child: Text(text: "Details"), onPressed: args.onDetails),
      Button(child: Text(text: "Book"), onPressed: args.onBook),
    ]),
  ]));

  export widget SettingsForm = ScrollView(child: Column(gap: 12, crossAxisAlignment: "stretch", children: [
    Text(text: "Settings", variant: "title", level: 2),
    TextInput(label: "Name", value: args.name, onChanged: args.setName),
    Switch(label: "Notifications", value: args.notify, onChanged: args.setNotify),
    Checkbox(label: "Newsletter", value: args.news, onChanged: args.setNews),
    Select(label: "Theme", value: args.theme, options: ["Light", "Dark"], onChanged: args.setTheme),
    Slider(label: "Volume", value: args.volume, min: 0, max: 10, steps: 10, onChanged: args.setVolume),
    DatePicker(label: "Birthday", value: args.birthday, onChanged: args.setBirthday),
    Button(child: Text(text: "Save"), onPressed: args.onSave),
  ]));
''';

class _Surface {
  _Surface() {
    final PrimitiveWidgetLibrary blocks = craftBuildingBlocks();
    registry
      ..setPrimitiveLibrary(coreLibrary, blocks)
      ..setTemplateLibrary(_travel, parseLibraryFile(_templates));
    catalog = templateCatalog(
      id: _catalogId,
      registry: registry,
      library: _travel,
      primitives: <LibraryName, PrimitiveWidgetLibrary>{coreLibrary: blocks},
      functions: basicCatalog().functions.values.toList(),
      onError: (String id, Object error) => templateErrors.add(error),
    );
    processor = MessageProcessor<ComponentImplementation>(
      catalogs: <CatalogImplementation>[catalog, basicCatalog()],
      validationConfig: ValidationConfig.strict,
    );
    processor.model.onAction.subscribe(actions.add);
    processor.model.onSurfaceCreated.subscribe(
      (SurfaceModel<ComponentImplementation> s) =>
          s.onError.subscribe(errors.add),
    );
  }

  final TemplateRegistry registry = TemplateRegistry();
  late final CatalogImplementation catalog;
  late final MessageProcessor<ComponentImplementation> processor;
  final List<A2uiRendererAction> actions = <A2uiRendererAction>[];
  final List<A2uiRendererError> errors = <A2uiRendererError>[];
  final List<Object> templateErrors = <Object>[];

  SurfaceModel<ComponentImplementation> get surface =>
      processor.model.getSurface('s')!;

  Object? data(String path) => surface.dataModel.get(path);

  void send(String kind, Map<String, Object?> body) =>
      processor.processMessages(<Map<String, Object?>>[
        <String, Object?>{
          'version': '1.0',
          kind: <String, Object?>{'surfaceId': 's', ...body},
        },
      ]);

  Future<void> pump(
    WidgetTester tester,
    List<Map<String, Object?>> components,
    Map<String, Object?> data,
  ) async {
    addTearDown(processor.model.dispose);
    send('createSurface', <String, Object?>{
      'catalogId': _catalogId,
      'dataModel': data,
    });
    send('updateComponents', <String, Object?>{'components': components});
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Align(
            alignment: Alignment.topLeft,
            child: SizedBox(
              width: 360,
              height: 800,
              child: A2uiSurface(surface: surface),
            ),
          ),
        ),
      ),
    );
  }
}

Map<String, Object?> _bind(String path) => <String, Object?>{'@path': path};

Map<String, Object?> _action(String name, Map<String, Object?> context) =>
    <String, Object?>{
      'event': <String, Object?>{'name': name, 'context': context},
    };

void main() {
  test('the catalog offers both templates with schemas from the blocks', () {
    final _Surface s = _Surface();
    expect(s.catalog.components.keys, <String>['FlightCard', 'SettingsForm']);
    final Map<String, Object?> schema = templateCatalogSchemas(
      s.registry,
      _travel,
    )['FlightCard']!;
    final Map<String, Object?> props =
        ((schema['allOf']! as List<Object?>).last!
                as Map<String, Object?>)['properties']!
            as Map<String, Object?>;
    expect(
      props.keys,
      unorderedEquals(<String>[
        'component',
        'flight',
        'price',
        'from',
        'to',
        'onDetails',
        'onBook',
      ]),
    );
    expect(props['onBook'], <String, Object?>{
      r'$ref': r'common_types.json#/$defs/Action',
    });
    expect(props['price'], <String, Object?>{
      r'$ref': r'common_types.json#/$defs/DynamicString',
    });
  });

  testWidgets('a flight card: bound text, layout and an action', (
    WidgetTester tester,
  ) async {
    final _Surface s = _Surface();
    await s.pump(
      tester,
      <Map<String, Object?>>[
        <String, Object?>{
          'id': 'root',
          'component': 'FlightCard',
          'flight': _bind('/flight/number'),
          'price': _bind('/flight/price'),
          'from': 'SFO',
          'to': 'JFK',
          'onBook': _action('book', <String, Object?>{
            'flight': _bind('/flight/number'),
          }),
        },
      ],
      <String, Object?>{
        'flight': <String, Object?>{'number': 'UA 523', 'price': r'$129'},
      },
    );
    expect(find.text('UA 523'), findsOneWidget);
    expect(find.text(r'$129'), findsOneWidget);
    expect(find.text('SFO to JFK'), findsOneWidget);

    // The card fills the 360 surface; padding 16 + border 1 inside it.
    final Rect title = tester.getRect(find.text('UA 523'));
    expect(title.left, 17 + 24 + 8);
    expect(title.top, 17);
    expect(tester.getRect(find.text(r'$129')).right, 360 - 17);
    final Rect book = tester.getRect(find.byType(FilledButton));
    expect(book.right, 360 - 17);
    expect(book.size, const Size(96, 40));
    expect(tester.getRect(find.byType(TextButton)).right, book.left - 8);

    expect(
      tester.widget<TextButton>(find.byType(TextButton)).onPressed,
      isNull,
      reason: 'no onDetails action',
    );
    await tester.tap(find.text('Book'));
    await tester.pump();
    expect(
      <Object?>[
        for (final A2uiRendererAction a in s.actions)
          <Object?>[a.name, a.sourceComponentId, a.context],
      ],
      <Object?>[
        <Object?>[
          'book',
          'root',
          <String, Object?>{'flight': 'UA 523'},
        ],
      ],
    );

    s.send('updateDataModel', <String, Object?>{
      'path': '/flight/price',
      'value': r'$99',
    });
    await tester.pump();
    await tester.pump();
    expect(find.text(r'$99'), findsOneWidget);
    expect(s.errors, isEmpty);
    expect(s.templateErrors, isEmpty);
  });

  testWidgets('a settings form: controls write to the data model', (
    WidgetTester tester,
  ) async {
    final _Surface s = _Surface();
    await s.pump(
      tester,
      <Map<String, Object?>>[
        <String, Object?>{
          'id': 'root',
          'component': 'SettingsForm',
          'name': _bind('/s/name'),
          'notify': _bind('/s/notify'),
          'news': _bind('/s/news'),
          'theme': _bind('/s/theme'),
          'volume': _bind('/s/volume'),
          'birthday': _bind('/s/birthday'),
          'onSave': _action('save', <String, Object?>{'settings': _bind('/s')}),
        },
      ],
      <String, Object?>{
        's': <String, Object?>{
          'name': 'Ada',
          'notify': false,
          'news': true,
          'theme': 'Light',
          'volume': 2,
          'birthday': '1990-12-10',
        },
      },
    );
    expect(find.text('Ada'), findsOneWidget);
    expect(tester.widget<Switch>(find.byType(Switch)).value, isFalse);
    expect(tester.widget<Checkbox>(find.byType(Checkbox)).value, isTrue);

    await tester.enterText(find.byType(TextField), 'Grace');
    await tester.pump();
    expect(s.data('/s/name'), 'Grace');

    await tester.tap(find.byType(Switch));
    await tester.pump();
    expect(s.data('/s/notify'), isTrue);
    await tester.pump();
    expect(tester.widget<Switch>(find.byType(Switch)).value, isTrue);

    await tester.tap(find.text('Newsletter'));
    await tester.pump();
    expect(s.data('/s/news'), isFalse, reason: 'tapping the label toggles');

    await tester.tapAt(tester.getCenter(find.byType(Slider)));
    await tester.pump();
    expect(s.data('/s/volume'), 5);

    await tester.tap(find.text('Light'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Dark').last);
    await tester.pumpAndSettle();
    expect(s.data('/s/theme'), 'Dark');

    await tester.tap(find.text('12/10/1990'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('24'));
    await tester.tap(find.text('OK'));
    await tester.pumpAndSettle();
    expect(s.data('/s/birthday'), '1990-12-24');
    expect(find.text('12/24/1990'), findsOneWidget);

    // Every field fills the form's width.
    for (final Type type in <Type>[TextField, Slider]) {
      expect(tester.getSize(find.byType(type)).width, 360, reason: '$type');
    }

    await tester.tap(find.text('Save'));
    await tester.pump();
    expect(s.actions.single.name, 'save');
    expect(s.actions.single.context, <String, Object?>{
      'settings': <String, Object?>{
        'name': 'Grace',
        'notify': true,
        'news': false,
        'theme': 'Dark',
        'volume': 5,
        'birthday': '1990-12-24',
      },
    });
    expect(s.errors, isEmpty);
    expect(s.templateErrors, isEmpty);
  });

  testWidgets('unbound controls are disabled', (WidgetTester tester) async {
    final _Surface s = _Surface();
    await s.pump(tester, <Map<String, Object?>>[
      <String, Object?>{
        'id': 'root',
        'component': 'SettingsForm',
        'name': 'Fixed',
        'notify': true,
      },
    ], <String, Object?>{});
    expect(tester.widget<TextField>(find.byType(TextField)).enabled, isFalse);
    expect(tester.widget<Switch>(find.byType(Switch)).onChanged, isNull);
    expect(
      tester.widget<FilledButton>(find.byType(FilledButton)).onPressed,
      isNull,
    );
    expect(s.errors, isEmpty);
  });
}
