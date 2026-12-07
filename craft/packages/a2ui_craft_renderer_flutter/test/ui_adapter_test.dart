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

// The `ui` adapter of craft/examples/ui_adapter: templates can use the adapter
// or the core primitives directly. What `ui` points at changes how the
// adapter parts of a sample render, and nothing else, with the sample text
// unchanged.

import 'dart:io';

import 'package:a2ui_core/a2ui_core.dart';
import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:a2ui_craft_flutter/a2ui_craft_flutter.dart';
import 'package:a2ui_craft_renderer_flutter/a2ui_craft_renderer_flutter.dart';
import 'package:a2ui_flutter/a2ui_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

String _example(String file) =>
    File('../../examples/ui_adapter/$file').readAsStringSync();

const String _catalogId = 'https://example.com/login/catalog.json';
const LibraryName _ui = LibraryName(<String>['ui']);
const LibraryName _eosc = LibraryName(<String>['eosc']);
const LibraryName _foundation = LibraryName(<String>['foundation']);

String? _string(PrimitiveArguments args, String name) => switch (args[name]) {
  Missing() => null,
  final Object value => '$value',
};

/// A stand-in for the core building blocks, with their names and argument
/// kinds, rendered with plain widgets.
final PrimitiveWidgetLibrary _core = PrimitiveWidgetLibrary(
  <String, PrimitiveWidget>{
    'Box': PrimitiveWidget(
      (BuildContext context, PrimitiveArguments args) => DecoratedBox(
        decoration: BoxDecoration(
          border: args.value<num>('border') == null
              ? null
              : Border.all(color: const Color(0xFF888888)),
        ),
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: args.child('child'),
        ),
      ),
      meta: const <String, Object?>{
        'args': <String, Object?>{
          'child': 'widget',
          'color': 'string',
          'border': 'value',
          'cornerRadius': 'number',
          'opacity': 'number',
          'padding': 'value',
        },
      },
    ),
    for (final (String name, Axis axis) in <(String, Axis)>[
      ('Column', Axis.vertical),
      ('Row', Axis.horizontal),
    ])
      name: PrimitiveWidget(
        (BuildContext context, PrimitiveArguments args) => Flex(
          direction: axis,
          mainAxisSize: MainAxisSize.min,
          children: args.children('children'),
        ),
        meta: const <String, Object?>{
          'args': <String, Object?>{
            'children': 'widgets',
            'gap': 'number',
            'mainAxisAlignment': 'string',
            'crossAxisAlignment': 'string',
          },
        },
      ),
    'Text': PrimitiveWidget(
      (BuildContext context, PrimitiveArguments args) =>
          Text(_string(args, 'text') ?? ''),
      meta: const <String, Object?>{
        'args': <String, Object?>{
          'text': 'string',
          'variant': 'string',
          'color': 'string',
        },
      },
    ),
    'Button': PrimitiveWidget(
      (BuildContext context, PrimitiveArguments args) => GestureDetector(
        onTap: args.handler('onPressed'),
        child: args.child('child'),
      ),
      meta: const <String, Object?>{
        'args': <String, Object?>{
          'child': 'widget',
          'onPressed': 'handler',
          'variant': 'string',
          'label': 'string',
        },
      },
    ),
    'TextInput': PrimitiveWidget(
      (BuildContext context, PrimitiveArguments args) => _Field(
        label: _string(args, 'label'),
        value: _string(args, 'value') ?? '',
        onChanged: args.valueHandler('onChanged'),
      ),
      meta: const <String, Object?>{
        'args': <String, Object?>{
          'value': 'string',
          'onChanged': 'handler',
          'label': 'string',
          'placeholder': 'string',
          'type': 'string',
          'maxLength': 'number',
          'invalid': 'boolean',
        },
      },
    ),
  },
);

