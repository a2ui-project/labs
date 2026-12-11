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

// `Stack` (see the `craft_building_blocks` blueprint, requirement 5).

import 'package:flutter/widgets.dart';

import '../../block_args.dart';
import '../../flex.dart';
import '../../layout.dart';
import '../../values.dart';
import '../shared.dart';

/// Builds `Stack`.
Widget buildStack(BuildContext context, BlockArgs args) {
  final List<Widget> children = args.children('children');
  final Extent width = decodeExtent(args['width']) ?? const Hug();
  return rowWidth(
    width,
    SizedBlock(
      width: width,
      height: decodeExtent(args['height']) ?? const Hug(),
      child: children.isEmpty
          ? null
          : Stack(
              alignment:
                  decodeName(args['alignment'], alignments) ??
                  AlignmentDirectional.topStart,
              clipBehavior: Clip.none,
              children: children,
            ),
    ),
  );
}
