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

// `Radio` (see the `craft_building_blocks` blueprint, requirements 8 and 9).

import 'package:material_ui/material_ui.dart';

import '../../block_args.dart';
import '../../values.dart';
import 'toggle.dart';

/// Builds `Radio`.
Widget buildRadio(BuildContext context, BlockArgs args) {
  final bool value = decodeBool(args['value']) ?? false;
  final ValueChanged<Object>? onChanged = args.valueHandler('onChanged');
  final VoidCallback? select = onChanged == null || value
      ? null
      : () => onChanged(true);
  return toggleBlock(
    context,
    args,
    const Size.square(toggleSize),
    select,
    RadioGroup<bool>(
      groupValue: value ? true : null,
      onChanged: (bool? _) => select?.call(),
      child: Radio<bool>(
        value: true,
        enabled: onChanged != null,
        materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
        visualDensity: VisualDensity.standard,
      ),
    ),
  );
}
