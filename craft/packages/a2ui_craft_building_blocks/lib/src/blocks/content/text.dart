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

// `Text` (see the `craft_building_blocks` blueprint, requirement 7).

import 'package:flutter/widgets.dart';

import '../../block_args.dart';
import '../../values.dart';

/// A text style of `Text`: font size, line height and weight.
typedef TextVariant = ({double size, double lineHeight, FontWeight weight});

/// The text styles of `Text`, by `variant`.
const Map<String, TextVariant> textVariants = <String, TextVariant>{
  'display': (size: 36, lineHeight: 44, weight: FontWeight.w400),
  'title': (size: 20, lineHeight: 28, weight: FontWeight.w600),
  'body': (size: 16, lineHeight: 24, weight: FontWeight.w400),
  'label': (size: 14, lineHeight: 20, weight: FontWeight.w500),
  'caption': (size: 12, lineHeight: 16, weight: FontWeight.w400),
};

const Map<String, FontWeight> _weights = <String, FontWeight>{
  'regular': FontWeight.w400,
  'medium': FontWeight.w500,
  'semibold': FontWeight.w600,
  'bold': FontWeight.w700,
};

const Map<String, TextAlign> _textAligns = <String, TextAlign>{
  'start': TextAlign.start,
  'center': TextAlign.center,
  'end': TextAlign.end,
};

/// Builds `Text`.
Widget buildText(BuildContext context, BlockArgs args) {
  final TextVariant variant =
      decodeName(args['variant'], textVariants) ?? textVariants['body']!;
  final int? maxLines = decodePositiveInt(args['maxLines']);
  final Widget text = Text(
    displayText(args['text']),
    style: TextStyle(
      fontSize: variant.size,
      height: variant.lineHeight / variant.size,
      letterSpacing: 0,
      fontWeight: decodeName(args['weight'], _weights) ?? variant.weight,
      color: decodeColor(args['color']),
    ),
    textAlign: decodeName(args['align'], _textAligns),
    maxLines: maxLines,
    overflow: maxLines == null ? null : TextOverflow.ellipsis,
  );
  return switch (args['level']) {
    final int level when level >= 1 && level <= 6 => Semantics(
      header: true,
      headingLevel: level,
      child: text,
    ),
    _ => text,
  };
}
