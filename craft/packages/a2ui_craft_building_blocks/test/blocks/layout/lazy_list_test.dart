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

// LazyList (craft_building_blocks requirement 6): builds only the items in
// view, keys them by id, and passes each item to its builder.

import 'package:a2ui_craft_building_blocks/src/blocks/layout/lazy_list.dart'
    show lazyListKeys;
import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:a2ui_craft_flutter/a2ui_craft_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../../harness.dart';

List<Map<String, Object?>> _items(int n) => <Map<String, Object?>>[
  for (int i = 0; i < n; i++)
    <String, Object?>{'id': 'i$i', 'title': 'Item $i'},
];

const String _list = '''
  widget Row1 { on: false } = Box(height: 50, child: Button(
    child: Text(text: concat(a: args.title, b: switch state.on { true: " on", default: "" })),
    onPressed: [set state.on = true, event "tapped" { title: args.title }],
  ));
  widget root = LazyList(items: data.items, builder: (item) => Row1(title: item.title));
''';

Matcher _keys(List<Object> keys, String? problem) =>
    isA<(List<Object>, String?)>()
        .having(((List<Object>, String?) r) => r.$1, 'keys', keys)
        .having(((List<Object>, String?) r) => r.$2, 'problem', problem);

void main() {
  testWidgets('builds only the items in view', (WidgetTester tester) async {
    final Rendered r = await render(
      tester,
      _list,
      data: <String, Object?>{'items': _items(1000)},
    );
    // 600 / 50 = 12 rows in view, and the cache extent's few beyond: count
    // every builder output, also those built offstage.
    int built() => find.byType(Text, skipOffstage: false).evaluate().length;
    expect(built(), inInclusiveRange(12, 20));
    expect(find.text('Item 0'), findsOneWidget);
    expect(find.text('Item 999'), findsNothing);
    expect(tester.getSize(find.byType(ListView)), const Size(400, 600));

    tester
        .state<ScrollableState>(find.byType(Scrollable))
        .position
        .jumpTo(50 * 500);
    await tester.pump();
    expect(find.text('Item 500'), findsOneWidget);
    expect(find.text('Item 0'), findsNothing);
    expect(built(), inInclusiveRange(12, 25));
    expect(r.errors, isEmpty);
  });

  testWidgets('fires the handlers of an item, with the item', (
    WidgetTester tester,
  ) async {
    final Rendered r = await render(
      tester,
      _list,
      data: <String, Object?>{'items': _items(3)},
    );
    await tester.tap(find.text('Item 1'));
    await tester.pump();
    expect(r.eventsNamed('tapped'), <Object>[
      <String, Object>{'title': 'Item 1'},
    ]);
    expect(find.text('Item 1 on'), findsOneWidget);
  });

  testWidgets('state follows the item id when items move', (
    WidgetTester tester,
  ) async {
    final Rendered r = await render(
      tester,
      _list,
      data: <String, Object?>{'items': _items(3)},
    );
    await tester.tap(find.text('Item 1'));
    await tester.pump();
    expect(find.text('Item 1 on'), findsOneWidget);

    r.runtime.data = <String, Object?>{'items': _items(3).reversed.toList()};
    await tester.pump();
    expect(find.text('Item 1 on'), findsOneWidget);
    expect(find.text('Item 0'), findsOneWidget);
    expect(find.text('Item 2'), findsOneWidget);
    expect(tester.getTopLeft(find.text('Item 0')).dy, greaterThan(100));
  });

  testWidgets('widget state follows the item id when items move', (
    WidgetTester tester,
  ) async {
    final Rendered r = await render(
      tester,
      '''
      widget root = LazyList(items: data.items, builder: (item) => Box(height: 50, child: TextInput(label: item.title, onChanged: event "typed" {})));
    ''',
      data: <String, Object?>{'items': _items(3)},
    );
    await tester.enterText(find.byType(TextField).first, 'typed in 0');
    r.runtime.data = <String, Object?>{'items': _items(3).reversed.toList()};
    await tester.pump();
    expect(
      find.descendant(
        of: find.byType(TextField).last,
        matching: find.text('typed in 0'),
      ),
      findsOneWidget,
      reason: 'item 0 is now last',
    );
  });

  testWidgets('without ids, state follows the index', (
    WidgetTester tester,
  ) async {
    final Rendered r = await render(
      tester,
      _list,
      data: <String, Object?>{
        'items': <Object?>[
          <String, Object?>{'title': 'a'},
          <String, Object?>{'title': 'b'},
        ],
      },
    );
    await tester.tap(find.text('a'));
    await tester.pump();
    r.runtime.data = <String, Object?>{
      'items': <Object?>[
        <String, Object?>{'title': 'b'},
        <String, Object?>{'title': 'a'},
      ],
    };
    await tester.pump();
    expect(find.text('b on'), findsOneWidget, reason: 'index 0 was tapped');
  });

  testWidgets('an item removed and added again starts from its initial state', (
    WidgetTester tester,
  ) async {
    final Rendered r = await render(
      tester,
      _list,
      data: <String, Object?>{'items': _items(2)},
    );
    await tester.tap(find.text('Item 0'));
    await tester.pump();
    expect(find.text('Item 0 on'), findsOneWidget);
    r.runtime.data = <String, Object?>{'items': _items(2).sublist(1)};
    await tester.pump();
    r.runtime.data = <String, Object?>{'items': _items(2)};
    await tester.pump();
    expect(find.text('Item 0'), findsOneWidget);
    expect(find.text('Item 0 on'), findsNothing);
  });

  testWidgets('items scrolled out of view keep their state', (
    WidgetTester tester,
  ) async {
    final Rendered r = await render(
      tester,
      _list,
      data: <String, Object?>{'items': _items(100)},
    );
    await tester.tap(find.text('Item 0'));
    await tester.pump();
    await tester.drag(find.byType(Scrollable), const Offset(0, -3000));
    await tester.pump();
    expect(find.text('Item 0 on'), findsNothing, reason: 'not built');
    r.runtime.data = <String, Object?>{'items': _items(101)};
    await tester.pump();
    await tester.drag(find.byType(Scrollable), const Offset(0, 6000));
    await tester.pump();
    expect(find.text('Item 0 on'), findsOneWidget);
  });

  testWidgets('without ids, removing an item shifts the state by index', (
    WidgetTester tester,
  ) async {
    // Keys are indexes, so the state stays at index 0 and the last index's
    // state is dropped (craft_building_blocks requirement 6).
    final Rendered r = await render(
      tester,
      _list,
      data: <String, Object?>{
        'items': <Object?>[
          <String, Object?>{'title': 'a'},
          <String, Object?>{'title': 'b'},
        ],
      },
    );
    await tester.tap(find.text('a'));
    await tester.tap(find.text('b'));
    await tester.pump();
    r.runtime.data = <String, Object?>{
      'items': <Object?>[
        <String, Object?>{'title': 'b'},
      ],
    };
    await tester.pump();
    expect(find.text('b on'), findsOneWidget, reason: 'index 0 was tapped');
    r.runtime.data = <String, Object?>{
      'items': <Object?>[
        <String, Object?>{'title': 'b'},
        <String, Object?>{'title': 'c'},
      ],
    };
    await tester.pump();
    expect(find.text('c'), findsOneWidget, reason: 'index 1 was dropped');
  });

  test('keys: unique string or integer ids, otherwise indexes', () {
    expect(
      lazyListKeys(<Object?>[
        <String, Object?>{'id': 'a'},
        <String, Object?>{'id': 7},
      ]),
      _keys(<Object>['a', 7], null),
    );
    for (final List<Object?> items in <List<Object?>>[
      <Object?>['a', 'b'],
      <Object?>[
        <String, Object?>{'name': 'a'},
        <String, Object?>{'id': 1.5},
      ],
    ]) {
      expect(
        lazyListKeys(items),
        _keys(<Object>[0, 1], null),
        reason: '$items',
      );
    }
    for (final (List<Object?> items, String problem) in <(List<Object?>, String)>[
      (
        <Object?>[
          <String, Object?>{'id': 'a'},
          <String, Object?>{'id': 'a'},
        ],
        'LazyList items repeat the id a, so items are keyed by index',
      ),
      (
        <Object?>[
          <String, Object?>{'id': 'a'},
          <String, Object?>{'name': 'b'},
        ],
        'LazyList item 1 has no string or integer id, so items are keyed by index',
      ),
      (
        <Object?>[
          <String, Object?>{'id': 2},
          <String, Object?>{'id': true},
        ],
        'LazyList item 1 has no string or integer id, so items are keyed by index',
      ),
    ]) {
      expect(
        lazyListKeys(items),
        _keys(<Object>[0, 1], problem),
        reason: '$items',
      );
    }
    expect(lazyListKeys(const <Object?>[]), _keys(<Object>[], null));
  });

  testWidgets('unusable ids are reported to the host', (
    WidgetTester tester,
  ) async {
    final Rendered r = await render(
      tester,
      _list,
      data: <String, Object?>{
        'items': <Object?>[
          <String, Object?>{'id': 'x', 'title': 'a'},
          <String, Object?>{'id': 'x', 'title': 'b'},
        ],
      },
    );
    expect(find.text('a'), findsOneWidget);
    expect(find.text('b'), findsOneWidget);
    expect(r.errors, hasLength(1));
    final PrimitiveArgumentError error =
        r.errors.single as PrimitiveArgumentError;
    expect(
      error.message,
      'LazyList items repeat the id x, so items are keyed by index',
    );
    expect(widgetNameString(error.node.name), 'core::LazyList');
    expect(
      error.toString(),
      'PrimitiveArgumentError(core::LazyList at the root: '
      'LazyList items repeat the id x, so items are keyed by index)',
    );
  });

  testWidgets('direction, gap and size', (WidgetTester tester) async {
    await render(tester, '''
      widget root = LazyList(direction: "horizontal", gap: 10, height: 30, width: 300, items: [{n: 1}, {n: 2}, {n: 3}, {n: 4}],
        builder: (i) => Box(width: 50, height: 30, color: concat(a: "#00000", b: i.n)));
    ''');
    expect(tester.getSize(find.byType(ListView)), const Size(300, 30));
    expect(boxRect(tester, '#000001'), const Rect.fromLTWH(0, 0, 50, 30));
    expect(boxRect(tester, '#000002'), const Rect.fromLTWH(60, 0, 50, 30));
    expect(boxRect(tester, '#000004'), const Rect.fromLTWH(180, 0, 50, 30));
  });

  testWidgets('without a maximum, 200 along each filled axis', (
    WidgetTester tester,
  ) async {
    await render(tester, '''
      widget root = ScrollView(child: LazyList(items: [{s: "a"}], builder: (i) => Text(text: i.s)));
    ''');
    expect(tester.takeException(), isNull);
    expect(tester.getSize(find.byType(ListView)), const Size(400, 200));
  });

  testWidgets('no items or no builder shows nothing', (
    WidgetTester tester,
  ) async {
    final Rendered r = await render(tester, '''
      widget root = Column(children: [
        LazyList(height: 10, items: "x", builder: (i) => Text(text: "never")),
        LazyList(height: 10, items: [1, 2]),
      ]);
    ''');
    expect(find.text('never'), findsNothing);
    expect(find.byType(ListView), findsOneWidget);
    expect(r.errors, isEmpty);
  });

  testWidgets('hug width or height does not crash viewport layout', (
    WidgetTester tester,
  ) async {
    await render(
      tester,
      '''
        widget root = Column(children: [
          LazyList(
            height: "hug",
            items: data.items,
            builder: (item) => Text(text: item.title),
          ),
          Row(children: [
            LazyList(
              width: "hug",
              height: 100,
              items: data.items,
              builder: (item) => Text(text: item.title),
            ),
          ]),
        ]);
      ''',
      data: <String, Object?>{'items': _items(3)},
    );
    expect(tester.takeException(), isNull);
    expect(find.byType(ListView), findsNWidgets(2));
  });
}
