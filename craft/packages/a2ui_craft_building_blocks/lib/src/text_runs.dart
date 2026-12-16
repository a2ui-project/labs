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

// How the blocks lay out text so that its lines are bounded (see the
// `craft_building_blocks` blueprint, requirement 7).

import 'package:flutter/widgets.dart';

/// The longest run, in UTF-16 code units, that a block gives the framework
/// to lay out without a break opportunity.
const int maxTextRun = 64;

/// The lines a text shows beyond its line breaks and one per [unitsPerLine]
/// code units.
const int extraLines = 8;

/// The code units for each line a text shows beyond its line breaks and
/// [extraLines].
const int unitsPerLine = 4;

/// The most lines a block shows of [text]: its line breaks, [extraLines]
/// and one for each [unitsPerLine] of its code units, so that a text in a
/// box too narrow for a character lays out lines in proportion to its
/// length divided by [unitsPerLine], not to its length.
int maxTextLines(String text) {
  int breaks = 0;
  for (int i = 0; i < text.length; i++) {
    final int unit = text.codeUnitAt(i);
    if ((unit >= 0x0A && unit <= 0x0D) ||
        unit == 0x85 ||
        unit == 0x2028 ||
        unit == 0x2029) {
      breaks += 1;
    }
  }
  return breaks + extraLines + (text.length + unitsPerLine - 1) ~/ unitsPerLine;
}

/// The zero-width space that [breakLongRuns] inserts: a break opportunity
/// in every line breaker (UAX #14, rule LB8).
const String _zwsp = '\u200B';

/// Whether [unit] ends a run: the white space that line breakers break
/// after, and the zero-width space. No-break spaces (U+00A0, U+2007,
/// U+202F) and joiners do not.
bool _endsRun(int unit) =>
    (unit >= 0x09 && unit <= 0x0D) ||
    unit == 0x20 ||
    unit == 0x85 ||
    unit == 0x1680 ||
    (unit >= 0x2000 && unit <= 0x2006) ||
    (unit >= 0x2008 && unit <= 0x200B) ||
    unit == 0x2028 ||
    unit == 0x2029 ||
    unit == 0x205F ||
    unit == 0x3000;

/// [text] with a zero-width space after each [maxTextRun] code units of a
/// run without white space, at the first grapheme cluster boundary there,
/// so that breaking a word longer than a line takes time in proportion to
/// the text. A cluster ends a run only when it is all white space (a space
/// with a combining mark does not); a cluster longer than [maxTextRun] (such
/// as a chain of joined emoji or of Hangul jamo) is broken inside, between
/// code points. The text itself is returned when it has no such run.
String breakLongRuns(String text) {
  if (!_mayHaveLongRun(text)) return text;
  final StringBuffer out = StringBuffer();
  int run = 0;
  bool inserted = false;
  void add(String part) {
    if (run >= maxTextRun) {
      out.write(_zwsp);
      inserted = true;
      run = 0;
    }
    run += part.length;
    out.write(part);
  }

  for (final String cluster in text.characters) {
    if (cluster.codeUnits.every(_endsRun)) {
      run = 0;
      out.write(cluster);
    } else if (cluster.length <= maxTextRun) {
      add(cluster);
    } else {
      cluster.runes.map(String.fromCharCode).forEach(add);
    }
  }
  return inserted ? out.toString() : text;
}

/// Whether [text] may have a run longer than [maxTextRun]: a white space
/// code unit ends a run here only when it cannot share a cluster with its
/// neighbors (every code point that extends a cluster or prepends to one is
/// U+0300 or above).
bool _mayHaveLongRun(String text) {
  if (text.length <= maxTextRun) return false;
  int run = 0;
  for (int i = 0; i < text.length; i++) {
    final bool ends =
        _endsRun(text.codeUnitAt(i)) &&
        (i == 0 || text.codeUnitAt(i - 1) < 0x300) &&
        (i + 1 == text.length || text.codeUnitAt(i + 1) < 0x300);
    run = ends ? 0 : run + 1;
    if (run > maxTextRun) return true;
  }
  return false;
}

/// A [Text] of [text] as [breakLongRuns] gives it, announced as [text],
/// showing at most [maxLines] and [maxTextLines] lines, the last ending with
/// an ellipsis when text is cut.
Text runText(
  String text, {
  TextStyle? style,
  TextAlign? textAlign,
  int? maxLines,
}) {
  final String shown = breakLongRuns(text);
  final int bound = maxTextLines(text);
  return Text(
    shown,
    style: style,
    textAlign: textAlign,
    maxLines: maxLines == null || maxLines > bound ? bound : maxLines,
    overflow: TextOverflow.ellipsis,
    semanticsLabel: identical(shown, text) ? null : text,
  );
}
