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

// `Select` (see the `craft_building_blocks` blueprint, requirements 8 and 9).

import 'package:material_ui/material_ui.dart';

import '../../block_args.dart';
import '../../values.dart';
import 'control.dart';
import 'field.dart';

/// Builds `Select`.
Widget buildSelect(BuildContext context, BlockArgs args) {
  final List<String> options = switch (args['options']) {
    final List<Object?> list => <String>[...list.whereType<String>()],
    _ => const <String>[],
  };
  final Object? value = args['value'];
  final ValueChanged<Object>? onChanged = args.valueHandler('onChanged');
  final String? selected = options.contains(value) ? value! as String : null;
  return onMaterial(
    context,
    fieldBox(
      named(
        decodeString(args['label']),
        InputDecorator(
          decoration: fieldDecoration(
            context,
            hint: decodeString(args['placeholder']),
          ).copyWith(enabled: onChanged != null),
          isEmpty: selected == null,
          child: DropdownButtonHideUnderline(
            child: DropdownButton<String>(
              value: selected,
              isDense: true,
              isExpanded: true,
              style: fieldStyle().copyWith(
                color: Theme.of(context).colorScheme.onSurface,
              ),
              items: <DropdownMenuItem<String>>[
                for (final String option in options.toSet())
                  DropdownMenuItem<String>(value: option, child: Text(option)),
              ],
              onChanged: onChanged == null
                  ? null
                  : (String? v) {
                      if (v != null) onChanged(v);
                    },
            ),
          ),
        ),
      ),
    ),
  );
}
