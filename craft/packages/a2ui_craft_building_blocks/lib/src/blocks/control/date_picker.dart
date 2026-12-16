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

// `DatePicker` (see the `craft_building_blocks` blueprint, requirements 8 and
// 9).

import 'package:material_ui/material_ui.dart';

import '../../block_args.dart';
import '../../values.dart';
import 'control.dart';
import 'field.dart';

/// Builds `DatePicker`.
Widget buildDatePicker(BuildContext context, BlockArgs args) {
  final DateTime? value = decodeDate(args['value']);
  final DateTime first = decodeDate(args['min']) ?? DateTime(1900);
  final DateTime last = decodeDate(args['max']) ?? DateTime(2100, 12, 31);
  final ValueChanged<Object>? onChanged = args.valueHandler('onChanged');
  final bool enabled = onChanged != null && !last.isBefore(first);
  final String? label = decodeString(args['label']);
  return onMaterial(
    context,
    fieldBox(
      label: label,
      enabled: enabled,
      field: (FocusNode focusNode, Key key) => Builder(
        key: key,
        builder: (BuildContext context) {
          final String shown = value == null
              ? ''
              : MaterialLocalizations.of(context).formatCompactDate(value);
          Future<void> pick() async {
            DateTime initial = value ?? DateTime.now();
            if (initial.isBefore(first)) initial = first;
            if (initial.isAfter(last)) initial = last;
            final DateTime? picked = await showDatePicker(
              context: context,
              // The nearest navigator, as for Select's menu, so that a host
              // that gives a pane its own navigator keeps the picker there.
              useRootNavigator: false,
              initialDate: initial,
              firstDate: first,
              lastDate: last,
            );
            if (picked != null && context.mounted) {
              onChanged!(encodeDate(picked));
            }
          }

          return Semantics(
            container: true,
            button: true,
            enabled: enabled,
            label: label,
            value: shown,
            child: InkWell(
              focusNode: focusNode,
              onTap: enabled ? pick : null,
              child: ExcludeSemantics(
                child: InputDecorator(
                  decoration: fieldDecoration(
                    context,
                  ).copyWith(enabled: enabled),
                  child: Text(shown, style: fieldStyle(), maxLines: 1),
                ),
              ),
            ),
          );
        },
      ),
    ),
  );
}
