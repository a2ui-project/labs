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

// The footprint and style that the fields (`TextInput`, `Select`,
// `DatePicker`) share.

import 'package:flutter/rendering.dart' show OverflowBoxFit;
import 'package:material_ui/material_ui.dart';

import '../../layout.dart';
import '../../text_runs.dart';
import '../../values.dart';
import '../content/text.dart';
import '../shared.dart';
import 'control.dart';

/// The text style of fields, and of toggles' labels.
TextStyle fieldStyle() => variantStyle(textVariants['body']!);

/// The text style of a `Text` variant.
TextStyle variantStyle(TextVariant variant) => TextStyle(
  fontSize: variant.size,
  height: variant.lineHeight / variant.size,
  letterSpacing: 0,
  fontWeight: variant.weight,
);

/// The decoration of a field, with the error color when [invalid].
InputDecoration fieldDecoration(
  BuildContext context, {
  String? hint,
  bool invalid = false,
}) {
  final OutlineInputBorder? error = invalid
      ? OutlineInputBorder(
          borderSide: BorderSide(color: Theme.of(context).colorScheme.error),
        )
      : null;
  return InputDecoration(
    isDense: true,
    contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
    border: const OutlineInputBorder(),
    enabledBorder: error,
    focusedBorder: error,
    hintText: hint,
    counterText: '',
  );
}

/// The gap between a field's visible label and the field.
const double fieldLabelGap = 4;

/// A field's footprint: the available width, at least [controlHeight] tall
/// (taller when the text is scaled up); with [label], the label is shown
/// above the field, and tapping it gives the field the focus.
///
/// [field] builds the field with the focus node it must use, and puts [key]
/// on the widget whose state must survive a label that comes or goes.
Widget fieldBox({
  required String? label,
  required bool enabled,
  required Widget Function(FocusNode focusNode, Key key) field,
}) => SizedBlock(
  width: const Fill(),
  minHeight: controlHeight,
  natural: const Size(fallbackExtent, 0),
  child: _Field(label: label, enabled: enabled, field: field),
);

class _Field extends StatefulWidget {
  const _Field({
    required this.label,
    required this.enabled,
    required this.field,
  });

  final String? label;
  final bool enabled;
  final Widget Function(FocusNode focusNode, Key key) field;

  @override
  State<_Field> createState() => _FieldState();
}

class _FieldState extends State<_Field> {
  final FocusNode _focusNode = FocusNode();

  // Moves the field's state, such as the text being edited, along when the
  // label comes or goes and the tree above the field changes.
  final GlobalKey _fieldKey = GlobalKey();

  @override
  void dispose() {
    _focusNode.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final Widget field = widget.field(_focusNode, _fieldKey);
    final String? label = widget.label;
    return label == null ? field : _labelled(context, label, field);
  }

  // Like an unlabelled field, which keeps its minimum height, a labelled one
  // keeps its natural height in a parent too short for it.
  Widget _labelled(BuildContext context, String label, Widget field) =>
      OverflowBox(
        maxHeight: double.infinity,
        fit: OverflowBoxFit.deferToChild,
        alignment: AlignmentDirectional.topStart,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: <Widget>[
            // The field itself is named by the label (requirement 9).
            ExcludeSemantics(
              child: GestureDetector(
                onTap: widget.enabled ? _focusNode.requestFocus : null,
                child: runText(
                  label,
                  style: variantStyle(textVariants['label']!).copyWith(
                    color: widget.enabled
                        ? null
                        : Theme.of(context).disabledColor,
                  ),
                ),
              ),
            ),
            const SizedBox(height: fieldLabelGap),
            ConstrainedBox(
              constraints: const BoxConstraints(minHeight: controlHeight),
              child: field,
            ),
          ],
        ),
      );
}
