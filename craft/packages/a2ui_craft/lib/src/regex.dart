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

/// The regex dialect of the standard functions (see the `craft_functions`
/// blueprint, requirement 15): a parser and a Pike VM whose time is linear in
/// the value for a given pattern, and which behaves identically on every
/// platform because it never uses the platform's `RegExp`.
library;

import 'dart:typed_data';

/// The longest pattern, in code points.
const int maxRegexPatternCodePoints = 256;

/// The largest pattern size (see [CraftRegex.size]).
const int maxRegexSize = 1000;

/// A pattern that is not in the dialect.
final class RegexSyntaxException implements Exception {
  /// A rejection at code point [position] of the pattern, explained by
  /// [message].
  const RegexSyntaxException(this.message, this.position);

  /// Why the pattern is rejected.
  final String message;

  /// The index, in code points, where the pattern is rejected.
  final int position;

  @override
  String toString() => 'Invalid pattern at code point $position: $message';
}

/// A value decoded into code points, as the matcher reads it.
final class RegexInput {
  /// Decodes [text]; a lone surrogate is a code point of its own.
  factory RegexInput(String text) {
    final Int32List points = Int32List(text.length);
    final Int32List offsets = Int32List(text.length + 1);
    int count = 0;
    for (int i = 0; i < text.length; i += 1) {
      offsets[count] = i;
      final int unit = text.codeUnitAt(i);
      if (unit >= 0xD800 && unit <= 0xDBFF && i + 1 < text.length) {
        final int next = text.codeUnitAt(i + 1);
        if (next >= 0xDC00 && next <= 0xDFFF) {
          points[count++] = 0x10000 + ((unit - 0xD800) << 10) + (next - 0xDC00);
          i += 1;
          continue;
        }
      }
      points[count++] = unit;
    }
    offsets[count] = text.length;
    return RegexInput._(
      text,
      Int32List.sublistView(points, 0, count),
      Int32List.sublistView(offsets, 0, count + 1),
    );
  }

  RegexInput._(this.text, this.codePoints, this.offsets);

  /// The value.
  final String text;

  /// The code points of [text].
  final Int32List codePoints;

  /// The UTF-16 offset of each code point, and the length of [text] last.
  final Int32List offsets;

  /// The number of code points.
  int get length => codePoints.length;
}

/// How much of a match [CraftRegex.search] reports.
enum RegexCaptures {
  /// Only whether there is a match.
  none,

  /// The bounds of the match.
  match,

  /// The bounds of the match and of every capturing group.
  groups,
}

/// A parsed pattern, compiled when it is first searched, so that a caller
/// can count the compile's work (in proportion to [size]) before it is done.
final class CraftRegex {
  CraftRegex._(this.size, this.groupCount, this.classRanges, this._root);

  /// Parses [pattern].
  ///
  /// Throws a [RegexSyntaxException] when it is not in the dialect.
  factory CraftRegex(String pattern) => CraftRegex._parse(pattern, true);

  /// [pattern] parsed without the check of its size, so that tests can reach
  /// the compiler's own bound on what it emits.
  factory CraftRegex.uncheckedForTesting(String pattern) =>
      CraftRegex._parse(pattern, false);

  factory CraftRegex._parse(String pattern, bool checkSize) {
    // Each code point is one or two code units: reject before decoding.
    if (pattern.length > 2 * maxRegexPatternCodePoints) _tooLong();
    final Int32List codePoints = RegexInput(pattern).codePoints;
    if (codePoints.length > maxRegexPatternCodePoints) _tooLong();
    final _Parser parser = _Parser(codePoints);
    final _Node root = parser.parse();
    final int size = root.size;
    if (checkSize && size > maxRegexSize) {
      throw const RegexSyntaxException(
        'The pattern has a size above $maxRegexSize.',
        0,
      );
    }
    return CraftRegex._(size, parser.groups, parser.classRanges, root);
  }

