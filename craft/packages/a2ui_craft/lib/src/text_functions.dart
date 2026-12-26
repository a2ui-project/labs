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

import 'dart:typed_data';

import 'evaluator.dart';
import 'functions.dart';
import 'limits.dart';
import 'metered_function.dart';
import 'regex.dart';
import 'rfw/model.dart';

/// The standard functions on text, numbers in text and dates (see the
/// `craft_functions` blueprint, requirements 14 to 18).
final Map<String, LocalFunction> textFunctions = <String, LocalFunction>{
  'split': _metered(const <String>['value', 'separator'], _split),
  'join': MeteredFunction(
    arguments: const <String, FunctionArgType>{
      'list': FunctionArgType.list,
      'separator': FunctionArgType.string,
    },
    metered: (DynamicMap arguments, MeteredFunctionContext context) =>
        switch ((arguments['list'], arguments['separator'])) {
          (final List<Object?> list, final String separator) => _join(
            list,
            separator,
            WorkMeter(context)..count(separator.length),
          ),
          _ => null,
        },
  ),
  'replace': _metered(
    const <String>['value', 'search', 'replacement'],
    (List<String> a, WorkMeter meter) =>
        _replaceLiteral(a[0], a[1], a[2], meter),
  ),
  'regex': _regexFunction(
    const <String>['value', 'pattern'],
    (CraftRegex regex, List<String> a, WorkMeter meter) =>
        meter.search(regex, _Subject(a[0]), 0, RegexCaptures.none) != null,
  ),
  'regexFind': _regexFunction(const <String>['value', 'pattern'], (
    CraftRegex regex,
    List<String> a,
    WorkMeter meter,
  ) {
    final Int32List? match = meter.search(
      regex,
      _Subject(a[0]),
      0,
      RegexCaptures.match,
    );
    return match == null ? null : a[0].substring(match[0], match[1]);
  }),
  'regexCapture': _regexFunction(const <String>['value', 'pattern'], (
    CraftRegex regex,
    List<String> a,
    WorkMeter meter,
  ) {
    final Int32List? match = meter.search(
      regex,
      _Subject(a[0]),
      0,
      RegexCaptures.groups,
    );
    if (match == null) return null;
    return <Object>[
      for (int g = 1; g <= regex.groupCount; g += 1)
        match[2 * g] < 0
            ? missing
            : a[0].substring(match[2 * g], match[2 * g + 1]),
    ];
  }),
  'regexReplace': _regexFunction(
    const <String>['value', 'pattern', 'replacement'],
    (CraftRegex regex, List<String> a, WorkMeter meter) =>
        _replaceRegex(regex, a[0], a[2], meter),
  ),
  'toInt': _metered(const <String>['value'], (List<String> a, WorkMeter _) {
    final _Decimal? decimal = _Decimal.parse(a[0]);
    return decimal != null && decimal.isInteger ? decimal.toInteger() : null;
  }),
  'toNumber': _metered(
    const <String>['value'],
    (List<String> a, WorkMeter meter) => _Decimal.parse(a[0])?.toNumber(meter),
  ),
  'dateToDays': _strings(const <String>[
    'value',
  ], (List<String> a) => _days(a[0])),
  'daysToDate': LocalFunction(
    arguments: const <String, FunctionArgType>{'value': FunctionArgType.number},
    implementation: (DynamicMap arguments) => switch (arguments['value']) {
      final num days => _date(days),
      _ => null,
    },
  ),
  'daysBetween': _strings(const <String>['from', 'to'], (List<String> a) {
    final int? from = _days(a[0]);
    final int? to = _days(a[1]);
    return from == null || to == null ? null : to - from;
  }),
};

/// A function of string parameters [names]: absent unless every argument is
/// present.
LocalFunction _strings(
  List<String> names,
  Object? Function(List<String> arguments) compute,
) => LocalFunction(
  arguments: <String, FunctionArgType>{
    for (final String name in names) name: FunctionArgType.string,
  },
  implementation: (DynamicMap arguments) {
    final List<String> values = <String>[
      for (final String name in names)
        if (arguments[name] case final String value) value,
    ];
    return values.length == names.length ? compute(values) : null;
  },
);

