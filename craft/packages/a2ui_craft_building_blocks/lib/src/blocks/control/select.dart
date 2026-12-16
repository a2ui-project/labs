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

import 'package:a2ui_craft/names.dart';
import 'package:material_ui/material_ui.dart';

import '../../block_args.dart';
import '../../values.dart';
import 'control.dart';
import 'field.dart';

/// The options of a `Select`: value and the text shown, by value, in their
/// first order.
Map<String, String> selectOptions(Object? options) {
  // Values that a template chooses: hashed as names (see NameMap).
  final Map<String, String> result = NameMap<String, String>();
  if (options is! List<Object?>) return result;
  for (final Object? option in options) {
    switch (option) {
      case final String value:
        result.putIfAbsent(value, () => value);
      case {'value': final String value, 'label': final String label}:
        result.putIfAbsent(value, () => label);
      case {'value': final String value}:
        result.putIfAbsent(value, () => value);
    }
  }
  return result;
}

/// Builds `Select`.
Widget buildSelect(BuildContext context, BlockArgs args) {
  final Map<String, String> options = selectOptions(args['options']);
  final Object? value = args['value'];
  final ValueChanged<Object>? onChanged = args.valueHandler('onChanged');
  final String? selected = options.containsKey(value) ? value! as String : null;
  final String? label = decodeString(args['label']);
  return onMaterial(
    context,
    fieldBox(
      label: label,
      enabled: onChanged != null,
      field: (FocusNode focusNode, Key key) => named(
        label,
        InputDecorator(
          key: key,
          decoration: fieldDecoration(
            context,
            hint: decodeString(args['placeholder']),
          ).copyWith(enabled: onChanged != null),
          isEmpty: selected == null,
          child: DropdownButtonHideUnderline(
            // DropdownButton's style replaces the inherited text style
            // instead of merging into it (as a Text's does), so merge it
            // here to keep the host's font. The Builder reads the style
            // under the Material that onMaterial may add.
            child: Builder(
              builder: (BuildContext context) => DropdownButton<String>(
                value: selected,
                focusNode: focusNode,
                isDense: true,
                isExpanded: true,
                style: DefaultTextStyle.of(context).style
                    .merge(fieldStyle())
                    .copyWith(color: Theme.of(context).colorScheme.onSurface),
                items: <DropdownMenuItem<String>>[
                  for (final MapEntry<String, String> option in options.entries)
                    DropdownMenuItem<String>(
                      value: option.key,
                      child: Text(option.value),
                    ),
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
    ),
  );
}