  /// [CraftRegex.new] for [pattern], or the same parse (or failure) as a
  /// recent call, so that a loop over one pattern parses it once.
  ///
  /// Throws a [RegexSyntaxException] when it is not in the dialect.
  static CraftRegex cached(String pattern) {
    Object? found = _recent.remove(pattern);
    if (found == null) {
      try {
        found = CraftRegex(pattern);
      } on RegexSyntaxException catch (error) {
        found = error;
      }
    }
    _recent[pattern] = found;
    if (_recent.length > _recentLimit) _recent.remove(_recent.keys.first);
    if (found is RegexSyntaxException) throw found;
    return found as CraftRegex;
  }

  static const int _recentLimit = 64;
  static final Map<String, Object> _recent = <String, Object>{};

  static Never _tooLong() => throw const RegexSyntaxException(
    'The pattern is longer than $maxRegexPatternCodePoints code points.',
    maxRegexPatternCodePoints,
  );

  /// The size of the pattern, as the blueprint defines it: the work of a
  /// search is proportional to it times the length of the value.
  final int size;

  /// The number of capturing groups.
  final int groupCount;

  /// The ranges that the atoms of its character classes list beyond the
  /// first of each class, which parsing it builds and sorts.
  final int classRanges;

  final _Node _root;

  late final _Program _program = _Compiler.compile(_root);

  /// The leftmost match in [input] that starts at code point [start] or
  /// later, or null.
  ///
  /// The result has two UTF-16 offsets (start and end) per group, the whole
  /// match being group 0, and -1 for a group that did not participate; with
  /// [RegexCaptures.none] it is empty and with [RegexCaptures.match] it has
  /// only group 0.
  Int32List? search(RegexInput input, int start, RegexCaptures captures) {
    final int slots = switch (captures) {
      RegexCaptures.none => 0,
      RegexCaptures.match => 2,
      RegexCaptures.groups => 2 * (groupCount + 1),
    };
    final Int32List? found = _PikeVm(_program, input, slots).run(start);
    if (found == null) return null;
    return Int32List.fromList(<int>[
      for (final int slot in found) slot < 0 ? -1 : input.offsets[slot],
    ]);
  }
}

// --- Syntax ------------------------------------------------------------------

/// [size] capped at one above [maxRegexSize], which is all a check against
/// it needs, so that sizes never overflow.
int _capped(int size) => size > maxRegexSize ? maxRegexSize + 1 : size;

sealed class _Node {
  /// The size that the blueprint defines, or [maxRegexSize] + 1 when it is
  /// larger.
  int get size;

  /// Whether the node can match the empty string.
  bool get nullable;
}

final class _Empty extends _Node {
  @override
  int get size => 0;
  @override
  bool get nullable => true;
}

/// A set of code points, as sorted, disjoint, non-adjacent inclusive ranges.
final class _Set extends _Node {
  _Set(this.ranges);

  final Int32List ranges;

  bool contains(int c) {
    int low = 0;
    int high = ranges.length ~/ 2 - 1;
    while (low <= high) {
      final int mid = (low + high) >> 1;
      if (c < ranges[2 * mid]) {
        high = mid - 1;
      } else if (c > ranges[2 * mid + 1]) {
        low = mid + 1;
      } else {
        return true;
      }
    }
    return false;
  }

  @override
  int get size => 1;
  @override
  bool get nullable => false;
}

enum _AssertKind { start, end, wordBoundary, notWordBoundary }

final class _Assert extends _Node {
  _Assert(this.kind);

  final _AssertKind kind;

  @override
  int get size => 1;
  @override
  bool get nullable => true;
}

final class _Concat extends _Node {
  _Concat(this.items);

  final List<_Node> items;

  @override
  int get size => items.fold(0, (int sum, _Node n) => _capped(sum + n.size));
  @override
  bool get nullable => items.every((_Node n) => n.nullable);
}

final class _Alt extends _Node {
  _Alt(this.branches);

  final List<_Node> branches;

  @override
  int get size => branches.fold(
    branches.length - 1,
    (int sum, _Node n) => _capped(sum + n.size),
  );
  @override
  bool get nullable => branches.any((_Node n) => n.nullable);
}

final class _Group extends _Node {
  _Group(this.child, this.index);

  final _Node child;

  /// The capturing group's number, or null for `(?:`.
  final int? index;

  @override
  int get size => _capped(child.size + 1);
  @override
  bool get nullable => child.nullable;
}

