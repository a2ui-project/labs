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

// `Switch` (see the `craft_building_blocks` blueprint, requirements 8 and 9).

import 'package:material_ui/material_ui.dart';

import '../../block_args.dart';
import '../../values.dart';
import 'toggle.dart';

/// The size of a Switch.
const Size switchSize = Size(52, 40);

/// Builds `Switch`.
Widget buildSwitch(BuildContext context, BlockArgs args) {
  final bool value = decodeBool(args['value']) ?? false;
  final ValueChanged<Object>? onChanged = args.valueHandler('onChanged');
  final VoidCallback? toggle = onChanged == null
      ? null
      : () => onChanged(!value);
  return toggleBlock(
    context,
    args,
    switchSize,
    toggle,
    Switch(
      value: value,
      onChanged: toggle == null ? null : (bool _) => toggle(),
      materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
      padding: EdgeInsets.zero,
    ),
  );
}
