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

/// A suggestion for a parser error at [line]:[column] (1-based) of [source],
/// from the text there: most mistakes are expressions the language doesn't
/// have.
String? parseHint(String source, int line, int column, String message) {
  final List<String> lines = source.split(RegExp('\r\n|\r|\n'));
  if (line < 1 || line > lines.length) return null;
  final String text = lines[line - 1];
  final int at = (column - 1).clamp(0, text.length);
  final String rest = text.substring(at);
  final String before = text.substring(0, at);

  if (rest.startsWith('&&') || rest.startsWith('||')) {
    return 'There is no && or ||: use and(a: x, b: y) and or(a: x, b: y).';
  }
  if (rest.startsWith('==') || rest.startsWith('!=')) {
    return 'There is no == or !=: use equals(a: x, b: y), notEquals(...) or '
        'switch x { "v": ..., default: ... }.';
  }
  if (rest.startsWith('!')) return 'There is no !: use not(value: x).';
  if (rest.startsWith('?')) {
    return 'There is no ternary: use switch condition { true: a, default: b }.';
  }
  if (rest.startsWith('=') &&
      !before.contains('set ') &&
      !before.contains('widget') &&
      !before.contains('let')) {
    return 'Arguments are written `name: value`. `=` appears only in '
        '`widget X = ...;`, `let x = ...` and `set state.x = ...`.';
  }
  if (rest.startsWith('+') ||
      rest.startsWith('*') ||
      rest.startsWith('/') ||
      RegExp(r'^-\s').hasMatch(rest)) {
    return 'There are no arithmetic operators: use add, subtract, multiply, '
        'divide(a: ..., b: ...), and concat(a: ..., b: ...) for text.';
  }
  if (rest.startsWith(r'$') || rest.startsWith('`')) {
    return r'There is no string interpolation: use concat(a: "Hi ", b: args.name).';
  }
  if (rest.startsWith('<') || rest.startsWith('>')) {
    return 'There are no comparison operators: use lessThan, greaterThan, '
        'lessThanOrEqual or greaterThanOrEqual(a: ..., b: ...).';
  }
  if (message.contains('Expected symbol "("')) {
    final Match? word =
        RegExp(r'(\w+)\s*$').firstMatch(before) ??
        RegExp(r'^\s*(\w+)').firstMatch(rest);
    final String name = word?.group(1) ?? '';
    return 'A bare name ("$name") is read as a call. A value is a literal, a '
        'reference (args.$name, state.$name, item.$name), a switch or a call '
        'Name(...); quote string keys of a switch or a map: "$name": ...';
  }
  if (message.contains('Expected symbol ";"')) {
    return 'Each declaration ends with `;` and has one root: wrap siblings in '
        'a Column or a Row.';
  }
  if (message.contains('Expected comma') ||
      message.contains('Expected symbol ")"') ||
      message.contains('Expected symbol "]"') ||
      message.contains('Expected symbol "}"')) {
    return 'Look for a missing comma or an unbalanced bracket just before '
        'here.';
  }
  if (message.contains('"widget"') || message.contains('"import"')) {
    return 'A library has `import name;` lines, then `widget Name = ...;` '
        'declarations (optionally `export widget`), nothing else.';
  }
  if (message.contains('Expected identifier') && rest.startsWith('{')) {
    return 'Initial state goes before `=`: widget X { open: false } = ...;';
  }
  return null;
}