/// Like [_strings], for a function whose work grows with its strings: it
/// first counts the code units of its arguments (see [WorkMeter]).
MeteredFunction _metered(
  List<String> names,
  Object? Function(List<String> arguments, WorkMeter meter) compute,
) => MeteredFunction(
  arguments: <String, FunctionArgType>{
    for (final String name in names) name: FunctionArgType.string,
  },
  metered: (DynamicMap arguments, MeteredFunctionContext context) {
    final List<String> values = <String>[
      for (final String name in names)
        if (arguments[name] case final String value) value,
    ];
    if (values.length < names.length) return null;
    final WorkMeter meter = WorkMeter(context)
      ..count(values.fold(0, (int sum, String v) => sum + v.length));
    return compute(values, meter);
  },
);

/// The search units of the regex functions (see the `craft_functions`
/// blueprint, requirement 16), counted before each search.
extension on WorkMeter {
  /// A search of [regex] in [value] from code point [start].
  Int32List? search(
    CraftRegex regex,
    _Subject value,
    int start,
    RegexCaptures captures,
  ) {
    final int groups = captures == RegexCaptures.groups ? regex.groupCount : 0;
    count(
      (regex.size + 1) *
          (groups + 1) *
          (value.text.length - value.offset(start) + 1),
    );
    return regex.search(value.input, start, captures);
  }
}

/// A value that the regex functions search, decoded into code points only
/// when a search, counted first, needs it.
final class _Subject {
  _Subject(this.text);

  final String text;

  late final RegexInput input = RegexInput(text);

  /// The UTF-16 offset of code point [start].
  int offset(int start) => start == 0 ? 0 : input.offsets[start];
}

// --- Split, join, replace ----------------------------------------------------

/// How `concat` and `join` show a value: a string as is, a number by
/// [numberToDisplayString], a boolean as `true` or `false`, anything else
/// (absent, a list, a map) as nothing.
String displayString(Object? value) => switch (value) {
  final String s => s,
  final num n => numberToDisplayString(n),
  final bool b => b ? 'true' : 'false',
  _ => '',
};

List<String> _split(List<String> a, WorkMeter meter) {
  final (String value, String separator) = (a[0], a[1]);
  final List<String> parts;
  if (separator.isEmpty) {
    final RegexInput input = RegexInput(value);
    parts = <String>[
      for (int i = 0; i < input.length; i += 1)
        value.substring(input.offsets[i], input.offsets[i + 1]),
    ];
  } else {
    parts = <String>[];
    int last = 0;
    for (final int at in _occurrences(value, separator)) {
      parts.add(value.substring(last, at));
      last = at + separator.length;
    }
    parts.add(value.substring(last));
  }
  for (final String part in parts) {
    meter.count(part.length);
  }
  return parts;
}

/// The starts of the non-overlapping occurrences of non-empty [search] in
/// [value], from left to right, in linear time (Knuth-Morris-Pratt).
List<int> _occurrences(String value, String search) {
  final Int32List fallback = Int32List(search.length);
  for (int i = 1, k = 0; i < search.length; i += 1) {
    while (k > 0 && search.codeUnitAt(i) != search.codeUnitAt(k)) {
      k = fallback[k - 1];
    }
    if (search.codeUnitAt(i) == search.codeUnitAt(k)) k += 1;
    fallback[i] = k;
  }
  final List<int> starts = <int>[];
  for (int i = 0, k = 0; i < value.length; i += 1) {
    while (k > 0 && value.codeUnitAt(i) != search.codeUnitAt(k)) {
      k = fallback[k - 1];
    }
    if (value.codeUnitAt(i) == search.codeUnitAt(k)) k += 1;
    if (k == search.length) {
      starts.add(i + 1 - k);
      k = 0;
    }
  }
  return starts;
}

/// Builds a result from left to right. Each part counts its code units on
/// [meter] and then fails with `stringTooLong` as soon as the result is
/// longer than `maxStringBytes` in UTF-8 (counted as [utf8Length] counts,
/// also across parts).
final class _Output {
  _Output(this.meter);

  final WorkMeter meter;
  final StringBuffer _buffer = StringBuffer();
  int _bytes = 0;
  bool _afterHighSurrogate = false;

  void write(String part) {
    meter.count(part.length);
    for (int i = 0; i < part.length; i += 1) {
      final int unit = part.codeUnitAt(i);
      final bool low = (unit & 0xFC00) == 0xDC00;
      // A low surrogate after a high one completes a 4-byte pair.
      _bytes += unit < 0x80
          ? 1
          : unit < 0x800
          ? 2
          : low && _afterHighSurrogate
          ? 1
          : 3;
      _afterHighSurrogate = (unit & 0xFC00) == 0xD800;
    }
    final int limit = meter.context.limits.maxStringBytes;
    if (_bytes > limit) {
      throw limitEvaluationError(
        CraftLimitException(
          CraftLimit.maxStringBytes,
          'A function result is longer than $limit bytes.',
        ),
      );
    }
    _buffer.write(part);
  }

