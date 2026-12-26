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

// `Button` (see the `craft_building_blocks` blueprint, requirements 8 and 9).

import 'package:material_ui/material_ui.dart';

import '../../block_args.dart';
import '../../values.dart';
import 'control.dart';

const Map<String, int> _buttonVariants = <String, int>{
  'filled': 0,
  'tonal': 1,
  'outlined': 2,
  'text': 3,
};

/// Builds `Button`.
Widget buildButton(BuildContext context, BlockArgs args) {
  final VoidCallback? onPressed = args.handler('onPressed');
  Widget content = args.child('child') ?? const SizedBox.shrink();
  if (decodeString(args['label']) case final String label) {
    content = Semantics(
      label: label,
      child: ExcludeSemantics(child: content),
    );
  }
  const ButtonStyle style = ButtonStyle(
    minimumSize: WidgetStatePropertyAll<Size>(
      Size(controlHeight, controlHeight),
    ),
    padding: WidgetStatePropertyAll<EdgeInsetsGeometry>(
      EdgeInsets.symmetric(vertical: 8, horizontal: 16),
    ),
    tapTargetSize: MaterialTapTargetSize.shrinkWrap,
    visualDensity: VisualDensity.standard,
  );
  return onMaterial(context, switch (decodeName(
        args['variant'],
        _buttonVariants,
      ) ??
      0) {
    1 => FilledButton.tonal(onPressed: onPressed, style: style, child: content),
    2 => OutlinedButton(onPressed: onPressed, style: style, child: content),
    3 => TextButton(onPressed: onPressed, style: style, child: content),
    _ => FilledButton(onPressed: onPressed, style: style, child: content),
  });
}
