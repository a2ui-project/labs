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

// `Divider` (see the `craft_building_blocks` blueprint, requirement 7).

import 'package:flutter/widgets.dart';
import 'package:material_ui/material_ui.dart' show Theme;

import '../../block_args.dart';
import '../../flex.dart';
import '../../layout.dart';
import '../../values.dart';

/// Builds `Divider`.
Widget buildDivider(BuildContext context, BlockArgs args) {
  final double thickness = decodeLength(args['thickness']) ?? 1;
  final bool vertical = args['axis'] == 'vertical';
  return rowWidth(
    vertical ? Fixed(thickness) : const Fill(),
    ExcludeSemantics(
      child: SizedBlock(
        width: vertical ? Fixed(thickness) : const Fill(),
        height: vertical ? const Fill() : Fixed(thickness),
        natural: Size.zero,
        child: ColoredBox(
          color: decodeColor(args['color']) ?? Theme.of(context).dividerColor,
        ),
      ),
    ),
  );
}
