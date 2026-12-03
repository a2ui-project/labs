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

// The value formats of the building blocks' arguments, from the
// `craft_building_blocks` blueprint (requirement 2 and each block's section).
// A literal outside its format silently takes the default, so the checker
// reports it.

/// A value format of the blueprint.
enum ValueFormat {
  /// A number of at least 0, in logical pixels.
  length('a length (a number of at least 0)'),

  /// An integer of at least 1.
  count('a count (an integer of at least 1)'),

  /// An integer from 1 to 6.
  level('a heading level (an integer from 1 to 6)'),

  /// Any number.
  number('a number'),

  /// A number greater than 0.
  positive('a number greater than 0'),

  /// `true` or `false`.
  boolean('a boolean'),

  /// A length, `"fill"` or `"hug"`.
  size('a length, "fill" or "hug"'),

  /// A length, `[vertical, horizontal]` or `[top, end, bottom, start]`.
  insets('a length, [vertical, horizontal] or [top, end, bottom, start]'),

  /// A length, or `{width: length, color: color}`.
  border('a length or {width: <length>, color: <color>}'),

  /// `#RRGGBB` or `#AARRGGBB`.
  color('a color ("#RRGGBB" or "#AARRGGBB")'),

  /// `YYYY-MM-DD`.
  date('a date ("YYYY-MM-DD")'),

  /// A string.
  string('a string'),

  /// A list.
  list('a list'),

  /// One of [argNames].
  name('a name');

  const ValueFormat(this.description);

  /// How messages describe it.
  final String description;
}

const List<String> _alignments = <String>[
  'topStart',
  'topCenter',
  'topEnd',
  'centerStart',
  'center',
  'centerEnd',
  'bottomStart',
  'bottomCenter',
  'bottomEnd',
];

const List<String> _mainAxis = <String>[
  'start',
  'end',
  'center',
  'spaceBetween',
  'spaceAround',
  'spaceEvenly',
];

const List<String> _crossAxis = <String>['start', 'center', 'end', 'stretch'];
const List<String> _directions = <String>['vertical', 'horizontal'];

/// The names an argument takes, by `Block.arg`.
const Map<String, List<String>> argNames = <String, List<String>>{
  'Row.mainAxisAlignment': _mainAxis,
  'Row.crossAxisAlignment': _crossAxis,
  'Column.mainAxisAlignment': _mainAxis,
  'Column.crossAxisAlignment': _crossAxis,
  'Stack.alignment': _alignments,
  'Box.alignment': _alignments,
  'ScrollView.direction': _directions,
  'LazyList.direction': _directions,
  'Text.variant': <String>['display', 'title', 'body', 'label', 'caption'],
  'Text.weight': <String>['regular', 'medium', 'semibold', 'bold'],
  'Text.align': <String>['start', 'center', 'end'],
  'Image.fit': <String>['contain', 'cover', 'fill', 'none', 'scaleDown'],
  'Divider.axis': <String>['horizontal', 'vertical'],
  'Button.variant': <String>['filled', 'tonal', 'outlined', 'text'],
  'TextInput.type': <String>[
    'text',
    'email',
    'number',
    'phone',
    'url',
    'password',
  ],
};

