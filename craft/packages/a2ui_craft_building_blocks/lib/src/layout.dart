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

// The layout rules that every block shares (see the `craft_building_blocks`
// blueprint, requirement 3), as render objects, so that intrinsic size
// queries keep working.

import 'dart:math' as math;

import 'package:flutter/rendering.dart';
import 'package:flutter/widgets.dart';

import 'flex.dart';
import 'values.dart';

/// Sizes [child] by a [width] and a [height] (see [Extent]), clamped by the
/// min and max lengths, and places it at its top start (the top right under
/// a right-to-left [Directionality]).
///
/// A [Fixed] axis ignores the parent's constraints: the child gets exactly
/// that size, and the block reports the parent's nearest allowed size, so a
/// stretching parent does not stretch it and a narrower one lets it
/// overflow. A [Fill] axis takes the parent's maximum; where there is none,
/// the [natural] size of that axis, or the child's size without it.
class SizedBlock extends SingleChildRenderObjectWidget {
  /// Sizes [child].
  const SizedBlock({
    super.key,
    this.width = const Hug(),
    this.height = const Hug(),
    this.natural,
    this.minWidth,
    this.maxWidth,
    this.minHeight,
    this.maxHeight,
    this.growing = false,
    super.child,
  });

  /// Whether this is the size of a growing Box: in a Row or Column that
  /// gives it a share, the share replaces a fixed size along the main axis.
  final bool growing;

  /// The width.
  final Extent width;

  /// The height.
  final Extent height;

  /// The size of a [Fill] axis where the parent sets no maximum; null to
  /// size it by the child.
  final Size? natural;

  /// The clamps, applied after [width] and [height].
  final double? minWidth, maxWidth, minHeight, maxHeight;

  @override
  RenderBox createRenderObject(BuildContext context) =>
      _RenderSizedBlock(_spec, directionOf(context))..growing = growing;

  @override
  void updateRenderObject(BuildContext context, RenderBox renderObject) {
    (renderObject as _RenderSizedBlock)
      ..spec = _spec
      ..textDirection = directionOf(context)
      ..growing = growing;
  }

  _Spec get _spec => _Spec(
    _Axis(width, natural?.width, minWidth, maxWidth),
    _Axis(height, natural?.height, minHeight, maxHeight),
  );
}

class _Axis {
  const _Axis(this.extent, this.natural, this.min, this.max);

  /// This axis, filled.
  _Axis get filled => _Axis(const Fill(), natural, min, max);

  final Extent extent;
  final double? natural;
  final double? min;
  final double? max;

  double _clamp(double value) =>
      math.max(min ?? 0, math.min(max ?? double.infinity, value));

  /// The child's (min, max) along this axis, for a parent's (min, max).
  (double, double) child(double parentMin, double parentMax) {
    switch (extent) {
      case Fixed(:final double pixels):
        final double size = _clamp(pixels);
        return (size, size);
      case Fill() when parentMax.isFinite:
        final double size = _clamp(parentMax);
        return (size, size);
      case Fill() when natural != null:
        final double size = _clamp(natural!);
        return (size, size);
      case Fill() || Hug():
        final double lo = min ?? 0;
        final double hi = math.max(lo, max ?? double.infinity);
        // The clamps win over the parent's constraints.
        final double childMax = parentMax.clamp(lo, hi);
        return (parentMin.clamp(lo, childMax), childMax);
    }
  }

  /// This axis's intrinsic size, given the child's.
  double intrinsic(double Function() childIntrinsic) => switch (extent) {
    Fixed(:final double pixels) => _clamp(pixels),
    Fill() when natural != null => _clamp(natural!),
    _ => _clamp(childIntrinsic()),
  };

  /// The extent the child gets along this axis for an intrinsic query of
  /// the other axis at [given].
  double given(double given) => switch (extent) {
    Fixed(:final double pixels) => _clamp(pixels),
    _ => given.isFinite ? _clamp(given) : given,
  };
}

class _Spec {
  const _Spec(this.width, this.height);

  final _Axis width;
  final _Axis height;

  BoxConstraints child(BoxConstraints c) {
    final (double minW, double maxW) = width.child(c.minWidth, c.maxWidth);
    final (double minH, double maxH) = height.child(c.minHeight, c.maxHeight);
    return BoxConstraints(
      minWidth: minW,
      maxWidth: maxW,
      minHeight: minH,
      maxHeight: maxH,
    );
  }

  @override
  bool operator ==(Object other) =>
      other is _Spec &&
      _same(other.width, width) &&
      _same(other.height, height);

  static bool _same(_Axis a, _Axis b) =>
      _sameExtent(a.extent, b.extent) &&
      a.natural == b.natural &&
      a.min == b.min &&
      a.max == b.max;

  static bool _sameExtent(Extent a, Extent b) => switch ((a, b)) {
    (Fixed(pixels: final double x), Fixed(pixels: final double y)) => x == y,
    (Fill(), Fill()) || (Hug(), Hug()) => true,
    _ => false,
  };

