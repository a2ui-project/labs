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

// Renders templates with the building blocks in a CraftView, for the widget
// tests.

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:a2ui_craft_building_blocks/a2ui_craft_building_blocks.dart';
import 'package:a2ui_craft_flutter/a2ui_craft_flutter.dart';
import 'package:flutter/rendering.dart'
    show
        CacheExtentStyle,
        ContainerParentDataMixin,
        RenderSliver,
        RenderViewportBase,
        ScrollCacheExtent;
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

const LibraryName mainLibrary = LibraryName(<String>['main']);

/// A template `root` (and any others in [source]) rendered at the top start
/// of a [frame] (a 400 by 600 box at the top left of the screen), with the
/// events and errors it gives.
class Rendered {
  Rendered._(this.runtime);

  final CraftRuntime runtime;
  final List<HostEvent> events = <HostEvent>[];
  final List<Object> errors = <Object>[];

  /// The arguments of the events named [name], in order.
  List<Map<String, Object>> eventsNamed(String name) => <Map<String, Object>>[
    for (final HostEvent e in events)
      if (e case TemplateEvent(name: final String n) when n == name)
        e.arguments,
  ];
}

/// Renders [source] (after `import core;`) with the root `root`.
Future<Rendered> render(
  WidgetTester tester,
  String source, {
  Object? data,
  Size frame = const Size(400, 600),
  TextDirection direction = TextDirection.ltr,
  double textScale = 1,
}) async {
  final TemplateRegistry registry = TemplateRegistry();
  final PrimitiveWidgetLibrary blocks = craftBuildingBlocks();
  registry
    ..setPrimitiveLibrary(coreLibrary, blocks)
    ..setTemplateLibrary(
      mainLibrary,
      parseLibraryFile('import core;\n$source'),
    );
  final Rendered rendered = Rendered._(
    CraftRuntime(registry, library: mainLibrary, widget: 'root', data: data),
  );
  await tester.pumpWidget(
    MaterialApp(
      builder: (BuildContext context, Widget? child) => MediaQuery(
        data: MediaQuery.of(
          context,
        ).copyWith(textScaler: TextScaler.linear(textScale)),
        child: Directionality(textDirection: direction, child: child!),
      ),
      home: Scaffold(
        body: Align(
          alignment: Alignment.topLeft,
          child: SizedBox(
            width: frame.width,
            height: frame.height,
            child: Align(
              alignment: AlignmentDirectional.topStart,
              child: CraftView(
                runtime: rendered.runtime,
                libraries: <LibraryName, PrimitiveWidgetLibrary>{
                  coreLibrary: blocks,
                },
                onEvent: rendered.events.add,
                onError: rendered.errors.add,
              ),
            ),
          ),
        ),
      ),
    ),
  );
  await tester.pump();
  return rendered;
}

/// The decoration of the Box whose `color` is [color]: the Box's own box,
/// inside its margin.
Finder boxColored(String color) => find.byWidgetPredicate(
  (Widget w) =>
      w is DecoratedBox &&
      w.decoration is BoxDecoration &&
      (w.decoration as BoxDecoration).color ==
          Color(int.parse('FF${color.substring(1)}', radix: 16)),
);

/// The rectangle of the Box colored [color].
Rect boxRect(WidgetTester tester, String color) =>
    tester.getRect(boxColored(color));

/// A Box of [w] by [h] logical pixels colored [color], as Craft source.
String sized(String color, num w, num h) =>
    'Box(width: $w, height: $h, color: "$color")';

/// The global rectangle of [element]'s render box.
Rect rectOf(Element element) {
  final RenderBox box = element.renderObject! as RenderBox;
  return box.localToGlobal(Offset.zero) & box.size;
}

/// The pixels the first scroll view builds beyond each edge of its view: the
/// framework's default cache extent, which Flutter versions set in pixels
/// (250) or as a fraction of the view, resolved for this view.
double cacheExtentPixels(WidgetTester tester) {
  final RenderViewportBase<ContainerParentDataMixin<RenderSliver>> viewport =
      tester.renderObject(find.byType(Viewport).first);
  final ScrollCacheExtent extent = viewport.scrollCacheExtent;
  return switch (extent.style) {
    CacheExtentStyle.pixel => extent.value,
    CacheExtentStyle.viewport =>
      extent.value *
          (viewport.axis == Axis.vertical
              ? viewport.size.height
              : viewport.size.width),
  };
}