/// A host's own components with the Foundation Catalog v0.2 interface,
/// rendered with Material widgets.
final PrimitiveWidgetLibrary _foundationWidgets = PrimitiveWidgetLibrary(
  <String, PrimitiveWidget>{
    'Card': PrimitiveWidget(
      (BuildContext context, PrimitiveArguments args) => Card(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              if (_string(args, 'title') case final String title)
                ListTile(title: Text(title)),
              ...args.children('children'),
            ],
          ),
        ),
      ),
      meta: const <String, Object?>{
        'args': <String, Object?>{
          'title': 'string',
          'subtitle': 'string',
          'variant': 'string',
          'disabled': 'boolean',
          'children': 'widgets',
        },
      },
    ),
    'Button': PrimitiveWidget(
      (BuildContext context, PrimitiveArguments args) {
        final VoidCallback? onPressed = args.value<bool>('disabled') == true
            ? null
            : args.handler('action');
        final Widget label = Text(_string(args, 'label') ?? '');
        return switch (_string(args, 'variant')) {
          'ghost' => TextButton(onPressed: onPressed, child: label),
          'outline' => OutlinedButton(onPressed: onPressed, child: label),
          _ => FilledButton(onPressed: onPressed, child: label),
        };
      },
      meta: const <String, Object?>{
        'args': <String, Object?>{
          'label': 'string',
          'variant': 'string',
          'disabled': 'boolean',
          'action': 'handler',
        },
      },
    ),
    'TextField': PrimitiveWidget(
      (BuildContext context, PrimitiveArguments args) => _Field(
        label: _string(args, 'label'),
        helper: _string(args, 'helperText'),
        value: _string(args, 'value') ?? '',
        onChanged: args.valueHandler('setValue'),
      ),
      meta: const <String, Object?>{
        'args': <String, Object?>{
          'label': 'string',
          'value': 'string',
          'setValue': 'handler',
          'placeholder': 'string',
          'type': 'string',
          'maxLength': 'number',
          'helperText': 'string',
          'errorText': 'string',
          'disabled': 'boolean',
          'action': 'handler',
        },
      },
    ),
    'Text': PrimitiveWidget(
      (BuildContext context, PrimitiveArguments args) => Text(
        _string(args, 'text') ?? '',
        style: Theme.of(context).textTheme.bodySmall,
      ),
      meta: const <String, Object?>{
        'args': <String, Object?>{
          'text': 'string',
          'textStyle': 'string',
          'textColor': 'string',
        },
      },
    ),
    for (final (String name, Axis axis) in <(String, Axis)>[
      ('Column', Axis.vertical),
      ('Row', Axis.horizontal),
    ])
      name: PrimitiveWidget(
        (BuildContext context, PrimitiveArguments args) => switch (axis) {
          Axis.vertical => Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            spacing: 8,
            children: args.children('children'),
          ),
          Axis.horizontal => Wrap(
            spacing: 8,
            children: args.children('children'),
          ),
        },
        meta: const <String, Object?>{
          'args': <String, Object?>{
            'children': 'widgets',
            'gap': 'number',
            'justify': 'string',
            'align': 'string',
          },
        },
      ),
  },
);

/// A text field that shows its value and reports edits.
class _Field extends StatefulWidget {
  const _Field({
    required this.label,
    required this.value,
    required this.onChanged,
    this.helper,
  });

  final String? label;
  final String? helper;
  final String value;
  final ValueChanged<Object?>? onChanged;

  @override
  State<_Field> createState() => _FieldState();
}

class _FieldState extends State<_Field> {
  late final TextEditingController _controller = TextEditingController(
    text: widget.value,
  );

