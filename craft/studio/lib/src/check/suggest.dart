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

/// `Did you mean "x"?` for [name] among [candidates], or null when none is
/// close: a case-insensitive edit distance of at most a third of the length.
String? suggest(String name, Iterable<String> candidates) {
  String? best;
  int bestDistance = 1 << 30;
  final String lower = name.toLowerCase();
  for (final String c in candidates) {
    final int d = _distance(lower, c.toLowerCase());
    if (d < bestDistance) {
      best = c;
      bestDistance = d;
    }
  }
  if (best == null || bestDistance > (name.length / 3).ceil()) return null;
  return 'Did you mean "$best"?';
}

int _distance(String a, String b) {
  List<int> previous = List<int>.generate(b.length + 1, (int i) => i);
  for (int i = 1; i <= a.length; i++) {
    final List<int> current = List<int>.filled(b.length + 1, 0)..[0] = i;
    for (int j = 1; j <= b.length; j++) {
      final int cost = a.codeUnitAt(i - 1) == b.codeUnitAt(j - 1) ? 0 : 1;
      final int best = previous[j] + 1 < current[j - 1] + 1
          ? previous[j] + 1
          : current[j - 1] + 1;
      current[j] = best < previous[j - 1] + cost
          ? best
          : previous[j - 1] + cost;
    }
    previous = current;
  }
  return previous[b.length];
}

/// Advice for widget names that authors (and models) bring from Flutter or
/// HTML.
const Map<String, String> widgetAliases = <String, String>{
  'Container':
      'Use Box (padding, margin, color, cornerRadius, border, width, '
      'height).',
  'Padding': 'Use Box(padding: 16, child: ...).',
  'SizedBox': 'Use Box(width: ..., height: ...).',
  'Center': 'Use Box(alignment: "center", child: ...).',
  'Expanded': 'Use Box(flex: 1, child: ...) inside a Row or Column.',
  'Spacer': 'Use Box(flex: 1) inside a Row or Column.',
  'ListView':
      'Use LazyList(items: ..., builder: (item) => ...), or a Column '
      'inside a ScrollView.',
  'Card':
      'Use Box(padding: 16, cornerRadius: 12, border: {width: 1, color: '
      '"#FFDADCE0"}, child: ...).',
  'ElevatedButton': 'Use Button(child: Text(text: "..."), onPressed: ...).',
  'TextButton':
      'Use Button(variant: "text", child: Text(text: "..."), '
      'onPressed: ...).',
  'OutlinedButton':
      'Use Button(variant: "outlined", child: ..., onPressed: '
      '...).',
  'IconButton':
      'Use Button(variant: "text", label: "...", child: '
      'Icon(name: "..."), onPressed: ...).',
  'TextField': 'Use TextInput(value: ..., onChanged: ...).',
  'Input': 'Use TextInput(value: ..., onChanged: ...).',
  'Dropdown': 'Use Select(value: ..., options: [...], onChanged: ...).',
  'DropdownButton': 'Use Select(value: ..., options: [...], onChanged: ...).',
  'Toggle': 'Use Switch(value: ..., onChanged: ...).',
  'Wrap': 'Use Grid(minColumnWidth: ..., children: [...]).',
  'If':
      'In a list use `...if <condition>: <widget>`; elsewhere `switch '
      '<condition> { true: <widget>, default: Box() }`.',
  'Visibility':
      'In a list use `...if <condition>: <widget>`; elsewhere '
      '`switch <condition> { true: <widget>, default: Box() }`.',
};

/// Advice for argument names that authors bring from Flutter or HTML, by
/// `Block.arg` or by bare `arg`.
const Map<String, String> argAliases = <String, String>{
  'spacing': 'Use gap: 8 (Row, Column, Grid, LazyList).',
  'style':
      'There is no style; Text takes variant ("display", "title", '
      '"body", "label", "caption"), weight and color.',
  'fontSize': 'There is no fontSize; use Text(variant: ...).',
  'fontWeight': 'Use Text(weight: "medium" | "semibold" | "bold").',
  'onTap': 'Use onPressed on a Button.',
  'onClick': 'Use onPressed on a Button.',
  'decoration': 'Box takes color, border and cornerRadius directly.',
  'borderRadius': 'Use cornerRadius: 8.',
  'backgroundColor': 'Use color: on a Box.',
  'mainAxisSize': 'Use width/height: "fill", "hug" or a length.',
  'enabled': 'Pass absent as the handler to disable a control.',
  'disabled': 'Pass absent as the handler to disable a control.',
  'Text.value': 'Use text:.',
  'Text.label': 'Use text:.',
  'Button.text':
      'Use child: Text(text: "...") (label names it for assistive '
      'technology).',
  'Button.icon': 'Use child: Icon(name: "...") or a Row of an Icon and a Text.',
  'Icon.icon': 'Use name:.',
  'Image.src': 'Use url:.',
  'TextInput.hint': 'Use placeholder:.',
  'Select.items': 'Use options:.',
};
