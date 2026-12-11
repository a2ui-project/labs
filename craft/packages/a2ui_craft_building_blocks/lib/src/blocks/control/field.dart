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

import 'package:material_ui/material_ui.dart';

import '../../layout.dart';
import '../../values.dart';
import '../content/text.dart';
import '../shared.dart';
import 'control.dart';

/// The text style of fields.
TextStyle fieldStyle() {
  final TextVariant body = textVariants['body']!;
  return TextStyle(
    fontSize: body.size,
    height: body.lineHeight / body.size,
    letterSpacing: 0,
  );
}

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

/// A field's footprint: the available width, at least [controlHeight] tall
/// (taller when the text is scaled up).
Widget fieldBox(Widget child) => SizedBlock(
  width: const Fill(),
  minHeight: controlHeight,
  natural: const Size(fallbackExtent, 0),
  child: child,
);