final class _Repeat extends _Node {
  _Repeat(
    this.child,
    this.min,
    this.max,
    this.greedy,
    this.firstGroup,
    this.lastGroup,
  );

  final _Node child;
  final int min;

  /// The upper bound, or null when unbounded.
  final int? max;
  final bool greedy;

  /// The capturing groups inside [child], from [firstGroup] to [lastGroup];
  /// none when [lastGroup] < [firstGroup].
  final int firstGroup;
  final int lastGroup;

  @override
  int get size {
    // Both factors are capped (a bound at 100,000), so the product fits.
    final int upper = _capped(max ?? min + 1);
    return _capped(child.size * (upper < 1 ? 1 : upper) + 1);
  }

  @override
  bool get nullable => min == 0 || child.nullable;
}

const int _maxCodePoint = 0x10FFFF;

const List<int> _digit = <int>[0x30, 0x39];
const List<int> _word = <int>[0x30, 0x39, 0x41, 0x5A, 0x5F, 0x5F, 0x61, 0x7A];

/// ECMAScript's WhiteSpace and LineTerminator.
const List<int> _space = <int>[
  0x09, 0x0D, 0x20, 0x20, 0xA0, 0xA0, 0x1680, 0x1680, 0x2000, 0x200A, //
  0x2028, 0x2029, 0x202F, 0x202F, 0x205F, 0x205F, 0x3000, 0x3000, //
  0xFEFF, 0xFEFF,
];

/// What `.` excludes.
const List<int> _lineTerminators = <int>[
  0x0A, 0x0A, 0x0D, 0x0D, 0x2028, 0x2029, //
];

/// The characters that an identity escape may escape outside a class.
const String _syntaxCharacters = r'^$\.*+?()[]{}|/';

bool _isSyntax(int c) =>
    c < 0x80 && _syntaxCharacters.contains(String.fromCharCode(c));

bool _isWordChar(int c) =>
    (c >= 0x30 && c <= 0x39) ||
    (c >= 0x41 && c <= 0x5A) ||
    c == 0x5F ||
    (c >= 0x61 && c <= 0x7A);

// The sets of the class escapes, made once: they are never changed.
final Int32List _digitSet = _normalize(_digit);
final Int32List _notDigit = _complement(_digitSet);
final Int32List _wordSet = _normalize(_word);
final Int32List _notWord = _complement(_wordSet);
final Int32List _spaceSet = _normalize(_space);
final Int32List _notSpace = _complement(_spaceSet);
final Int32List _notLineTerminator = _complement(_normalize(_lineTerminators));

/// Sorts and merges [ranges] (pairs of inclusive bounds).
Int32List _normalize(List<int> ranges) {
  final List<(int, int)> pairs = <(int, int)>[
    for (int i = 0; i < ranges.length; i += 2) (ranges[i], ranges[i + 1]),
  ]..sort(((int, int) a, (int, int) b) => a.$1.compareTo(b.$1));
  final List<int> merged = <int>[];
  for (final (int low, int high) in pairs) {
    if (merged.isNotEmpty && low <= merged.last + 1) {
      if (high > merged.last) merged.last = high;
    } else {
      merged
        ..add(low)
        ..add(high);
    }
  }
  return Int32List.fromList(merged);
}

/// The complement of normalized [ranges] over every code point.
Int32List _complement(Int32List ranges) {
  final List<int> out = <int>[];
  int next = 0;
  for (int i = 0; i < ranges.length; i += 2) {
    if (ranges[i] > next) out.addAll(<int>[next, ranges[i] - 1]);
    next = ranges[i + 1] + 1;
  }
  if (next <= _maxCodePoint) out.addAll(<int>[next, _maxCodePoint]);
  return Int32List.fromList(out);
}

final class _Parser {
  _Parser(this.source);

  final Int32List source;
  int position = 0;

  /// The capturing groups opened so far.
  int groups = 0;

  /// The ranges that the atoms of character classes denote beyond the first
  /// of each class: the work of building their sets (see [CraftRegex.size]).
  int classRanges = 0;

  bool get atEnd => position >= source.length;
  int get current => source[position];

  Never fail(String message, [int? at]) =>
      throw RegexSyntaxException(message, at ?? position);

  bool accept(int c) {
    if (!atEnd && current == c) {
      position += 1;
      return true;
    }
    return false;
  }

