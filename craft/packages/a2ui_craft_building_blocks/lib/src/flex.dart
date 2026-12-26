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

// The layout of Row and Column (see the `craft_building_blocks` blueprint,
// requirement 4), with its flex children: Boxes with `flex`, which grow
// into the space left, and Texts in a Row, which shrink to fit it.

import 'dart:math' as math;

import 'package:flutter/rendering.dart';
import 'package:flutter/widgets.dart';

import 'layout.dart';
import 'values.dart';

/// Lays out [children] along [direction] with [gap] between them, sharing
/// the space left when the main axis has a maximum (see [FlexRole]): in a
/// Row, shrinking children take their natural width when they all fit and
/// otherwise shrink in proportion to it, none below its minimum; growing
/// children divide what remains by their flex, clamped as CSS clamps
/// flexible lengths; fixed children, and every child of a Column but the
/// growing ones, keep their own size.
///
/// The main size is the children's and the gaps' (the maximum when a child
/// grows), within the constraints; the cross size is the largest child's.
/// [crossAxisAlignment] `stretch` gives every child the cross maximum when
/// there is one.
class BlockFlex extends MultiChildRenderObjectWidget {
  /// Lays out [children].
  const BlockFlex({
    super.key,
    required this.direction,
    required this.mainAxisAlignment,
    required this.crossAxisAlignment,
    required this.gap,
    super.children,
  });

  /// The main axis.
  final Axis direction;

  /// Where the space left along the main axis goes.
  final MainAxisAlignment mainAxisAlignment;

  /// Where each child goes across.
  final CrossAxisAlignment crossAxisAlignment;

  /// The space between neighboring children.
  final double gap;

  @override
  RenderBlockFlex createRenderObject(BuildContext context) =>
      RenderBlockFlex().._configure(this, directionOf(context));

  @override
  void updateRenderObject(BuildContext context, RenderBlockFlex renderObject) {
    renderObject._configure(this, directionOf(context));
  }
}

/// How a child of a [BlockFlex] takes part in sharing the space left.
enum FlexRole {
  /// Shrinks to fit in a Row (the default); laid out at its own size in a
  /// Column.
  shrink,

  /// Keeps its own size: a block whose main size is fixed.
  fixed,

  /// Grows into the space left by its flex: a Box with `flex`.
  grow,
}

/// The parent data of a [BlockFlex]'s children.
class BlockFlexParentData extends ContainerBoxParentData<RenderBox> {
  /// How the child takes part in sharing the space left.
  FlexRole role = FlexRole.shrink;

  /// The flex of a growing child.
  int flex = 0;

  /// The clamps of the child's width, margin included.
  double minWidth = 0, maxWidth = double.infinity;

  /// The clamps of the child's height, margin included.
  double minHeight = 0, maxHeight = double.infinity;
}

/// Gives [child] its [role] in a Row or Column parent, with the [flex] of a
/// growing child and the clamps of its size (margin included); elsewhere
/// it does nothing.
class FlexItem extends ParentDataWidget<BlockFlexParentData> {
  /// Sets the role of [child].
  const FlexItem({
    super.key,
    required this.role,
    this.flex = 0,
    this.minWidth = 0,
    this.maxWidth = double.infinity,
    this.minHeight = 0,
    this.maxHeight = double.infinity,
    required super.child,
  });

  /// The role.
  final FlexRole role;

  /// The flex of a growing child.
  final int flex;

  /// The clamps.
  final double minWidth, maxWidth, minHeight, maxHeight;

  @override
  void applyParentData(RenderObject renderObject) {
    final ParentData? data = renderObject.parentData;
    if (data is! BlockFlexParentData) return;
    if (data.role == role &&
        data.flex == flex &&
        data.minWidth == minWidth &&
        data.maxWidth == maxWidth &&
        data.minHeight == minHeight &&
        data.maxHeight == maxHeight) {
      return;
    }
    data
      ..role = role
      ..flex = flex
      ..minWidth = minWidth
      ..maxWidth = maxWidth
      ..minHeight = minHeight
      ..maxHeight = maxHeight;
    renderObject.parent?.markNeedsLayout();
  }

  @override
  bool debugIsValidRenderObject(RenderObject renderObject) => true;

  @override
  Type get debugTypicalAncestorWidgetClass => BlockFlex;
}