  @override
  int get hashCode => Object.hash(width.natural, height.natural);
}

/// The render object of [SizedBlock].
class _RenderSizedBlock extends RenderShiftedBox {
  _RenderSizedBlock(this._spec, this._textDirection) : super(null);

  _Spec _spec;
  TextDirection _textDirection;

  set spec(_Spec value) {
    if (value == _spec) return;
    _spec = value;
    markNeedsLayout();
  }

  set textDirection(TextDirection value) {
    if (value == _textDirection) return;
    _textDirection = value;
    markNeedsLayout();
  }

  bool _growing = false;

  set growing(bool value) {
    if (value == _growing) return;
    _growing = value;
    markNeedsLayout();
  }

  /// The spec for [c]: a growing block given its share (a tight main-axis
  /// constraint from a Row or Column) fills it, whatever its fixed size.
  _Spec _for(BoxConstraints c) {
    if (!_growing) return _spec;
    // The block is inside the Box's own wrappers (margin, opacity).
    RenderObject? item = this;
    for (int hops = 0; item != null && hops < 4; hops++) {
      if (item.parentData case BlockFlexParentData(role: FlexRole.grow)) {
        return switch (item.parent) {
          RenderBlockFlex(direction: Axis.horizontal) when c.hasTightWidth =>
            _Spec(_spec.width.filled, _spec.height),
          RenderBlockFlex(direction: Axis.vertical) when c.hasTightHeight =>
            _Spec(_spec.width, _spec.height.filled),
          _ => _spec,
        };
      }
      item = item.parent;
    }
    return _spec;
  }

  @override
  double computeMinIntrinsicWidth(double height) => _spec.width.intrinsic(
    () => child?.getMinIntrinsicWidth(_spec.height.given(height)) ?? 0,
  );

  @override
  double computeMaxIntrinsicWidth(double height) => _spec.width.intrinsic(
    () => child?.getMaxIntrinsicWidth(_spec.height.given(height)) ?? 0,
  );

  @override
  double computeMinIntrinsicHeight(double width) => _spec.height.intrinsic(
    () => child?.getMinIntrinsicHeight(_spec.width.given(width)) ?? 0,
  );

  @override
  double computeMaxIntrinsicHeight(double width) => _spec.height.intrinsic(
    () => child?.getMaxIntrinsicHeight(_spec.width.given(width)) ?? 0,
  );

  @override
  Size computeDryLayout(BoxConstraints constraints) {
    final BoxConstraints inner = _for(constraints).child(constraints);
    return constraints.constrain(child?.getDryLayout(inner) ?? inner.smallest);
  }

  @override
  double? computeDryBaseline(
    BoxConstraints constraints,
    TextBaseline baseline,
  ) => child?.getDryBaseline(_for(constraints).child(constraints), baseline);

  @override
  void performLayout() {
    final BoxConstraints inner = _for(constraints).child(constraints);
    final RenderBox? child = this.child;
    if (child == null) {
      size = constraints.constrain(inner.smallest);
      return;
    }
    child.layout(inner, parentUsesSize: true);
    size = constraints.constrain(child.size);
    (child.parentData! as BoxParentData).offset = Offset(
      _textDirection == TextDirection.rtl ? size.width - child.size.width : 0,
      0,
    );
  }
}

/// The ambient text direction, left to right without one.
TextDirection directionOf(BuildContext context) =>
    Directionality.maybeOf(context) ?? TextDirection.ltr;

/// Lays out [children] in rows of equal columns from the start edge, as many
/// as fit at least [minColumnWidth] (greater than 0) wide with [gap] between
/// them, at most one per child;
/// rows are [runGap] apart, each as tall as its tallest cell, cells at their
/// top. Each child gets exactly the column width. Without a maximum width,
/// one column as wide as the widest child.
class GridLayout extends MultiChildRenderObjectWidget {
  /// Lays out [children].
  const GridLayout({
    super.key,
    required this.minColumnWidth,
    required this.gap,
    required this.runGap,
    super.children,
  });

  /// The narrowest column.
  final double minColumnWidth;

  /// The space between columns.
  final double gap;

  /// The space between rows.
  final double runGap;

  @override
  RenderGridLayout createRenderObject(BuildContext context) =>
      RenderGridLayout(minColumnWidth, gap, runGap, directionOf(context));

  @override
  void updateRenderObject(BuildContext context, RenderGridLayout renderObject) {
    renderObject
      ..minColumnWidth = minColumnWidth
      ..gap = gap
      ..runGap = runGap
      ..textDirection = directionOf(context);
  }
}

/// The parent data of a [RenderGridLayout]'s children.
class GridParentData extends ContainerBoxParentData<RenderBox> {}