  @override
  String toString() => _buffer.toString();
}

String _join(List<Object?> list, String separator, WorkMeter meter) {
  final _Output out = _Output(meter);
  for (int i = 0; i < list.length; i += 1) {
    if (i > 0) out.write(separator);
    out.write(displayString(list[i]));
  }
  return out.toString();
}

String _replaceLiteral(
  String value,
  String search,
  String replacement,
  WorkMeter meter,
) {
  final _Output out = _Output(meter);
  if (search.isEmpty) {
    final RegexInput input = RegexInput(value);
    for (int i = 0; i < input.length; i += 1) {
      out
        ..write(replacement)
        ..write(value.substring(input.offsets[i], input.offsets[i + 1]));
    }
    out.write(replacement);
    return out.toString();
  }
  int last = 0;
  for (final int at in _occurrences(value, search)) {
    out
      ..write(value.substring(last, at))
      ..write(replacement);
    last = at + search.length;
  }
  out.write(value.substring(last));
  return out.toString();
}

// --- Regex -------------------------------------------------------------------

/// A regex function of string parameters [names], the second being the
/// pattern: a present pattern that is not in the dialect fails with
/// `invalidArgument` whatever the other arguments, and compiling one counts
/// its size plus one units, and the ranges its classes list beyond the first
/// of each; otherwise the result is absent unless every
/// argument is present.
MeteredFunction _regexFunction(
  List<String> names,
  Object? Function(CraftRegex regex, List<String> arguments, WorkMeter meter)
  compute,
) => MeteredFunction(
  arguments: <String, FunctionArgType>{
    for (final String name in names) name: FunctionArgType.string,
  },
  metered: (DynamicMap arguments, MeteredFunctionContext context) {
    final Object? pattern = arguments['pattern'];
    if (pattern is! String) return null;
    final CraftRegex regex;
    try {
      regex = CraftRegex.cached(pattern);
    } on RegexSyntaxException catch (error) {
      throw EvaluationException(
        EvaluationErrorKind.invalidArgument,
        'The pattern "${truncated(pattern)}" is not in the regex '
        'dialect: $error',
      );
    }
    final WorkMeter meter = WorkMeter(context)
      ..count(regex.size + 1 + regex.classRanges);
    final List<String> values = <String>[
      for (final String name in names)
        if (arguments[name] case final String value) value,
    ];
    if (values.length < names.length) return null;
    return compute(regex, values, meter);
  },
);

/// Every match replaced, searching again where a match ends, or one code
/// point further after an empty match, as ECMAScript's global replace does.
String _replaceRegex(
  CraftRegex regex,
  String value,
  String replacement,
  WorkMeter meter,
) {
  final _Subject subject = _Subject(value);
  final _Output out = _Output(meter);
  int start = 0;
  int last = 0;
  do {
    final Int32List? match = meter.search(
      regex,
      subject,
      start,
      RegexCaptures.match,
    );
    if (match == null) break;
    out
      ..write(value.substring(last, match[0]))
      ..write(replacement);
    last = match[1];
    start =
        _codePointAt(subject.input, match[1]) + (match[0] == match[1] ? 1 : 0);
  } while (start <= subject.input.length);
  out.write(value.substring(last));
  return out.toString();
}

