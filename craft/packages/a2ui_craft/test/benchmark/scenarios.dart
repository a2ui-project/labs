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

// The scenarios that the expansion benchmarks time: a list of n rows of
// which one changes (or all do), the same list built lazily, a form of n
// fields that gets one keystroke, and a chain of n templates whose
// innermost one changes.

import 'package:a2ui_craft/a2ui_craft.dart';

/// One scenario at one size: a runtime and the update to time.
class Scenario {
  Scenario._(this.runtime, this._update, {this.render})
    : _last = runtime.expand();

  final CraftRuntime runtime;

  /// Changes the runtime's input, given the last expansion.
  final void Function(int round, Expansion last) _update;

  /// What a view does with an expansion besides rendering its nodes, such
  /// as expanding the visible outputs of builders.
  final void Function(Expansion expansion)? render;
  Expansion _last;
  int _round = 0;

  /// Applies the next update and expands the root once, as a view does.
  Expansion update() {
    _update(_round++, _last);
    _last = runtime.expand();
    render?.call(_last);
    return _last;
  }
}

/// A scenario of a given size, with or without reuse.
typedef ScenarioBuilder = Scenario Function(int size, {bool incremental});

const LibraryName _main = LibraryName(<String>['main']);
const LibraryName _core = LibraryName(<String>['core']);

CraftRuntime _runtime(
  String source, {
  required bool incremental,
  Object? data,
  CraftLimits? limits,
}) {
  final TemplateRegistry registry = TemplateRegistry(limits: limits)
    ..setPrimitiveLibrary(_core, _Core())
    ..setTemplateLibrary(_main, parseLibraryFile(source));
  return CraftRuntime(
    registry,
    library: _main,
    widget: 'root',
    data: data,
    incremental: incremental,
  );
}

/// A list of [rows] messages, each a template; each update changes the
/// subject of the middle one.
Scenario listScenario(int rows, {bool incremental = true}) {
  const String source = '''
import core;
widget root = Column(children: [
  Text(text: "Inbox"),
  ...for m in data.messages: Message(item: m, onOpen: event "open" { id: m.id }),
]);
widget Message = Row(children: [
  Text(text: args.item.from),
  Column(children: [Text(text: args.item.subject), Text(text: args.item.preview)]),
  Button(onPressed: args.onOpen, child: Text(text: "Open")),
]);
''';
  Map<String, Object?> message(int i, String subject) => <String, Object?>{
    'id': i,
    'from': 'sender $i',
    'subject': subject,
    'preview': 'The first line of message $i',
  };
  final List<Object?> messages = <Object?>[
    for (int i = 0; i < rows; i += 1) message(i, 'Subject $i'),
  ];
  final CraftRuntime runtime = _runtime(
    source,
    incremental: incremental,
    data: <String, Object?>{'messages': messages},
  );
  return Scenario._(runtime, (int round, Expansion last) {
    messages[rows ~/ 2] = message(rows ~/ 2, 'Edited $round');
    runtime.data = <String, Object?>{'messages': messages};
  });
}

/// A lazy list of [rows] messages, each a template expanded as a builder's
/// output, of which a view shows the first 20; each update changes the
/// subject of a visible one. Builder outputs are expanded again on every
/// update.
Scenario lazyListScenario(int rows, {bool incremental = true}) {
  const String source = '''
import core;
widget root = Column(children: [Text(text: "Inbox"), Inbox(messages: data.messages)]);
widget Inbox = List(count: length(value: args.messages), item: (i) => Message(item: i.message));
widget Message = Row(children: [
  Text(text: args.item.from),
  Column(children: [Text(text: args.item.subject), Text(text: args.item.preview)]),
]);
''';
  Map<String, Object?> message(int i, String subject) => <String, Object?>{
    'id': i,
    'from': 'sender $i',
    'subject': subject,
    'preview': 'The first line of message $i',
  };
  final List<Object?> messages = <Object?>[
    for (int i = 0; i < rows; i += 1) message(i, 'Subject $i'),
  ];
  final CraftRuntime runtime = _runtime(
    source,
    incremental: incremental,
    data: <String, Object?>{'messages': messages},
  );
  return Scenario._(
    runtime,
    (int round, Expansion last) {
      messages[5] = message(5, 'Edited $round');
      runtime.data = <String, Object?>{'messages': messages};
    },
    render: (Expansion expansion) {
      final WidgetNode column = expansion.root as WidgetNode;
      final WidgetNode list =
          (column.arguments['children']! as List<Object>)[1] as WidgetNode;
      final BuilderNode item = list.arguments['item']! as BuilderNode;
      for (int i = 0; i < 20; i += 1) {
        runtime.expandBuilder(item, i, <String, Object?>{
          'message': messages[i],
        });
      }
    },
  );
}