  _Node parse() {
    final _Node root = disjunction();
    if (!atEnd) fail('Unmatched ")".');
    return root;
  }

  _Node disjunction() {
    final List<_Node> branches = <_Node>[alternative()];
    while (accept(0x7C)) {
      branches.add(alternative());
    }
    return branches.length == 1 ? branches.single : _Alt(branches);
  }

  _Node alternative() {
    final List<_Node> items = <_Node>[];
    while (!atEnd && current != 0x7C && current != 0x29) {
      items.add(term());
    }
    return switch (items.length) {
      0 => _Empty(),
      1 => items.single,
      _ => _Concat(items),
    };
  }

  _Node term() {
    final int start = position;
    final int groupsBefore = groups;
    final _Node? assertion = this.assertion();
    if (assertion != null) {
      if (_atQuantifier) fail('An assertion cannot be repeated.');
      return assertion;
    }
    final _Node atom = this.atom();
    if (!_atQuantifier) return atom;
    final int quantifierAt = position;
    final (int min, int? max) = quantifier();
    final bool greedy = !accept(0x3F);
    if (_atQuantifier) fail('Nothing to repeat.');
    if (max != null && max < min) {
      fail('The bounds of a quantifier are out of order.', quantifierAt);
    }
    if (atom.nullable) {
      fail('A repeated expression must not match the empty string.', start);
    }
    return _Repeat(atom, min, max, greedy, groupsBefore + 1, groups);
  }

  bool get _atQuantifier =>
      !atEnd &&
      (current == 0x2A ||
          current == 0x2B ||
          current == 0x3F ||
          current == 0x7B);

  _Node? assertion() {
    if (accept(0x5E)) return _Assert(_AssertKind.start);
    if (accept(0x24)) return _Assert(_AssertKind.end);
    if (current == 0x5C && position + 1 < source.length) {
      final int next = source[position + 1];
      if (next == 0x62 || next == 0x42) {
        position += 2;
        return _Assert(
          next == 0x62 ? _AssertKind.wordBoundary : _AssertKind.notWordBoundary,
        );
      }
    }
    return null;
  }

  (int, int?) quantifier() {
    final int open = position;
    final int c = current;
    position += 1;
    switch (c) {
      case 0x2A:
        return (0, null);
      case 0x2B:
        return (1, null);
      case 0x3F:
        return (0, 1);
    }
    final int min = number(open);
    if (accept(0x7D)) return (min, min);
    if (!accept(0x2C)) fail('Invalid quantifier.', open);
    if (accept(0x7D)) return (min, null);
    final int max = number(open);
    if (!accept(0x7D)) fail('Invalid quantifier.', open);
    return (min, max);
  }

  /// Decimal digits, clamped far above any bound within [maxRegexSize].
  int number(int quantifierAt) {
    final int start = position;
    int value = 0;
    while (!atEnd && current >= 0x30 && current <= 0x39) {
      value = value * 10 + current - 0x30;
      if (value > 100000) value = 100000;
      position += 1;
    }
    if (position == start) fail('Invalid quantifier.', quantifierAt);
    return value;
  }

  _Node atom() {
    final int c = current;
    switch (c) {
      case 0x2E:
        position += 1;
        return _Set(_notLineTerminator);
      case 0x28:
        return group();
      case 0x5B:
        return characterClass();
      case 0x5C:
        position += 1;
        return _Set(escape(inClass: false));
      case 0x2A || 0x2B || 0x3F:
        fail('Nothing to repeat.');
      case 0x29 || 0x5D || 0x7B || 0x7D:
        fail('"${String.fromCharCode(c)}" must be escaped.');
    }
    return _Set(_single(literal()));
  }

  /// The code point at [position], which must not be a lone surrogate.
  int literal() {
    final int c = current;
    if (c >= 0xD800 && c <= 0xDFFF) fail('A lone surrogate.');
    position += 1;
    return c;
  }

  static Int32List _single(int c) => Int32List.fromList(<int>[c, c]);