/// The format of each argument that has one, by `Block.arg`. Arguments of
/// the `text` format (`Text.text`, `TextInput.value`) take anything.
const Map<String, ValueFormat> argFormats = <String, ValueFormat>{
  'Row.gap': ValueFormat.length,
  'Row.width': ValueFormat.size,
  'Row.height': ValueFormat.size,
  'Column.gap': ValueFormat.length,
  'Column.width': ValueFormat.size,
  'Column.height': ValueFormat.size,
  'Stack.width': ValueFormat.size,
  'Stack.height': ValueFormat.size,
  'Box.width': ValueFormat.size,
  'Box.height': ValueFormat.size,
  'Box.minWidth': ValueFormat.length,
  'Box.maxWidth': ValueFormat.length,
  'Box.minHeight': ValueFormat.length,
  'Box.maxHeight': ValueFormat.length,
  'Box.padding': ValueFormat.insets,
  'Box.margin': ValueFormat.insets,
  'Box.color': ValueFormat.color,
  'Box.cornerRadius': ValueFormat.length,
  'Box.border': ValueFormat.border,
  'Box.clip': ValueFormat.boolean,
  'Box.flex': ValueFormat.count,
  'Box.opacity': ValueFormat.number,
  'Grid.minColumnWidth': ValueFormat.length,
  'Grid.gap': ValueFormat.length,
  'Grid.runGap': ValueFormat.length,
  'LazyList.items': ValueFormat.list,
  'LazyList.gap': ValueFormat.length,
  'LazyList.width': ValueFormat.size,
  'LazyList.height': ValueFormat.size,
  'Text.color': ValueFormat.color,
  'Text.maxLines': ValueFormat.count,
  'Text.level': ValueFormat.level,
  'Image.url': ValueFormat.string,
  'Image.label': ValueFormat.string,
  'Image.width': ValueFormat.size,
  'Image.height': ValueFormat.length,
  'Image.aspectRatio': ValueFormat.positive,
  'Icon.label': ValueFormat.string,
  'Icon.size': ValueFormat.length,
  'Icon.color': ValueFormat.color,
  'Divider.thickness': ValueFormat.length,
  'Divider.color': ValueFormat.color,
  'Button.label': ValueFormat.string,
  'TextInput.label': ValueFormat.string,
  'TextInput.placeholder': ValueFormat.string,
  'TextInput.maxLength': ValueFormat.count,
  'TextInput.invalid': ValueFormat.boolean,
  'Checkbox.value': ValueFormat.boolean,
  'Checkbox.label': ValueFormat.string,
  'Switch.value': ValueFormat.boolean,
  'Switch.label': ValueFormat.string,
  'Radio.value': ValueFormat.boolean,
  'Radio.label': ValueFormat.string,
  'Slider.value': ValueFormat.number,
  'Slider.label': ValueFormat.string,
  'Slider.min': ValueFormat.number,
  'Slider.max': ValueFormat.number,
  'Slider.steps': ValueFormat.count,
  'Select.value': ValueFormat.string,
  'Select.label': ValueFormat.string,
  'Select.options': ValueFormat.list,
  'Select.placeholder': ValueFormat.string,
  'DatePicker.value': ValueFormat.date,
  'DatePicker.label': ValueFormat.string,
  'DatePicker.min': ValueFormat.date,
  'DatePicker.max': ValueFormat.date,
};

/// The format of [block]'s [arg], or null when it takes anything.
ValueFormat? formatOf(String block, String arg) =>
    argNames.containsKey('$block.$arg')
    ? ValueFormat.name
    : argFormats['$block.$arg'];

final RegExp _color = RegExp(r'^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$');
final RegExp _date = RegExp(r'^(\d{4})-(\d{2})-(\d{2})$');

/// Whether [value] is a literal: a string, number or boolean, or a list or
/// map of literals.
bool isLiteral(Object? value) => switch (value) {
  String() || num() || bool() => true,
  final List<Object?> list => list.every(isLiteral),
  final Map<String, Object?> map => map.values.every(isLiteral),
  _ => false,
};

/// Why the literal [value] is outside the format of [block]'s [arg], or
/// null when it is inside it, isn't a literal, or the argument takes
/// anything.
String? literalProblem(String block, String arg, Object? value) {
  final ValueFormat? format = formatOf(block, arg);
  if (format == null || !isLiteral(value)) return null;
  final String key = '$block.$arg';
  if (format == ValueFormat.name) {
    final List<String> names = argNames[key]!;
    return value is String && names.contains(value)
        ? null
        : '${_show(value)} is not a $key; it takes '
              '${names.map((String n) => '"$n"').join(', ')}.';
  }
  return _fits(format, value!)
      ? null
      : '${_show(value)} is not ${format.description}, which $key takes.';
}

bool _isLength(Object? v) => v is num && v.isFinite && v >= 0;

bool _fits(ValueFormat format, Object value) => switch (format) {
  ValueFormat.length => _isLength(value),
  ValueFormat.count => value is int && value >= 1,
  ValueFormat.level => value is int && value >= 1 && value <= 6,
  ValueFormat.number => value is num && value.isFinite,
  ValueFormat.positive => value is num && value.isFinite && value > 0,
  ValueFormat.boolean => value is bool,
  ValueFormat.size => _isLength(value) || value == 'fill' || value == 'hug',
  ValueFormat.insets =>
    _isLength(value) ||
        (value is List<Object?> &&
            (value.length == 2 || value.length == 4) &&
            value.every(_isLength)),
  ValueFormat.border =>
    _isLength(value) ||
        (value is Map<String, Object?> &&
            value.keys.every(<String>{'width', 'color'}.contains) &&
            (!value.containsKey('width') || _isLength(value['width'])) &&
            (!value.containsKey('color') ||
                _fits(ValueFormat.color, value['color']!))),
  ValueFormat.color => value is String && _color.hasMatch(value),
  ValueFormat.date => value is String && _validDate(value),
  ValueFormat.string => value is String,
  ValueFormat.list => value is List<Object?>,
  ValueFormat.name => true,
};

bool _validDate(String s) {
  final Match? m = _date.firstMatch(s);
  if (m == null) return false;
  final int y = int.parse(m[1]!), mo = int.parse(m[2]!), d = int.parse(m[3]!);
  final DateTime t = DateTime.utc(y, mo, d);
  return t.year == y && t.month == mo && t.day == d;
}

String _show(Object? value) => value is String ? '"$value"' : '$value';
