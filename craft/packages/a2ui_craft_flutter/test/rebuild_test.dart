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

// CraftView builds again only the primitives of the template instances that
// an update changed: nodes that the expansion reuses keep their widgets.

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:a2ui_craft_flutter/a2ui_craft_flutter.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

const LibraryName _main = LibraryName(<String>['main']);

/// The primitives built since the last [_Counting.reset], by name.
class _Counting {
  final Map<String, int> builds = <String, int>{};

  void reset() => builds.clear();

  PrimitiveWidget _counted(String name, PrimitiveWidgetBuilder builder) =>
      PrimitiveWidget((BuildContext context, PrimitiveArguments args) {
        builds[name] = (builds[name] ?? 0) + 1;
        return builder(context, args);
      });

  late final PrimitiveWidgetLibrary library =
      PrimitiveWidgetLibrary(<String, PrimitiveWidget>{
        'Column': _counted(
          'Column',
          (BuildContext context, PrimitiveArguments args) =>
              Wrap(children: args.children('children')),
        ),
        'Text': _counted(
          'Text',
          (BuildContext context, PrimitiveArguments args) =>
              Text('${args['text']}'),
        ),
        'Field': _counted(
          'Field',
          (BuildContext context, PrimitiveArguments args) =>
              Text('${args['value']}'),
        ),
      });
}

Widget _view(CraftRuntime runtime, _Counting counting) => Directionality(
  textDirection: TextDirection.ltr,
  child: CraftView(
    runtime: runtime,
    libraries: <LibraryName, PrimitiveWidgetLibrary>{
      coreLibrary: counting.library,
    },
    media: MediaSource.host,
  ),
);

CraftRuntime _runtime(_Counting counting, String source, {Object? data}) =>
    CraftRuntime(
      TemplateRegistry()
        ..setPrimitiveLibrary(coreLibrary, counting.library)
        ..setTemplateLibrary(_main, parseLibraryFile(source)),
      library: _main,
      widget: 'root',
      data: data,
    );

Map<String, Object?> _rows(int count, {int? edited}) => <String, Object?>{
  'rows': <Object?>[
    for (int i = 0; i < count; i += 1) i == edited ? 'edited' : 'row $i',
  ],
};