  _Node group() {
    final int open = position;
    position += 1;
    int? index;
    if (accept(0x3F)) {
      if (!accept(0x3A)) {
        fail(
          'Only (?: groups are allowed: no lookaround, names or flags.',
          open,
        );
      }
    } else {
      index = groups += 1;
    }
    final _Node child = disjunction();
    if (!accept(0x29)) fail('Unterminated group.', open);
    return _Group(child, index);
  }

  _Node characterClass() {
    final int open = position;
    position += 1;
    final bool negated = accept(0x5E);
    final List<int> ranges = <int>[];
    while (true) {
      if (atEnd) fail('Unterminated character class.', open);
      if (accept(0x5D)) break;
      final int lowAt = position;
      final Int32List low = classAtom();
      if (!atEnd &&
          current == 0x2D &&
          position + 1 < source.length &&
          source[position + 1] != 0x5D) {
        position += 1;
        final int highAt = position;
        final Int32List high = classAtom();
        if (!_isSingle(low) || !_isSingle(high)) {
          fail('A class escape cannot bound a range.', lowAt);
        }
        if (low[0] > high[0]) fail('A range is out of order.', highAt);
        ranges.addAll(<int>[low[0], high[0]]);
      } else {
        ranges.addAll(low);
      }
    }
    // A character or a range lists one range, a class escape those of its
    // set; a class counts those beyond its first.
    if (ranges.length > 2) classRanges += ranges.length ~/ 2 - 1;
    final Int32List set = _normalize(ranges);
    return _Set(negated ? _complement(set) : set);
  }

  static bool _isSingle(Int32List set) => set.length == 2 && set[0] == set[1];

  Int32List classAtom() {
    if (accept(0x5C)) return escape(inClass: true);
    return _single(literal());
  }

  /// The set that the escape after a backslash denotes.
  Int32List escape({required bool inClass}) {
    final int at = position - 1;
    if (atEnd) fail(r'A pattern cannot end with "\".', at);
    final int c = current;
    position += 1;
    switch (c) {
      case 0x64: // d
        return _digitSet;
      case 0x44: // D
        return _notDigit;
      case 0x77: // w
        return _wordSet;
      case 0x57: // W
        return _notWord;
      case 0x73: // s
        return _spaceSet;
      case 0x53: // S
        return _notSpace;
      case 0x74: // t
        return _single(0x09);
      case 0x6E: // n
        return _single(0x0A);
      case 0x76: // v
        return _single(0x0B);
      case 0x66: // f
        return _single(0x0C);
      case 0x72: // r
        return _single(0x0D);
      case 0x30: // 0
        if (!atEnd && current >= 0x30 && current <= 0x39) {
          fail('Octal escapes are not allowed.', at);
        }
        return _single(0);
      case 0x78: // x
        return _single(_notSurrogate(hex(2, at), at));
      case 0x75: // u
        if (!accept(0x7B)) return _single(_notSurrogate(hex(4, at), at));
        final int start = position;
        int value = 0;
        while (!atEnd && _hexValue(current) >= 0) {
          value = value * 16 + _hexValue(current);
          if (value > _maxCodePoint) fail('A code point is too large.', at);
          position += 1;
        }
        if (position == start || !accept(0x7D)) {
          fail(r'Invalid \u{...} escape.', at);
        }
        return _single(_notSurrogate(value, at));
    }
    if (_isSyntax(c) || (inClass && c == 0x2D)) return _single(c);
    fail('The escape of "${String.fromCharCode(c)}" is not allowed.', at);
  }

  int _notSurrogate(int code, int at) {
    if (code >= 0xD800 && code <= 0xDFFF) {
      fail('Surrogate code points are not allowed.', at);
    }
    return code;
  }

  int hex(int digits, int at) {
    int value = 0;
    for (int i = 0; i < digits; i += 1) {
      if (atEnd || _hexValue(current) < 0) fail('Invalid hex escape.', at);
      value = value * 16 + _hexValue(current);
      position += 1;
    }
    return value;
  }

  static int _hexValue(int c) {
    if (c >= 0x30 && c <= 0x39) return c - 0x30;
    if (c >= 0x41 && c <= 0x46) return c - 0x41 + 10;
    if (c >= 0x61 && c <= 0x66) return c - 0x61 + 10;
    return -1;
  }
}

// --- Program -----------------------------------------------------------------

