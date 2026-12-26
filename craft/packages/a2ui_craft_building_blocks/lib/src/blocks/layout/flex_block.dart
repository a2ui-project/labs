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

// The layout that `Row` and `Column` share (see the `craft_building_blocks`
// blueprint, requirement 4).

import 'package:flutter/widgets.dart';

import '../../block_args.dart';
import '../../flex.dart';
import '../../layout.dart';
import '../../values.dart';

const Map<String, MainAxisAlignment> _mainAxisAlignments =
    <String, MainAxisAlignment>{
      'start': MainAxisAlignment.start,
      'center': MainAxisAlignment.center,
      'end': MainAxisAlignment.end,
      'spaceBetween': MainAxisAlignment.spaceBetween,
      'spaceAround': MainAxisAlignment.spaceAround,
      'spaceEvenly': MainAxisAlignment.spaceEvenly,
    };

const Map<String, CrossAxisAlignment> _crossAxisAlignments =
    <String, CrossAxisAlignment>{
      'start': CrossAxisAlignment.start,
      'center': CrossAxisAlignment.center,
      'end': CrossAxisAlignment.end,
      'stretch': CrossAxisAlignment.stretch,
    };

Widget flexBlock(BlockArgs args, Axis direction) {
  // A Column fills the width it is given; a Row hugs.
  final Extent width =
      decodeExtent(args['width']) ??
      (direction == Axis.vertical ? const Fill() : const Hug());
  final Extent height = decodeExtent(args['height']) ?? const Hug();
  final CrossAxisAlignment cross =
      decodeName(args['crossAxisAlignment'], _crossAxisAlignments) ??
      CrossAxisAlignment.start;
  Widget flex = BlockFlex(
    direction: direction,
    mainAxisAlignment:
        decodeName(args['mainAxisAlignment'], _mainAxisAlignments) ??
        MainAxisAlignment.start,
    crossAxisAlignment: cross,
    gap: decodeLength(args['gap']) ?? 0,
    children: args.children('children'),
  );
  // Where the cross size is not given by the parent (hug, or fill without a
  // maximum), stretching stretches to the widest child.
  if (cross == CrossAxisAlignment.stretch) {
    final bool fixedCross = switch (direction) {
      Axis.horizontal => height is Fixed,
      Axis.vertical => width is Fixed,
    };
    if (!fixedCross) {
      flex = switch (direction) {
        Axis.horizontal => IntrinsicHeight(child: flex),
        Axis.vertical => IntrinsicWidth(child: flex),
      };
    }
  }
  return rowWidth(width, SizedBlock(width: width, height: height, child: flex));
}
