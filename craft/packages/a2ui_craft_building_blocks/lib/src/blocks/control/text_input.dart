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

// `TextInput` (see the `craft_building_blocks` blueprint, requirements 8 and
// 9).

import 'package:flutter/semantics.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../../block_args.dart';
import '../../values.dart';
import 'control.dart';
import 'field.dart';

const Map<String, TextInputType> _keyboards = <String, TextInputType>{
  'text': TextInputType.text,
  'email': TextInputType.emailAddress,
  'number': TextInputType.numberWithOptions(signed: true, decimal: true),
  'phone': TextInputType.phone,
  'url': TextInputType.url,
  'password': TextInputType.visiblePassword,
};

/// Builds `TextInput`.
Widget buildTextInput(BuildContext context, BlockArgs args) {
  final String? label = decodeString(args['label']);
  final ValueChanged<Object>? onChanged = args.valueHandler('onChanged');
  return onMaterial(
    context,
    fieldBox(
      label: label,
      enabled: onChanged != null,
      field: (FocusNode focusNode, Key key) => named(
        label,
        TextInputField(
          key: key,
          value: displayText(args['value']),
          placeholder: decodeString(args['placeholder']),
          type: decodeString(args['type']) ?? 'text',
          maxLength: decodePositiveInt(args['maxLength']),
          maxTextLength: args.maxTextLength,
          invalid: decodeBool(args['invalid']) ?? false,
          focusNode: focusNode,
          onChanged: onChanged,
        ),
      ),
    ),
  );
}

/// The field of `TextInput`: shows [value] when it changes (without moving
/// the caret when it already shows it) and reports edits to [onChanged].
class TextInputField extends StatefulWidget {
  /// Creates the field.
  const TextInputField({
    super.key,
    required this.value,
    required this.onChanged,
    this.placeholder,
    this.type = 'text',
    this.maxLength,
    this.maxTextLength = 8192,
    this.invalid = false,
    this.focusNode,
  });

  /// The text.
  final String value;

  /// Receives the text after each edit; null disables the field.
  final ValueChanged<String>? onChanged;

  /// Shown while the text is empty.
  final String? placeholder;

  /// The kind of text, a key of the keyboards; `password` hides it.
  final String type;

  /// The most characters the field accepts.
  final int? maxLength;

  /// The most UTF-16 code units the field accepts, whatever [maxLength]:
  /// the host's `maxTextLength`, so that no edit gives a value that the
  /// expansion rejects (see the `craft_limits` blueprint, requirement 11).
  final int maxTextLength;

  /// Whether the field shows (and announces) that its text is invalid.
  final bool invalid;

  /// The field's focus node, if it is given one.
  final FocusNode? focusNode;

  @override
  State<TextInputField> createState() => _TextInputFieldState();
}

class _TextInputFieldState extends State<TextInputField> {
  late final TextEditingController _controller = TextEditingController(
    text: widget.value,
  );

  @override
  void didUpdateWidget(TextInputField oldWidget) {
    super.didUpdateWidget(oldWidget);
    // Only a new value replaces the text, so edits that are not written back
    // survive a rebuild.
    if (widget.value != oldWidget.value && widget.value != _controller.text) {
      _controller.text = widget.value;
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final bool password = widget.type == 'password';
    final Widget field = TextField(
      controller: _controller,
      focusNode: widget.focusNode,
      style: fieldStyle(),
      decoration: fieldDecoration(
        context,
        hint: widget.placeholder,
        invalid: widget.invalid,
      ),
      keyboardType: _keyboards[widget.type] ?? TextInputType.text,
      obscureText: password,
      enableSuggestions: !password,
      autocorrect: !password,
      maxLength: widget.maxLength,
      maxLengthEnforcement: MaxLengthEnforcement.enforced,
      inputFormatters: <TextInputFormatter>[
        _CodeUnitLimit(widget.maxTextLength),
      ],
      enabled: widget.onChanged != null,
      onChanged: widget.onChanged,
    );
    return widget.invalid
        ? Semantics(
            validationResult: SemanticsValidationResult.invalid,
            child: field,
          )
        : field;
  }
}

/// Keeps a field's text within [max] UTF-16 code units: an edit beyond it is
/// cut at the limit, without splitting a surrogate pair.
class _CodeUnitLimit extends TextInputFormatter {
  _CodeUnitLimit(this.max);

  final int max;

  @override
  TextEditingValue formatEditUpdate(
    TextEditingValue oldValue,
    TextEditingValue newValue,
  ) {
    final String text = newValue.text;
    if (text.length <= max) return newValue;
    final bool splitsPair = (text.codeUnitAt(max - 1) & 0xFC00) == 0xD800;
    final int cut = splitsPair ? max - 1 : max;
    return TextEditingValue(
      text: text.substring(0, cut),
      selection: TextSelection.collapsed(
        offset: newValue.selection.end.clamp(0, cut),
      ),
    );
  }
}