/// A list of [rows] messages of which every update changes all: the worst
/// case for reuse, which then only adds work.
Scenario churnScenario(int rows, {bool incremental = true}) {
  final Scenario list = listScenario(rows, incremental: incremental);
  return Scenario._(list.runtime, (int round, Expansion last) {
    list.runtime.data = <String, Object?>{
      'messages': <Object?>[
        for (int i = 0; i < rows; i += 1)
          <String, Object?>{
            'id': i,
            'from': 'sender $i',
            'subject': 'Subject $i, round $round',
            'preview': 'The first line of message $i',
          },
      ],
    };
  });
}

/// A form of [fields] text fields bound to the root's state; each update
/// types one character into the middle field (fires its handler).
Scenario formScenario(int fields, {bool incremental = true}) {
  final String source =
      '''
import core;
widget root { ${<String>[for (int i = 0; i < fields; i += 1) 'f$i: ""'].join(', ')} } = Column(children: [
${<String>[for (int i = 0; i < fields; i += 1) '  Field(label: "Field $i", value: state.f$i, onChanged: set state.f$i = event.value),'].join('\n')}
]);
widget Field = Column(children: [
  Text(text: args.label),
  TextInput(value: args.value, onChanged: args.onChanged),
  ...if equals(a: args.value, b: ""): Text(text: "Required"),
]);
''';
  final CraftRuntime runtime = _runtime(source, incremental: incremental);
  return Scenario._(runtime, (int round, Expansion last) {
    final WidgetNode column = last.root as WidgetNode;
    final WidgetNode field =
        (column.arguments['children']! as List<Object>)[fields ~/ 2]
            as WidgetNode;
    final WidgetNode input =
        (field.arguments['children']! as List<Object>)[1] as WidgetNode;
    runtime.fire(input.arguments['onChanged']!, <String, Object?>{
      'value': 'a' * (round % 20 + 1),
    });
  });
}

/// A chain of [depth] templates, each with a header of its own and the next
/// one as its body, the innermost showing a value of the data; each update
/// changes that value.
Scenario chainScenario(int depth, {bool incremental = true}) {
  final StringBuffer source = StringBuffer('import core;\n')
    ..writeln('widget root = L0();');
  for (int i = 0; i < depth; i += 1) {
    final String body = i == depth - 1
        ? 'Text(text: data.leaf)'
        : 'L${i + 1}()';
    source.writeln(
      'widget L$i = Column(children: [Header(title: "Level $i"), $body]);',
    );
  }
  source.writeln(
    'widget Header = Row(children: [Text(text: args.title), '
    'Text(text: concat(a: args.title, b: " details")), Box()]);',
  );
  final CraftRuntime runtime = _runtime(
    source.toString(),
    incremental: incremental,
    data: <String, Object?>{'leaf': 'start'},
    limits: CraftLimits(maxDepth: CraftLimits.maxDepthCeiling),
  );
  return Scenario._(runtime, (int round, Expansion last) {
    runtime.data = <String, Object?>{'leaf': 'value $round'};
  });
}

class _Core extends PrimitiveLibrary {
  @override
  Iterable<String> get widgetNames => widgetMeta.keys;

  @override
  final Map<String, Map<String, Object?>> widgetMeta =
      <String, Map<String, Object?>>{
        for (final String name in <String>[
          'Column',
          'Row',
          'Text',
          'TextInput',
          'Button',
          'Box',
          'List',
        ])
          name: const <String, Object?>{},
      };
}