/// The index of the code point that starts at UTF-16 [offset].
int _codePointAt(RegexInput input, int offset) {
  int low = 0;
  int high = input.length;
  while (low < high) {
    final int mid = (low + high) >> 1;
    if (input.offsets[mid] < offset) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  return low;
}

// --- Numbers -----------------------------------------------------------------

/// Whether numbers are JavaScript numbers (dart2js).
const bool _jsNumbers = identical(1, 1.0);

final BigInt _minInteger = -(BigInt.one << 63);
final BigInt _maxInteger = (BigInt.one << 63) - BigInt.one;

/// A decimal number as written: `[+-]digits[.digits][e[+-]digits]`.
final class _Decimal {
  _Decimal(this.negative, this.digits, this.exponent, this.isInteger);

  final bool negative;

  /// The significant digits, without leading zeros (empty for zero).
  final String digits;

  /// The power of ten that [digits] (as an integer) is multiplied by.
  final int exponent;

  /// Whether it is written without a point or an exponent.
  final bool isInteger;

  /// Clamps exponents far beyond any finite or non-zero double.
  static const int _exponentClamp = 1000000000;

  static _Decimal? parse(String text) {
    int i = 0;
    final int n = text.length;
    bool isDigit(int at) =>
        at < n && text.codeUnitAt(at) >= 0x30 && text.codeUnitAt(at) <= 0x39;
    bool negative = false;
    if (i < n && (text[i] == '+' || text[i] == '-')) {
      negative = text[i] == '-';
      i += 1;
    }
    final int whole = i;
    while (isDigit(i)) {
      i += 1;
    }
    final String wholeDigits = text.substring(whole, i);
    String fraction = '';
    bool isInteger = true;
    if (i < n && text[i] == '.') {
      isInteger = false;
      final int start = i += 1;
      while (isDigit(i)) {
        i += 1;
      }
      fraction = text.substring(start, i);
    }
    if (wholeDigits.isEmpty && fraction.isEmpty) return null;
    int exponent = 0;
    if (i < n && (text[i] == 'e' || text[i] == 'E')) {
      isInteger = false;
      i += 1;
      bool negativeExponent = false;
      if (i < n && (text[i] == '+' || text[i] == '-')) {
        negativeExponent = text[i] == '-';
        i += 1;
      }
      if (!isDigit(i)) return null;
      while (isDigit(i)) {
        exponent = exponent * 10 + text.codeUnitAt(i) - 0x30;
        if (exponent > _exponentClamp) exponent = _exponentClamp;
        i += 1;
      }
      if (negativeExponent) exponent = -exponent;
    }
    if (i != n) return null;
    String digits = '$wholeDigits$fraction';
    exponent -= fraction.length;
    int first = 0;
    while (first < digits.length && digits.codeUnitAt(first) == 0x30) {
      first += 1;
    }
    int end = digits.length;
    while (end > first && digits.codeUnitAt(end - 1) == 0x30) {
      end -= 1;
      exponent += 1;
    }
    digits = digits.substring(first, end);
    return _Decimal(negative, digits, digits.isEmpty ? 0 : exponent, isInteger);
  }

  /// The integer for integer text in the 64-bit range, otherwise null.
  int? toInteger() {
    if (digits.isEmpty) return 0;
    if (digits.length + exponent > 19) return null;
    BigInt value = BigInt.parse(digits) * BigInt.from(10).pow(exponent);
    if (negative) value = -value;
    if (value < _minInteger || value > _maxInteger) return null;
    if (!_jsNumbers) return value.toInt();
    // On JavaScript, the nearest double.
    final double magnitude = _nearestDouble(value.abs(), BigInt.one);
    return (negative ? -magnitude : magnitude).toInt();
  }

  /// An integer for integer text in the 64-bit range, otherwise the nearest
  /// double, or null when that is infinite. Scaling by a power of ten counts
  /// one unit per digit of the power with [meter], before the work.
  num? toNumber(WorkMeter meter) {
    if (isInteger) {
      if (toInteger() case final int value) return value;
    }
    if (digits.isEmpty) return negative ? -0.0 : 0.0;
    final int magnitude = digits.length + exponent; // 10^(m-1) <= |x| < 10^m
    if (magnitude > 310) return null;
    if (magnitude < -324) return negative ? -0.0 : 0.0;
    // 800 digits decide the rounding: a digit 1 stands for any dropped
    // digits that are not all zero.
    String kept = digits;
    int scale = exponent;
    if (kept.length > 800) {
      scale += kept.length - 801;
      kept = '${kept.substring(0, 800)}1';
    }
    meter.count(scale.abs());
    final BigInt mantissa = BigInt.parse(kept);
    final BigInt ten = BigInt.from(10);
    final double value = scale >= 0
        ? _nearestDouble(mantissa * ten.pow(scale), BigInt.one)
        : _nearestDouble(mantissa, ten.pow(-scale));
    if (value.isInfinite) return null;
    return negative ? -value : value;
  }
}

/// The double nearest to [numerator] / [denominator] (both positive), ties to
/// even, computed exactly.
double _nearestDouble(BigInt numerator, BigInt denominator) {
  // 2^e <= numerator / denominator < 2^(e+1).
  int e = numerator.bitLength - denominator.bitLength;
  final bool below = e >= 0
      ? numerator < denominator << e
      : numerator << -e < denominator;
  if (below) e -= 1;
  if (e > 1023) return double.infinity;
  final int lsb = e - 52 < -1074 ? -1074 : e - 52;
  final BigInt scaledNumerator = lsb < 0 ? numerator << -lsb : numerator;
  final BigInt scaledDenominator = lsb > 0 ? denominator << lsb : denominator;
  BigInt quotient = scaledNumerator ~/ scaledDenominator;
  final BigInt remainder = scaledNumerator - quotient * scaledDenominator;
  final int half = (remainder << 1).compareTo(scaledDenominator);
  if (half > 0 || (half == 0 && quotient.isOdd)) quotient += BigInt.one;
  return quotient.toDouble() * _powerOfTwo(lsb);
}

/// 2^[exponent], exactly, for -1074 <= exponent <= 1023.
double _powerOfTwo(int exponent) => _powersOfTwo[exponent + 1074];

/// 2^-1074 to 2^1023, each exact, made once.
final List<double> _powersOfTwo = () {
  final List<double> powers = List<double>.filled(1023 + 1074 + 1, 1.0);
  for (int e = 1; e <= 1023; e += 1) {
    powers[1074 + e] = powers[1074 + e - 1] * 2;
  }
  for (int e = -1; e >= -1074; e -= 1) {
    powers[1074 + e] = powers[1074 + e + 1] / 2;
  }
  return powers;
}();

// --- Dates -------------------------------------------------------------------

/// The day number (days since 1970-01-01) of [text] when it is a
/// calendar-valid `YYYY-MM-DD` date, otherwise null.
int? _days(String text) {
  if (text.length != 10 || text[4] != '-' || text[7] != '-') return null;
  int? field(int start, int end) {
    int value = 0;
    for (int i = start; i < end; i += 1) {
      final int digit = text.codeUnitAt(i) - 0x30;
      if (digit < 0 || digit > 9) return null;
      value = value * 10 + digit;
    }
    return value;
  }

  final int? year = field(0, 4);
  final int? month = field(5, 7);
  final int? day = field(8, 10);
  if (year == null || month == null || day == null) return null;
  if (month < 1 || month > 12 || day < 1 || day > _monthLength(year, month)) {
    return null;
  }
  return _daysFromCivil(year, month, day);
}

bool _isLeap(int year) => year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);

