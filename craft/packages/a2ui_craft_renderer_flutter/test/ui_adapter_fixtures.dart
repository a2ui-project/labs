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

// What the tests of the `ui` adapter share: the example files, a stand-in for
// the core building blocks and a stand-in for a host's Foundation components.

import 'dart:io';

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:a2ui_craft_flutter/a2ui_craft_flutter.dart';
import 'package:material_ui/material_ui.dart';

/// The source of the file [file] of craft/examples/ui_adapter.
String example(String file) =>
    File('../../examples/ui_adapter/$file').readAsStringSync();

/// The library names of the example files.
const LibraryName uiLibrary = LibraryName(<String>['ui']);
const LibraryName eoscLibrary = LibraryName(<String>['eosc']);
const LibraryName foundationLibrary = LibraryName(<String>['foundation']);

String? argString(PrimitiveArguments args, String name) => switch (args[name]) {
  Missing() => null,
  final Object value => '$value',
};

/// A stand-in for the core building blocks, with their names and argument
/// kinds, rendered with plain widgets.
final PrimitiveWidgetLibrary core = PrimitiveWidgetLibrary(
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
          Text(argString(args, 'text') ?? ''),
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
      (BuildContext context, PrimitiveArguments args) => Field(
        label: argString(args, 'label'),
        value: argString(args, 'value') ?? '',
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
final PrimitiveWidgetLibrary foundationWidgets = PrimitiveWidgetLibrary(
  <String, PrimitiveWidget>{
    'Card': PrimitiveWidget(
      (BuildContext context, PrimitiveArguments args) => Card(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              if (argString(args, 'title') case final String title)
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
        final Widget label = Text(argString(args, 'label') ?? '');
        return switch (argString(args, 'variant')) {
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
      (BuildContext context, PrimitiveArguments args) => Field(
        label: argString(args, 'label'),
        helper: argString(args, 'helperText'),
        value: argString(args, 'value') ?? '',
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
        argString(args, 'text') ?? '',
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
class Field extends StatefulWidget {
  /// Creates a field.
  const Field({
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
  State<Field> createState() => FieldState();
}

class FieldState extends State<Field> {
  late final TextEditingController _controller = TextEditingController(
    text: widget.value,
  );

  @override
  void didUpdateWidget(Field oldWidget) {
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
