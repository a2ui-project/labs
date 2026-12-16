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

// `Box` (see the `craft_building_blocks` blueprint, requirement 5).

import 'package:flutter/widgets.dart';
import 'package:material_ui/material_ui.dart' show Theme;

import '../../block_args.dart';
import '../../flex.dart';
import '../../layout.dart';
import '../../values.dart';
import '../shared.dart';

/// Builds `Box`.
Widget buildBox(BuildContext context, BlockArgs args) {
  final Extent width = decodeExtent(args['width']) ?? const Hug();
  final Extent height = decodeExtent(args['height']) ?? const Hug();
  final (double, Color?)? border = _border(args['border']);
  final Color? color = decodeColor(args['color']);
  final double radius = decodeLength(args['cornerRadius']) ?? 0;
  final EdgeInsetsGeometry padding =
      (decodeInsets(args['padding']) ?? EdgeInsets.zero).add(
        EdgeInsets.all(border?.$1 ?? 0),
      );
  final BorderRadius? corners = radius > 0
      ? BorderRadius.circular(radius)
      : null;

  final double? minWidth = decodeLength(args['minWidth']);
  final double? maxWidth = decodeLength(args['maxWidth']);
  final double? minHeight = decodeLength(args['minHeight']);
  final double? maxHeight = decodeLength(args['maxHeight']);
  final int? flex = decodePositiveInt(args['flex']);
  final Widget? child = args.child('child');
  final AlignmentGeometry? alignment = decodeName(
    args['alignment'],
    alignments,
  );
  final bool needsSizedBlock =
      width is! Hug ||
      height is! Hug ||
      minWidth != null ||
      maxWidth != null ||
      minHeight != null ||
      maxHeight != null;

  Widget box;
  if (child == null) {
    box = const SizedBox.shrink();
  } else {
    box = Align(
      alignment: alignment ?? AlignmentDirectional.topStart,
      // Only the Box's own size (tight when fixed or filled) makes it larger
      // than its child.
      widthFactor: 1,
      heightFactor: 1,
      child: child,
    );
  }
  if (padding != EdgeInsets.zero) {
    box = Padding(padding: padding, child: box);
  }
  if (color != null || border != null) {
    box = DecoratedBox(
      decoration: BoxDecoration(
        color: color,
        borderRadius: corners,
        border: border == null
            ? null
            : Border.all(
                width: border.$1,
                color:
                    border.$2 ?? Theme.of(context).colorScheme.outlineVariant,
              ),
      ),
      child: box,
    );
  }
  if (decodeBool(args['clip']) ?? false) {
    box = corners == null
        ? ClipRect(child: box)
        : ClipRRect(borderRadius: corners, child: box);
  }
  if (needsSizedBlock) {
    box = SizedBlock(
      width: width,
      height: height,
      minWidth: minWidth,
      maxWidth: maxWidth,
      minHeight: minHeight,
      maxHeight: maxHeight,
      growing: flex != null,
      child: box,
    );
  }
  if (decodeNumber(args['opacity']) case final double opacity) {
    box = Opacity(opacity: opacity.clamp(0, 1), child: box);
  }
  final EdgeInsetsGeometry? margin = decodeInsets(args['margin']);
  if (margin != null) box = Padding(padding: margin, child: box);
  if (flex != null) {
    // The clamps of a growing Box apply to its share, as in CSS.
    final double h = margin?.horizontal ?? 0;
    final double v = margin?.vertical ?? 0;
    box = FlexItem(
      role: FlexRole.grow,
      flex: flex,
      minWidth: minWidth != null ? minWidth + h : 0,
      maxWidth: maxWidth != null ? maxWidth + h : double.infinity,
      minHeight: minHeight != null ? minHeight + v : 0,
      maxHeight: maxHeight != null ? maxHeight + v : double.infinity,
      child: box,
    );
  } else if (width is! Fixed && minWidth != null) {
    // A shrinking Box keeps its minimum width.
    box = FlexItem(
      role: FlexRole.shrink,
      minWidth: minWidth + (margin?.horizontal ?? 0),
      child: box,
    );
  } else {
    box = rowWidth(width, box);
  }
  return box;
}

/// A border: a width, or `{width, color}`; a width of zero is none.
(double, Color?)? _border(Object? value) {
  final (Object? width, Object? color) = switch (value) {
    {'width': final Object? w, 'color': final Object? c} => (w, c),
    {'width': final Object? w} => (w, null),
    _ => (value, null),
  };
  return switch (decodeLength(width)) {
    final double w when w > 0 => (w, decodeColor(color)),
    _ => null,
  };
}