const int _opChar = 0;
const int _opAssert = 1;
const int _opSplit = 2;
const int _opJump = 3;
const int _opSave = 4;
const int _opReset = 5;
const int _opMatch = 6;

/// Instructions as parallel arrays: an opcode and two operands each.
final class _Program {
  _Program(this.ops, this.a, this.b, this.sets);

  final Int32List ops;
  final Int32List a;
  final Int32List b;
  final List<_Set> sets;

  int get length => ops.length;
}

final class _Compiler {
  final List<int> _ops = <int>[];
  final List<int> _a = <int>[];
  final List<int> _b = <int>[];
  final List<_Set> _sets = <_Set>[];

  /// `save 0; root; save 1; match`.
  static _Program compile(_Node root) {
    final _Compiler c = _Compiler()
      .._emit(_opSave, 0)
      .._node(root)
      .._emit(_opSave, 1)
      .._emit(_opMatch);
    return _Program(
      Int32List.fromList(c._ops),
      Int32List.fromList(c._a),
      Int32List.fromList(c._b),
      c._sets,
    );
  }

  int get _next => _ops.length;

  /// At most 3 instructions per unit of size, plus the 3 around the root:
  /// the size rules charge each construct for what it emits.
  static const int _maxLength = 3 * maxRegexSize + 3;

  int _emit(int op, [int a = 0, int b = 0]) {
    if (_ops.length >= _maxLength) {
      throw StateError(
        'A pattern of size at most $maxRegexSize compiled to '
        'more than $_maxLength instructions.',
      );
    }
    _ops.add(op);
    _a.add(a);
    _b.add(b);
    return _ops.length - 1;
  }

  void _node(_Node node) {
    switch (node) {
      case _Empty():
        break;
      case _Set():
        _sets.add(node);
        _emit(_opChar, _sets.length - 1);
      case _Assert(:final _AssertKind kind):
        _emit(_opAssert, kind.index);
      case _Concat(:final List<_Node> items):
        items.forEach(_node);
      case _Alt(:final List<_Node> branches):
        final List<int> jumps = <int>[];
        for (int i = 0; i < branches.length - 1; i += 1) {
          final int split = _emit(_opSplit, _next + 1);
          _node(branches[i]);
          jumps.add(_emit(_opJump));
          _b[split] = _next;
        }
        _node(branches.last);
        for (final int jump in jumps) {
          _a[jump] = _next;
        }
      case _Group(:final _Node child, :final int? index):
        if (index != null) _emit(_opSave, 2 * index);
        _node(child);
        if (index != null) _emit(_opSave, 2 * index + 1);
      case _Repeat():
        _repeat(node);
    }
  }

  /// One iteration; as in ECMAScript, it first clears the captures inside.
  void _iteration(_Repeat node) {
    if (node.lastGroup >= node.firstGroup) {
      _emit(_opReset, 2 * node.firstGroup, 2 * node.lastGroup + 2);
    }
    _node(node.child);
  }

  /// Points [split] at [body] first when greedy, at [out] first when lazy.
  void _target(int split, int body, int out, bool greedy) {
    _a[split] = greedy ? body : out;
    _b[split] = greedy ? out : body;
  }

  void _repeat(_Repeat node) {
    for (int i = 0; i < node.min; i += 1) {
      _iteration(node);
    }
    final int? max = node.max;
    if (max == null) {
      final int loop = _emit(_opSplit);
      _iteration(node);
      _emit(_opJump, loop);
      _target(loop, loop + 1, _next, node.greedy);
      return;
    }
    final List<int> splits = <int>[];
    for (int i = node.min; i < max; i += 1) {
      splits.add(_emit(_opSplit));
      _iteration(node);
    }
    for (final int split in splits) {
      _target(split, split + 1, _next, node.greedy);
    }
  }
}

// --- Matcher -----------------------------------------------------------------

/// A list of threads, at most one per instruction, in priority order.
final class _Threads {
  _Threads(int size)
    : pcs = Int32List(size),
      caps = List<Int32List?>.filled(size, null);

  final Int32List pcs;
  final List<Int32List?> caps;
  int length = 0;
}