/// The render object of [GridLayout].
class RenderGridLayout extends RenderBox
    with
        ContainerRenderObjectMixin<RenderBox, GridParentData>,
        RenderBoxContainerDefaultsMixin<RenderBox, GridParentData> {
  /// Lays out with these parameters, the first column at the start edge
  /// of [textDirection].
  RenderGridLayout(
    this._minColumnWidth,
    this._gap,
    this._runGap,
    this._textDirection,
  );

  double _minColumnWidth;
  double _gap;
  double _runGap;
  TextDirection _textDirection;

  set textDirection(TextDirection value) {
    if (value == _textDirection) return;
    _textDirection = value;
    markNeedsLayout();
  }

  set minColumnWidth(double value) {
    if (value == _minColumnWidth) return;
    _minColumnWidth = value;
    markNeedsLayout();
  }

  set gap(double value) {
    if (value == _gap) return;
    _gap = value;
    markNeedsLayout();
  }

  set runGap(double value) {
    if (value == _runGap) return;
    _runGap = value;
    markNeedsLayout();
  }

  @override
  void setupParentData(RenderBox child) {
    if (child.parentData is! GridParentData) {
      child.parentData = GridParentData();
    }
  }

  List<RenderBox> get _children {
    final List<RenderBox> children = <RenderBox>[];
    for (RenderBox? c = firstChild; c != null; c = childAfter(c)) {
      children.add(c);
    }
    return children;
  }

  /// The number of columns in a [width].
  int _columns(double width) {
    final int count = childCount;
    if (count == 0) return 1;
    final double fit = (width + _gap) / (_minColumnWidth + _gap);
    // A tiny minimum can make the quotient too large to floor.
    if (!(fit < count)) return count;
    return math.max(1, fit.floor());
  }

  double _track(double width, int columns) =>
      math.max(0, (width - (columns - 1) * _gap) / columns);

  double _widest(double Function(RenderBox child) width) =>
      _children.fold(0, (double w, RenderBox c) => math.max(w, width(c)));

  @override
  double computeMinIntrinsicWidth(double height) =>
      _widest((RenderBox c) => c.getMinIntrinsicWidth(double.infinity));

  @override
  double computeMaxIntrinsicWidth(double height) =>
      _widest((RenderBox c) => c.getMaxIntrinsicWidth(double.infinity));

  double _height(double width, double Function(RenderBox, double) cell) {
    if (!width.isFinite) {
      width = computeMaxIntrinsicWidth(double.infinity);
      return _rows(1, width, cell);
    }
    final int columns = _columns(width);
    return _rows(columns, _track(width, columns), cell);
  }

  double _rows(
    int columns,
    double track,
    double Function(RenderBox, double) cell,
  ) {
    final List<RenderBox> children = _children;
    double height = 0;
    for (int i = 0; i < children.length; i += columns) {
      double row = 0;
      for (int j = i; j < math.min(i + columns, children.length); j++) {
        row = math.max(row, cell(children[j], track));
      }
      height += row + (i > 0 ? _runGap : 0);
    }
    return height;
  }

  @override
  double computeMinIntrinsicHeight(double width) =>
      _height(width, (RenderBox c, double w) => c.getMinIntrinsicHeight(w));

  @override
  double computeMaxIntrinsicHeight(double width) =>
      _height(width, (RenderBox c, double w) => c.getMaxIntrinsicHeight(w));

  /// Lays out (or measures, with [layout]) every child and gives the size.
  Size _layout(
    BoxConstraints constraints,
    Size Function(RenderBox child, BoxConstraints constraints) layout, {
    required bool position,
  }) {
    final List<RenderBox> children = _children;
    if (children.isEmpty) return constraints.smallest;
    double width = constraints.maxWidth;
    int columns;
    double track;
    if (width.isFinite) {
      columns = _columns(width);
      track = _track(width, columns);
    } else {
      columns = 1;
      track = _widest((RenderBox c) => layout(c, const BoxConstraints()).width);
      width = track;
    }
    final BoxConstraints cell = BoxConstraints.tightFor(width: track);
    double y = 0;
    for (int i = 0; i < children.length; i += columns) {
      if (i > 0) y += _runGap;
      double row = 0;
      for (int j = i; j < math.min(i + columns, children.length); j++) {
        final Size size = layout(children[j], cell);
        if (position) {
          final double start = (j - i) * (track + _gap);
          (children[j].parentData! as GridParentData).offset = Offset(
            _textDirection == TextDirection.rtl ? width - start - track : start,
            y,
          );
        }
        row = math.max(row, size.height);
      }
      y += row;
    }
    return constraints.constrain(Size(width, y));
  }

  @override
  Size computeDryLayout(BoxConstraints constraints) => _layout(
    constraints,
    (RenderBox c, BoxConstraints cc) => c.getDryLayout(cc),
    position: false,
  );

  @override
  void performLayout() {
    size = _layout(constraints, (RenderBox c, BoxConstraints cc) {
      c.layout(cc, parentUsesSize: true);
      return c.size;
    }, position: true);
  }

  @override
  bool hitTestChildren(BoxHitTestResult result, {required Offset position}) =>
      defaultHitTestChildren(result, position: position);

  @override
  void paint(PaintingContext context, Offset offset) =>
      defaultPaint(context, offset);
}