/// [child], marked as keeping its own width in a Row when [width] is fixed.
Widget rowWidth(Extent width, Widget child) =>
    width is Fixed ? FlexItem(role: FlexRole.fixed, child: child) : child;

/// The render object of [BlockFlex].
class RenderBlockFlex extends RenderBox
    with
        ContainerRenderObjectMixin<RenderBox, BlockFlexParentData>,
        RenderBoxContainerDefaultsMixin<RenderBox, BlockFlexParentData> {
  Axis _direction = Axis.horizontal;
  MainAxisAlignment _main = MainAxisAlignment.start;
  CrossAxisAlignment _cross = CrossAxisAlignment.start;
  double _gap = 0;
  TextDirection _textDirection = TextDirection.ltr;

  void _configure(BlockFlex widget, TextDirection textDirection) {
    if (_direction == widget.direction &&
        _main == widget.mainAxisAlignment &&
        _cross == widget.crossAxisAlignment &&
        _gap == widget.gap &&
        _textDirection == textDirection) {
      return;
    }
    _direction = widget.direction;
    _main = widget.mainAxisAlignment;
    _cross = widget.crossAxisAlignment;
    _gap = widget.gap;
    _textDirection = textDirection;
    markNeedsLayout();
  }

  /// The main axis.
  Axis get direction => _direction;

  bool get _horizontal => _direction == Axis.horizontal;

  @override
  void setupParentData(RenderBox child) {
    if (child.parentData is! BlockFlexParentData) {
      child.parentData = BlockFlexParentData();
    }
  }

  List<RenderBox> get _children {
    final List<RenderBox> children = <RenderBox>[];
    for (RenderBox? c = firstChild; c != null; c = childAfter(c)) {
      children.add(c);
    }
    return children;
  }

  static BlockFlexParentData _data(RenderBox child) =>
      child.parentData! as BlockFlexParentData;

  bool _shrinks(RenderBox child) =>
      _horizontal && _data(child).role == FlexRole.shrink;

  bool _grows(RenderBox child) => _data(child).role == FlexRole.grow;

  (double, double) _clamps(RenderBox child) {
    final BlockFlexParentData data = _data(child);
    return _horizontal
        ? (data.minWidth, data.maxWidth)
        : (data.minHeight, data.maxHeight);
  }

  /// Sizes that add up to [space] in proportion to [weights], each clamped
  /// as CSS's flexible lengths are: an item whose size violates its clamp
  /// is frozen at it, and the rest is shared again among the others.
  List<double> _resolve(
    List<double> weights,
    List<(double, double)> clamps,
    double space,
  ) {
    final int n = weights.length;
    final List<double> sizes = List<double>.filled(n, 0);
    final List<bool> frozen = <bool>[for (final double w in weights) w <= 0];
    for (int i = 0; i < n; i++) {
      if (frozen[i]) sizes[i] = clamps[i].$1;
    }
    while (frozen.contains(false)) {
      double left = space;
      double total = 0;
      for (int i = 0; i < n; i++) {
        if (frozen[i]) {
          left -= sizes[i];
        } else {
          total += weights[i];
        }
      }
      left = math.max(0, left);
      double violation = 0;
      final List<double> clamped = List<double>.filled(n, 0);
      for (int i = 0; i < n; i++) {
        if (frozen[i]) continue;
        final double share = left * weights[i] / total;
        final (double lo, double hi) = clamps[i];
        clamped[i] = math.max(lo, math.min(math.max(lo, hi), share));
        violation += clamped[i] - share;
      }
      bool froze = false;
      for (int i = 0; i < n; i++) {
        if (frozen[i]) continue;
        final double share = left * weights[i] / total;
        final bool freeze = violation == 0
            ? true
            : violation > 0
            ? clamped[i] > share
            : clamped[i] < share;
        sizes[i] = clamped[i];
        if (freeze) {
          frozen[i] = true;
          froze = true;
        }
      }
      if (!froze) break;
    }
    return sizes;
  }

  double _mainOf(Size size) => _horizontal ? size.width : size.height;
  double _crossOf(Size size) => _horizontal ? size.height : size.width;

  BoxConstraints _box(
    double minMain,
    double maxMain,
    double minCross,
    double maxCross,
  ) => _horizontal
      ? BoxConstraints(
          minWidth: minMain,
          maxWidth: maxMain,
          minHeight: minCross,
          maxHeight: maxCross,
        )
      : BoxConstraints(
          minWidth: minCross,
          maxWidth: maxCross,
          minHeight: minMain,
          maxHeight: maxMain,
        );

  /// The main-axis constraints of each child for a [maxMain]: (min, max).
  ///
  /// [natural] measures a child's natural main size (for shrinkable
  /// children) and [lay] its main size under the given constraints (for the
  /// others), so that layout, dry layout and intrinsic sizes share this.
  List<(double, double)> _allocate(
    List<RenderBox> children,
    double maxMain,
    double Function(RenderBox child) natural,
    double Function(RenderBox child, double maxMain) lay,
  ) {
    final List<(double, double)> main = List<(double, double)>.filled(
      children.length,
      (0, double.infinity),
    );
    if (!maxMain.isFinite) return main;
    double used = _gap * math.max(0, children.length - 1);
    final List<int> shrinking = <int>[];
    final List<int> growing = <int>[];
    for (int i = 0; i < children.length; i++) {
      final RenderBox child = children[i];
      if (_shrinks(child)) {
        shrinking.add(i);
      } else if (_grows(child)) {
        growing.add(i);
      } else {
        used += lay(child, double.infinity);
      }
    }
    final double free = math.max(0, maxMain - used);
    final List<double> naturals = <double>[
      for (final int i in shrinking) natural(children[i]),
    ];
    final double wanted = naturals.fold(0, (double a, double b) => a + b);
    double rest = free;
    if (wanted <= free) {
      for (int k = 0; k < shrinking.length; k++) {
        main[shrinking[k]] = (0, naturals[k]);
      }
      rest = free - wanted;
    } else {
      // Shrunk in proportion to the natural sizes, none below its minimum.
      final List<double> sizes = _resolve(naturals, <(double, double)>[
        for (int k = 0; k < shrinking.length; k++)
          (_clamps(children[shrinking[k]]).$1, naturals[k]),
      ], free);
      for (int k = 0; k < shrinking.length; k++) {
        main[shrinking[k]] = (0, sizes[k]);
        rest -= sizes[k];
      }
      rest = math.max(0, rest);
    }
    final List<double> shares = _resolve(
      <double>[for (final int i in growing) _data(children[i]).flex.toDouble()],
      <(double, double)>[for (final int i in growing) _clamps(children[i])],
      rest,
    );
    for (int k = 0; k < growing.length; k++) {
      main[growing[k]] = (shares[k], shares[k]);
    }
    return main;
  }

  /// The cross constraints of children for the constraints [c]: (min, max).
  (double, double) _crossFor(BoxConstraints c) {
    final double max = _horizontal ? c.maxHeight : c.maxWidth;
    return _cross == CrossAxisAlignment.stretch && max.isFinite
        ? (max, max)
        : (0, max);
  }

  double _naturalMain(RenderBox child, double cross) => _horizontal
      ? child.getMaxIntrinsicWidth(cross)
      : child.getMaxIntrinsicHeight(cross);

  /// Lays out (or, with [dry], measures) the children; gives the sizes of
  /// the children and this box's size.
  (List<Size>, Size) _run(BoxConstraints c, {required bool dry}) {
    final List<RenderBox> children = _children;
    final (double minCross, double maxCross) = _crossFor(c);
    Size measure(RenderBox child, BoxConstraints cc) {
      if (dry) return child.getDryLayout(cc);
      child.layout(cc, parentUsesSize: true);
      return child.size;
    }

    final Map<RenderBox, Size> laid = <RenderBox, Size>{};
    final List<(double, double)> main = _allocate(
      children,
      _horizontal ? c.maxWidth : c.maxHeight,
      (RenderBox child) => _naturalMain(child, maxCross),
      (RenderBox child, double maxMain) => _mainOf(
        laid[child] = measure(child, _box(0, maxMain, minCross, maxCross)),
      ),
    );
    final List<Size> sizes = <Size>[
      for (int i = 0; i < children.length; i++)
        laid[children[i]] ??
            measure(
              children[i],
              _box(main[i].$1, main[i].$2, minCross, maxCross),
            ),
    ];
    double mainSize = _gap * math.max(0, children.length - 1);
    double crossSize = 0;
    for (final Size size in sizes) {
      mainSize += _mainOf(size);
      crossSize = math.max(crossSize, _crossOf(size));
    }
    // With a growing child, the whole maximum, even when clamps leave some
    // of it to mainAxisAlignment.
    final double maxMain = _horizontal ? c.maxWidth : c.maxHeight;
    if (maxMain.isFinite && children.any(_grows)) {
      mainSize = math.max(mainSize, maxMain);
    }
    return (
      sizes,
      c.constrain(
        _horizontal ? Size(mainSize, crossSize) : Size(crossSize, mainSize),
      ),
    );
  }

  @override
  Size computeDryLayout(BoxConstraints constraints) =>
      _run(constraints, dry: true).$2;

  @override
  void performLayout() {
    final List<RenderBox> children = _children;
    final (List<Size> sizes, Size size) = _run(constraints, dry: false);
    this.size = size;
    final double mainSize = _mainOf(size);
    final double crossSize = _crossOf(size);
    double content = _gap * math.max(0, children.length - 1);
    for (final Size s in sizes) {
      content += _mainOf(s);
    }
    final double left = math.max(0, mainSize - content);
    final int n = children.length;
    final (double lead, double between) = switch (_main) {
      MainAxisAlignment.start => (0, 0),
      MainAxisAlignment.end => (left, 0),
      MainAxisAlignment.center => (left / 2, 0),
      MainAxisAlignment.spaceBetween => (0, n > 1 ? left / (n - 1) : 0),
      MainAxisAlignment.spaceAround => (left / n / 2, left / n),
      MainAxisAlignment.spaceEvenly => (left / (n + 1), left / (n + 1)),
    };
    // The main axis runs from the start edge: the right in a right-to-left
    // Row. The cross axis of a Column starts there too.
    final bool flipMain = _horizontal && _textDirection == TextDirection.rtl;
    final bool flipCross = !_horizontal && _textDirection == TextDirection.rtl;
    double at = lead;
    for (int i = 0; i < n; i++) {
      final double childMain = _mainOf(sizes[i]);
      final double childCross = _crossOf(sizes[i]);
      double cross = switch (_cross) {
        CrossAxisAlignment.center => (crossSize - childCross) / 2,
        CrossAxisAlignment.end => crossSize - childCross,
        _ => 0,
      };
      if (flipCross) cross = crossSize - childCross - cross;
      final double main = flipMain ? mainSize - at - childMain : at;
      _data(children[i]).offset = _horizontal
          ? Offset(main, cross)
          : Offset(cross, main);
      at += childMain + _gap + between;
    }
  }

  double _sumMain(double Function(RenderBox child) main) {
    final List<RenderBox> children = _children;
    return children.fold<double>(
      _gap * math.max(0, children.length - 1),
      (double sum, RenderBox c) => sum + main(c),
    );
  }

  double _maxCross(double extent, double Function(RenderBox, double) cross) {
    final List<RenderBox> children = _children;
    final List<(double, double)> main = _allocate(
      children,
      extent,
      (RenderBox child) => _naturalMain(child, double.infinity),
      (RenderBox child, double _) => _naturalMain(child, double.infinity),
    );
    double result = 0;
    for (int i = 0; i < children.length; i++) {
      result = math.max(result, cross(children[i], main[i].$2));
    }
    return result;
  }

  @override
  double computeMinIntrinsicWidth(double height) => _horizontal
      ? _sumMain((RenderBox c) => c.getMinIntrinsicWidth(height))
      : _maxCross(height, (RenderBox c, double h) => c.getMinIntrinsicWidth(h));

  @override
  double computeMaxIntrinsicWidth(double height) => _horizontal
      ? _sumMain((RenderBox c) => c.getMaxIntrinsicWidth(height))
      : _maxCross(height, (RenderBox c, double h) => c.getMaxIntrinsicWidth(h));

  @override
  double computeMinIntrinsicHeight(double width) => _horizontal
      ? _maxCross(width, (RenderBox c, double w) => c.getMinIntrinsicHeight(w))
      : _sumMain((RenderBox c) => c.getMinIntrinsicHeight(width));

  @override
  double computeMaxIntrinsicHeight(double width) => _horizontal
      ? _maxCross(width, (RenderBox c, double w) => c.getMaxIntrinsicHeight(w))
      : _sumMain((RenderBox c) => c.getMaxIntrinsicHeight(width));

  @override
  bool hitTestChildren(BoxHitTestResult result, {required Offset position}) =>
      defaultHitTestChildren(result, position: position);

  @override
  void paint(PaintingContext context, Offset offset) =>
      defaultPaint(context, offset);
}
