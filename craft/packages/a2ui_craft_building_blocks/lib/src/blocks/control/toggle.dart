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

// The footprint and label that the toggles (`Checkbox`, `Switch`, `Radio`)
// share.

import 'package:material_ui/material_ui.dart';

import '../../block_args.dart';
import '../../flex.dart';
import '../../layout.dart';
import '../../text_runs.dart';
import '../../values.dart';
import 'control.dart';
import 'field.dart';

/// The side of a Checkbox's and a Radio's square.
const double toggleSize = 40;

/// A toggle: [control] centered in exactly [size], followed by its `label`
/// as visible text when there is one; tapping the label does what [onTap]
/// does (toggling, or selecting a radio).
Widget toggleBlock(
  BuildContext context,
  BlockArgs args,
  Size size,
  VoidCallback? onTap,
  Widget control,
) {
  final Widget footprint = SizedBlock(
    width: Fixed(size.width),
    height: Fixed(size.height),
    child: Center(child: control),
  );
  final String? label = decodeString(args['label']);
  // Without a label the toggle keeps its fixed size in a Row; with one, it
  // shrinks like other content, its label wrapping.
  return FlexItem(
    role: label == null ? FlexRole.fixed : FlexRole.shrink,
    child: onMaterial(
      context,
      label == null
          ? footprint
          : MergeSemantics(
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: <Widget>[
                  footprint,
                  Flexible(
                    child: GestureDetector(
                      onTap: onTap,
                      excludeFromSemantics: true,
                      child: runText(
                        label,
                        style: fieldStyle().copyWith(
                          color: args.valueHandler('onChanged') == null
                              ? Theme.of(context).disabledColor
                              : null,
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
    ),
  );
}