/// A Pike VM: it runs all threads in lockstep over the input, in priority
/// order, keeping at most one thread per instruction, so a search takes time
/// proportional to the program's length times the input's.
final class _PikeVm {
  _PikeVm(this.program, this.input, this.slots)
    : _marks = Int32List(program.length),
      _stackPcs = Int32List(program.length * 2 + 1),
      _stackCaps = List<Int32List?>.filled(program.length * 2 + 1, null),
      _none = Int32List(0);

  final _Program program;
  final RegexInput input;
  final int slots;
  final Int32List _marks;
  final Int32List _stackPcs;
  final List<Int32List?> _stackCaps;
  final Int32List _none;
  int _generation = 0;

  /// The slots of the highest-priority leftmost match (code point indices),
  /// or null.
  Int32List? run(int start) {
    final Int32List codePoints = input.codePoints;
    final int length = codePoints.length;
    final Int32List ops = program.ops;
    final Int32List operands = program.a;
    final List<_Set> sets = program.sets;
    _Threads current = _Threads(program.length);
    _Threads next = _Threads(program.length);
    _generation += 1;
    _add(current, 0, _fresh(), start);
    Int32List? matched;
    for (int position = start; ; position += 1) {
      if (current.length == 0 && (matched != null || position > length)) {
        break;
      }
      next.length = 0;
      _generation += 1;
      final int c = position < length ? codePoints[position] : -1;
      for (int i = 0; i < current.length; i += 1) {
        final int pc = current.pcs[i];
        if (ops[pc] == _opMatch) {
          // Lower-priority threads are cut.
          matched = current.caps[i];
          if (slots == 0) return matched;
          break;
        }
        if (c >= 0 && sets[operands[pc]].contains(c)) {
          _add(next, pc + 1, current.caps[i]!, position + 1);
        }
      }
      if (matched == null && position < length) {
        _add(next, 0, _fresh(), position + 1);
      }
      final _Threads swap = current;
      current = next;
      next = swap;
    }
    return matched;
  }

  Int32List _fresh() =>
      slots == 0 ? _none : (Int32List(slots)..fillRange(0, slots, -1));

  /// Adds to [list], in priority order, the threads that [pc] reaches at
  /// [position] without reading, unless an earlier thread holds their
  /// instruction.
  void _add(_Threads list, int pc, Int32List caps, int position) {
    final Int32List ops = program.ops;
    final Int32List a = program.a;
    final Int32List b = program.b;
    int top = 0;
    _stackPcs[top] = pc;
    _stackCaps[top++] = caps;
    while (top > 0) {
      top -= 1;
      final int at = _stackPcs[top];
      Int32List current = _stackCaps[top]!;
      if (_marks[at] == _generation) continue;
      _marks[at] = _generation;
      switch (ops[at]) {
        case _opJump:
          _stackPcs[top] = a[at];
          _stackCaps[top++] = current;
        case _opSplit:
          _stackPcs[top] = b[at];
          _stackCaps[top++] = current;
          _stackPcs[top] = a[at];
          _stackCaps[top++] = current;
        case _opSave:
          final int slot = a[at];
          if (slot < slots) {
            current = Int32List.fromList(current)..[slot] = position;
          }
          _stackPcs[top] = at + 1;
          _stackCaps[top++] = current;
        case _opReset:
          final int end = b[at] < slots ? b[at] : slots;
          if (a[at] < end) {
            current = Int32List.fromList(current)..fillRange(a[at], end, -1);
          }
          _stackPcs[top] = at + 1;
          _stackCaps[top++] = current;
        case _opAssert:
          if (_holds(_AssertKind.values[a[at]], position)) {
            _stackPcs[top] = at + 1;
            _stackCaps[top++] = current;
          }
        default:
          list.pcs[list.length] = at;
          list.caps[list.length++] = current;
      }
    }
  }

  bool _holds(_AssertKind kind, int position) {
    final Int32List codePoints = input.codePoints;
    bool word(int i) =>
        i >= 0 && i < codePoints.length && _isWordChar(codePoints[i]);
    return switch (kind) {
      _AssertKind.start => position == 0,
      _AssertKind.end => position == codePoints.length,
      _AssertKind.wordBoundary => word(position - 1) != word(position),
      _AssertKind.notWordBoundary => word(position - 1) == word(position),
    };
  }
}