  @override
  void didUpdateWidget(_Field oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (_controller.text != widget.value) _controller.text = widget.value;
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => TextField(
    controller: _controller,
    decoration: InputDecoration(
      labelText: widget.label,
      helperText: widget.helper,
    ),
    enabled: widget.onChanged != null,
    onChanged: widget.onChanged,
  );
}

/// A sample of craft/examples/ui_adapter: its file, its component and the
/// properties an agent gives it.
typedef _Sample = ({
  String file,
  String component,
  Map<String, Object?> props,
  Map<String, Object?> data,
});

Map<String, Object?> _action(String name) => <String, Object?>{
  'event': <String, Object?>{'name': name},
};

final _Sample _uiOnly = (
  file: 'login_card.craft',
  component: 'LoginCard',
  props: <String, Object?>{
    'subtitle': 'Use your work account',
    'notice': 'Two-step verification is on',
    'email': <String, Object?>{'@path': '/email'},
    'password': <String, Object?>{'@path': '/password'},
    'onSignIn': _action('signIn'),
    'onForgot': _action('forgot'),
  },
  data: <String, Object?>{'email': '', 'password': ''},
);

final _Sample _coreOnly = (
  file: 'promo_strip.craft',
  component: 'PromoStrip',
  props: <String, Object?>{
    'message': 'Free shipping this week',
    'onDismiss': _action('dismiss'),
  },
  data: const <String, Object?>{},
);

final _Sample _mixed = (
  file: 'order_summary.craft',
  component: 'OrderSummary',
  props: <String, Object?>{
    'total': r'$42.00',
    'onCheckout': _action('checkout'),
  },
  data: const <String, Object?>{},
);

const LibraryName _sampleLibrary = LibraryName(<String>['sample']);

/// [sample] on an A2UI surface, with `ui` registered from the example file
/// [uiFile].
class _Harness {
  _Harness(this.sample, String uiFile) {
    registry
      ..setPrimitiveLibrary(coreLibrary, _core)
      ..setPrimitiveLibrary(_foundation, _foundationWidgets)
      ..setTemplateLibrary(_eosc, parseLibraryFile(_example('eosc.craft')))
      ..setTemplateLibrary(_ui, parseLibraryFile(_example(uiFile)))
      ..setTemplateLibrary(_sampleLibrary, parseLibraryFile(source));
    processor = MessageProcessor<ComponentImplementation>(
      catalogs: <CatalogImplementation>[
        templateCatalog(
          id: _catalogId,
          registry: registry,
          library: _sampleLibrary,
          primitives: <LibraryName, PrimitiveWidgetLibrary>{
            coreLibrary: _core,
            _foundation: _foundationWidgets,
          },
          onError: (String id, Object error) => templateErrors.add(error),
        ),
      ],
      validationConfig: ValidationConfig.strict,
    );
    processor.model.onAction.subscribe(
      (A2uiRendererAction a) => actions.add(a.name),
    );
  }

  final _Sample sample;
  late final String source = _example(sample.file);
  final TemplateRegistry registry = TemplateRegistry();
  late final MessageProcessor<ComponentImplementation> processor;
  final List<String> actions = <String>[];
  final List<Object> templateErrors = <Object>[];

  SurfaceModel<ComponentImplementation> get surface =>
      processor.model.getSurface('s')!;

  Map<String, Object?> get schema =>
      templateCatalogSchemas(registry, _sampleLibrary)[sample.component]!;

  void _send(String kind, Map<String, Object?> body) =>
      processor.processMessages(<Map<String, Object?>>[
        <String, Object?>{
          'version': '1.0',
          kind: <String, Object?>{'surfaceId': 's', ...body},
        },
      ]);

  Future<void> pump(WidgetTester tester) async {
    addTearDown(processor.model.dispose);
    _send('createSurface', <String, Object?>{
      'catalogId': _catalogId,
      'dataModel': sample.data,
    });
    _send('updateComponents', <String, Object?>{
      'components': <Object?>[
        <String, Object?>{
          'id': 'root',
          'component': sample.component,
          ...sample.props,
        },
      ],
    });
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(child: A2uiSurface(surface: surface)),
        ),
      ),
    );
    expect(templateErrors, isEmpty);
  }
}

/// The widget types under the first match of [finder], in tree order: what
/// rendered, without the values.
List<Type> _shape(WidgetTester tester, Finder finder) => <Type>[
  for (final Widget w in tester.widgetList(
    find.descendant(
      of: finder.first,
      matching: find.byWidgetPredicate((_) => true),
    ),
  ))
    w.runtimeType,
];

/// The core Row of the mixed sample.
Finder get _totalLine => find.ancestor(
  of: find.text('Total'),
  matching: find.byWidgetPredicate((Widget w) => w is Flex),
);