void main() {
  testWidgets('a changed row rebuilds that row and the list', (
    WidgetTester tester,
  ) async {
    final _Counting counting = _Counting();
    final CraftRuntime runtime = _runtime(counting, '''
      import core;
      widget root = Column(children: [...for r in data.rows: Row(label: r)]);
      widget Row = Column(children: [Text(text: args.label), Text(text: "details")]);
    ''', data: _rows(50));
    await tester.pumpWidget(_view(runtime, counting));
    expect(counting.builds, <String, int>{'Column': 51, 'Text': 100});
    counting.reset();
    runtime.data = _rows(50, edited: 7);
    await tester.pump();
    expect(find.text('edited'), findsOneWidget);
    expect(counting.builds, <String, int>{'Column': 2, 'Text': 2});
  });

  testWidgets('a keystroke rebuilds the field typed into', (
    WidgetTester tester,
  ) async {
    final _Counting counting = _Counting();
    final CraftRuntime runtime = _runtime(counting, '''
      import core;
      widget root { a: "", b: "", c: "" } = Column(children: [
        Input(label: "A", value: state.a, onChanged: set state.a = event.value),
        Input(label: "B", value: state.b, onChanged: set state.b = event.value),
        Input(label: "C", value: state.c, onChanged: set state.c = event.value),
      ]);
      widget Input = Column(children: [Text(text: args.label), Field(value: args.value, onChanged: args.onChanged)]);
    ''');
    await tester.pumpWidget(_view(runtime, counting));
    counting.reset();
    final WidgetNode input =
        ((runtime.expand().root as WidgetNode).arguments['children']!
                as List<Object>)[1]
            as WidgetNode;
    final WidgetNode field =
        (input.arguments['children']! as List<Object>)[1] as WidgetNode;
    runtime.fire(field.arguments['onChanged']!, <String, Object?>{
      'value': 'typed',
    });
    await tester.pump();
    expect(find.text('typed'), findsOneWidget);
    expect(counting.builds, <String, int>{'Column': 2, 'Text': 1, 'Field': 1});
  });

  testWidgets('a host that rebuilds keeps the reuse, and host widgets follow', (
    WidgetTester tester,
  ) async {
    final _Counting counting = _Counting();
    final CraftRuntime runtime = _runtime(counting, '''
      import core;
      widget root = Column(children: [Slot(w: args.w), ...for r in data.rows: Row(label: r)]);
      widget Slot = Column(children: [args.w]);
      widget Row = Column(children: [Text(text: args.label)]);
    ''', data: _rows(20))..args = <String, Object?>{'w': const HostWidget('w')};
    String hosted = 'first';
    late StateSetter rebuild;
    await tester.pumpWidget(
      Directionality(
        textDirection: TextDirection.ltr,
        child: StatefulBuilder(
          builder: (BuildContext context, StateSetter setState) {
            rebuild = setState;
            return CraftView(
              runtime: runtime,
              libraries: <LibraryName, PrimitiveWidgetLibrary>{
                coreLibrary: counting.library,
              },
              media: MediaSource.host,
              // A new closure at each build, as hosts often write it.
              hostWidgetBuilder: (BuildContext context, HostWidgetNode node) =>
                  Text(hosted),
            );
          },
        ),
      ),
    );
    counting.reset();
    rebuild(() => hosted = 'second');
    runtime.data = _rows(20, edited: 3);
    await tester.pump();
    expect(find.text('edited'), findsOneWidget);
    expect(find.text('second'), findsOneWidget, reason: 'in a reused Slot');
    expect(counting.builds, <String, int>{'Column': 2, 'Text': 1});
  });

  testWidgets('a rendering error of a node reused in the same frame is '
      'reported', (WidgetTester tester) async {
    // The first frame expands for the window (800 wide, medium), then for
    // the view's space (300, compact), which reuses T.
    final _Counting counting = _Counting();
    final List<Object> errors = <Object>[];
    final CraftRuntime runtime = CraftRuntime(
      TemplateRegistry()
        ..setPrimitiveLibrary(coreLibrary, _WithMissing(counting.library))
        ..setTemplateLibrary(
          _main,
          parseLibraryFile('''
            import core;
            widget root = Column(children: [T(), switch media.width { "compact": Text(text: "c"), default: Text(text: "d") }]);
            widget T = Column(children: [Missing()]);
          '''),
        ),
      library: _main,
      widget: 'root',
    );
    await tester.pumpWidget(
      Directionality(
        textDirection: TextDirection.ltr,
        child: Align(
          alignment: Alignment.topLeft,
          child: SizedBox(
            width: 300,
            height: 300,
            child: CraftView(
              runtime: runtime,
              libraries: <LibraryName, PrimitiveWidgetLibrary>{
                coreLibrary: counting.library,
              },
              onError: errors.add,
            ),
          ),
        ),
      ),
    );
    await tester.pump();
    expect(find.text('c'), findsOneWidget);
    expect(errors.whereType<MissingPrimitiveWidget>(), hasLength(1));
  });

  testWidgets('new primitive widgets rebuild every node', (
    WidgetTester tester,
  ) async {
    final _Counting counting = _Counting();
    final CraftRuntime runtime = _runtime(counting, '''
      import core;
      widget root = Column(children: [Text(text: "a"), Text(text: "b")]);
    ''');
    await tester.pumpWidget(_view(runtime, counting));
    final _Counting other = _Counting();
    await tester.pumpWidget(
      Directionality(
        textDirection: TextDirection.ltr,
        child: CraftView(
          runtime: runtime,
          libraries: <LibraryName, PrimitiveWidgetLibrary>{
            coreLibrary: other.library,
          },
          media: MediaSource.host,
        ),
      ),
    );
    expect(other.builds, <String, int>{'Column': 1, 'Text': 2});
  });
}

/// [library]'s primitives and `Missing`, which no view library builds.
class _WithMissing extends PrimitiveLibrary {
  _WithMissing(PrimitiveWidgetLibrary library)
    : widgetMeta = <String, Map<String, Object?>>{
        ...library.widgetMeta,
        'Missing': const <String, Object?>{},
      };

  @override
  final Map<String, Map<String, Object?>> widgetMeta;

  @override
  Iterable<String> get widgetNames => widgetMeta.keys;
}
