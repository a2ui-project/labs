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

// Widget tests of when SpaceBuilder builds and lays out.

import 'package:a2ui_craft_flutter/src/space_builder.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

/// Records the spaces a [SpaceBuilder] builds for.
class _Recorder {
  final List<Size?> spaces = <Size?>[];

  /// A builder 400 wide, unbounded in height, under [window].
  Widget inUnboundedHeight(Size window) => Align(
    alignment: Alignment.topLeft,
    child: UnconstrainedBox(
      constrainedAxis: Axis.horizontal,
      child: SizedBox(width: 400, child: builder(window)),
    ),
  );

  /// A builder of [width] by [height] under [window].
  Widget inBox(Size window, {double width = 400, double height = 300}) => Align(
    alignment: Alignment.topLeft,
    child: SizedBox(width: width, height: height, child: builder(window)),
  );

  Widget builder(Size window, {Widget? child}) => SpaceBuilder(
    window: window,
    builder: (BuildContext context, Size? space) {
      spaces.add(space);
      return child ?? const SizedBox(width: 400, height: 100);
    },
  );
}

RenderBox _render(WidgetTester tester) =>
    tester.renderObject(find.byType(SpaceBuilder));

void main() {
  testWidgets('the first frame builds for no space, then for the layout', (
    WidgetTester tester,
  ) async {
    final _Recorder r = _Recorder();
    await tester.pumpWidget(r.inBox(const Size(1000, 800)));
    expect(r.spaces, <Size?>[null, const Size(400, 300)]);
  });

  testWidgets('a parent rebuild with the same inputs does not lay out again', (
    WidgetTester tester,
  ) async {
    for (final bool unbounded in <bool>[false, true]) {
      final _Recorder r = _Recorder();
      Widget tree() => unbounded
          ? r.inUnboundedHeight(const Size(1000, 800))
          : r.inBox(const Size(1000, 800));
      await tester.pumpWidget(tree());
      r.spaces.clear();

      await tester.pumpWidget(tree(), phase: EnginePhase.build);
      final Size space = unbounded
          ? const Size(400, 800)
          : const Size(400, 300);
      expect(r.spaces, <Size?>[space], reason: 'the new builder, once');
      expect(_render(tester).debugNeedsLayout, isFalse, reason: '$unbounded');
      await tester.pump();
      expect(r.spaces, <Size?>[space], reason: 'nothing built in layout');
      await tester.pumpWidget(const SizedBox());
    }
  });

  testWidgets('a new window on an unbounded axis builds once in the frame', (
    WidgetTester tester,
  ) async {
    final _Recorder r = _Recorder();
    await tester.pumpWidget(r.inUnboundedHeight(const Size(1000, 800)));
    r.spaces.clear();

    await tester.pumpWidget(r.inUnboundedHeight(const Size(1000, 600)));
    expect(r.spaces, <Size?>[const Size(400, 600)]);
    await tester.pump();
    expect(r.spaces, <Size?>[const Size(400, 600)]);
  });

  testWidgets('a new window on bounded axes builds once for the same space', (
    WidgetTester tester,
  ) async {
    final _Recorder r = _Recorder();
    await tester.pumpWidget(r.inBox(const Size(1000, 800)));
    r.spaces.clear();

    await tester.pumpWidget(
      r.inBox(const Size(1000, 600)),
      phase: EnginePhase.build,
    );
    expect(r.spaces, <Size?>[const Size(400, 300)]);
    expect(
      _render(tester).debugNeedsLayout,
      isTrue,
      reason: 'a new window schedules a layout',
    );
    await tester.pump();
    expect(r.spaces, <Size?>[const Size(400, 300)]);
  });

  testWidgets('new constraints build again in layout for the new space', (
    WidgetTester tester,
  ) async {
    final _Recorder r = _Recorder();
    await tester.pumpWidget(r.inBox(const Size(1000, 800)));
    r.spaces.clear();

    await tester.pumpWidget(r.inBox(const Size(1000, 800), width: 500));
    expect(r.spaces, <Size?>[const Size(400, 300), const Size(500, 300)]);
    expect(tester.getSize(find.byType(SpaceBuilder)), const Size(500, 300));
  });

  testWidgets('a dirty descendant rebuilds in layout, without the builder', (
    WidgetTester tester,
  ) async {
    final _Recorder r = _Recorder();
    final GlobalKey<_CounterState> counter = GlobalKey<_CounterState>();
    await tester.pumpWidget(
      Align(
        alignment: Alignment.topLeft,
        child: SizedBox(
          width: 400,
          height: 300,
          child: r.builder(
            const Size(1000, 800),
            child: _Counter(key: counter),
          ),
        ),
      ),
    );
    r.spaces.clear();

    counter.currentState!.increment();
    await tester.pump();
    expect(find.text('1'), findsOneWidget);
    expect(r.spaces, isEmpty);
  });

  testWidgets('a dependency of the builder builds once, for the same space', (
    WidgetTester tester,
  ) async {
    final List<(Size?, double)> builds = <(Size?, double)>[];
    // The same instance in every tree, so that only its dependency rebuilds it.
    final Widget spaceBuilder = SpaceBuilder(
      window: const Size(1000, 800),
      builder: (BuildContext context, Size? space) {
        builds.add((space, MediaQuery.textScalerOf(context).scale(1)));
        return const SizedBox();
      },
    );
    Widget tree(double scale) => MediaQuery(
      data: MediaQueryData(textScaler: TextScaler.linear(scale)),
      child: Align(
        alignment: Alignment.topLeft,
        child: SizedBox(width: 400, height: 300, child: spaceBuilder),
      ),
    );
    await tester.pumpWidget(tree(1));
    builds.clear();

    await tester.pumpWidget(tree(2));
    expect(builds, <(Size?, double)>[(const Size(400, 300), 2)]);
  });
}

class _Counter extends StatefulWidget {
  const _Counter({super.key});

  @override
  State<_Counter> createState() => _CounterState();
}

class _CounterState extends State<_Counter> {
  int _count = 0;

  void increment() => setState(() => _count += 1);

  @override
  Widget build(BuildContext context) =>
      Text('$_count', textDirection: TextDirection.ltr);
}