int _monthLength(int year, int month) => switch (month) {
  2 => _isLeap(year) ? 29 : 28,
  4 || 6 || 9 || 11 => 30,
  _ => 31,
};

/// Days since 1970-01-01 in the proleptic Gregorian calendar (H. Hinnant's
/// algorithm, for years 0 to 9999).
int _daysFromCivil(int year, int month, int day) {
  final int y = month <= 2 ? year - 1 : year;
  final int era = (y >= 0 ? y : y - 399) ~/ 400;
  final int yearOfEra = y - era * 400;
  final int dayOfYear =
      (153 * (month + (month > 2 ? -3 : 9)) + 2) ~/ 5 + day - 1;
  final int dayOfEra =
      yearOfEra * 365 + yearOfEra ~/ 4 - yearOfEra ~/ 100 + dayOfYear;
  return era * 146097 + dayOfEra - 719468;
}

/// The first and last day numbers of `daysToDate`: 0000-01-01 and
/// 9999-12-31.
const int _firstDay = -719528;
const int _lastDay = 2932896;

/// The `YYYY-MM-DD` date of day number [days] when it is a whole number from
/// [_firstDay] to [_lastDay], otherwise null.
String? _date(num days) {
  if (days is double && days != days.truncateToDouble()) return null;
  if (days < _firstDay || days > _lastDay) return null;
  final int z = days.toInt() + 719468;
  final int era = (z >= 0 ? z : z - 146096) ~/ 146097;
  final int dayOfEra = z - era * 146097;
  final int yearOfEra =
      (dayOfEra - dayOfEra ~/ 1460 + dayOfEra ~/ 36524 - dayOfEra ~/ 146096) ~/
      365;
  final int dayOfYear =
      dayOfEra - (365 * yearOfEra + yearOfEra ~/ 4 - yearOfEra ~/ 100);
  final int mp = (5 * dayOfYear + 2) ~/ 153;
  final int day = dayOfYear - (153 * mp + 2) ~/ 5 + 1;
  final int month = mp < 10 ? mp + 3 : mp - 9;
  final int year = yearOfEra + era * 400 + (month <= 2 ? 1 : 0);
  String pad(int value, int width) => value.toString().padLeft(width, '0');
  return '${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}';
}