void main() {
  const String toEosc = 'ui.craft';
  const String toFoundation = 'ui_foundation.craft';

  group('the ui-only sample', () {
    for (final (String uiFile, bool host) in <(String, bool)>[
      (toEosc, false),
      (toFoundation, true),
    ]) {
      testWidgets('renders and works with ui from $uiFile', (
        WidgetTester tester,
      ) async {
        final _Harness h = _Harness(_uiOnly, uiFile);
        await h.pump(tester);
        for (final String text in <String>[
          'Welcome back',
          'Email',
          'Password',
          'At least 8 characters',
          'Two-step verification is on',
          'Forgot password',
          'Sign in',
        ]) {
          expect(find.text(text), findsOneWidget, reason: text);
        }
        expect(find.byType(Card), host ? findsOneWidget : findsNothing);
        expect(find.byType(FilledButton), host ? findsOneWidget : findsNothing);
        expect(find.byType(TextButton), host ? findsOneWidget : findsNothing);

        await tester.enterText(find.byType(TextField).first, 'ada@example.com');
        await tester.pump();
        expect(h.surface.dataModel.get('/email'), 'ada@example.com');
        await tester.tap(find.text('Sign in'));
        await tester.tap(find.text('Forgot password'));
        await tester.pump();
        expect(h.actions, <String>['signIn', 'forgot']);
        expect(h.templateErrors, isEmpty);
      });
    }
  });

  testWidgets('the core-only sample renders the same with either ui', (
    WidgetTester tester,
  ) async {
    final List<List<Type>> shapes = <List<Type>>[];
    for (final String uiFile in <String>[toEosc, toFoundation]) {
      final _Harness h = _Harness(_coreOnly, uiFile);
      await h.pump(tester);
      expect(find.text('Free shipping this week'), findsOneWidget);
      shapes.add(_shape(tester, find.byType(A2uiSurface)));
      await tester.tap(find.text('Dismiss'));
      expect(h.actions, <String>['dismiss']);
    }
    expect(shapes.last, shapes.first);
  });

  testWidgets('in the mixed sample only the ui parts change', (
    WidgetTester tester,
  ) async {
    final _Harness h = _Harness(_mixed, toEosc);
    await h.pump(tester);
    final List<Type> totalLine = _shape(tester, _totalLine);
    expect(find.byType(Card), findsNothing);
    expect(find.byType(FilledButton), findsNothing);

    // Registering ui again re-renders the surface on screen.
    h.registry.setTemplateLibrary(
      _ui,
      parseLibraryFile(_example(toFoundation)),
    );
    await tester.pump();
    expect(find.byType(Card), findsOneWidget);
    expect(find.byType(FilledButton), findsOneWidget);
    expect(_shape(tester, _totalLine), totalLine);
    expect(find.text(r'$42.00'), findsOneWidget);
    await tester.tap(find.text('Check out'));
    expect(h.actions, <String>['checkout']);
    expect(h.templateErrors, isEmpty);
  });

  test('the agent sees the same schemas with either ui', () {
    for (final _Sample sample in <_Sample>[_uiOnly, _coreOnly, _mixed]) {
      expect(
        _Harness(sample, toFoundation).schema,
        _Harness(sample, toEosc).schema,
        reason: sample.component,
      );
    }
  });

  test("ui's derived schemas have EOSC's property names", () {
    final Map<String, Map<String, String>>
    properties = <String, Map<String, String>>{
      for (final MapEntry<String, TemplateInterface> c in templateInterfaces(
        _Harness(_uiOnly, toEosc).registry,
        _ui,
      ).entries)
        c.key: <String, String>{
          for (final MapEntry<String, ArgKind> p in c.value.properties.entries)
            p.key: p.value.commonType,
        },
    };
    // A property read only as a switch input or by orElse is a DynamicValue:
    // the derived schema has no enums, booleans or defaults.
    const String s = 'DynamicString';
    const String v = 'DynamicValue';
    const String n = 'DynamicNumber';
    const Map<String, String> layout = <String, String>{
      'gap': n,
      'mainAxisAlignment': s,
      'crossAxisAlignment': s,
      'children': 'ChildList',
    };
    expect(properties, <String, Map<String, String>>{
      'Card': <String, String>{
        'title': s,
        'subtitle': s,
        'variant': v,
        'color': v,
        'radius': v,
        'disabled': v,
        'children': 'ChildList',
      },
      'TextField': <String, String>{
        'label': s,
        'value': s,
        'placeholder': s,
        'type': s,
        'obscure': v,
        'maxLength': n,
        'helperText': s,
        'errorText': s,
        'disabled': v,
        'action': 'Action',
      },
      'Button': <String, String>{
        'labelText': s,
        'configuration': v,
        'disabled': v,
        'action': 'Action',
      },
      'Text': <String, String>{'text': s, 'variant': s, 'color': s},
      'Row': layout,
      'Column': layout,
    });
  });
}
