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

// `Icon` (see the `craft_building_blocks` blueprint, requirement 7).

import 'package:flutter/widgets.dart';

import '../../block_args.dart';
import '../../flex.dart';
import '../../icons.dart';
import '../../layout.dart';
import '../../values.dart';

/// Builds `Icon`.
Widget buildIcon(BuildContext context, BlockArgs args) {
  final double size = decodeLength(args['size']) ?? 24;
  final String? label = decodeString(args['label']);
  final IconData? glyph = iconGlyphs[args['name']];
  final Widget icon = SizedBlock(
    width: Fixed(size),
    height: Fixed(size),
    child: glyph == null
        ? null
        : Icon(
            glyph,
            size: size,
            color: decodeColor(args['color']),
            semanticLabel: label,
          ),
  );
  return FlexItem(
    role: FlexRole.fixed,
    child: switch (label) {
      final String label when glyph == null => Semantics(
        label: label,
        child: icon,
      ),
      String() => icon,
      null => ExcludeSemantics(child: icon),
    },
  );
}
