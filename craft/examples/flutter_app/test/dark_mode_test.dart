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

// Every text and icon of the example's screens has WCAG AA contrast in the
// light and dark themes: the templates set no background that ignores the
// host's theme, and no text color that is readable in only one of them.

import 'dart:math' as math;

import 'package:a2ui_flutter/a2ui_flutter.dart';
import 'package:craft_example/src/fake_agent.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'support/harness.dart';

/// The WCAG contrast ratio of [a] and [b].
double _contrast(Color a, Color b) {
  final double la = a.computeLuminance(), lb = b.computeLuminance();
  return (math.max(la, lb) + 0.05) / (math.min(la, lb) + 0.05);
}

/// The opaque color painted behind [element]: the nearest opaque decoration,
/// colored box or material above it, else the scaffold's background.
Color _background(Element element) {
  Color? found;
  element.visitAncestorElements((Element e) {
    final Color? color = switch (e.widget) {
      DecoratedBox(decoration: BoxDecoration(:final Color color)) => color,
      ColoredBox(:final Color color) => color,
      Material(:final Color color, :final MaterialType type)
          when type != MaterialType.transparency =>
        color,
      _ => null,
    };
    if (color != null && color.a == 1) found = color;
    return found == null;
  });
  return found ?? Theme.of(element).scaffoldBackgroundColor;
}

/// Whether [style] is large text for WCAG: at least 18 pt (24 px), or 14 pt
/// (18.66 px) and bold.
bool _isLarge(TextStyle style) {
  final double size = style.fontSize!;
  final FontWeight weight = style.fontWeight ?? FontWeight.normal;
  return size >= 24 || (size >= 18.66 && weight.value >= FontWeight.bold.value);
}

/// Checks the texts and icons of the surface on screen against what is behind
/// them (WCAG AA): 4.5:1, or 3:1 for large text and for icons.
void _checkTexts(WidgetTester tester, String where) {
  int checked = 0;
  for (final Element e
      in find
          .descendant(
            of: find.byType(A2uiSurface),
            matching: find.byType(RichText),
          )
          .evaluate()) {
    final TextSpan span = (e.renderObject! as RenderParagraph).text as TextSpan;
    final String text = span.toPlainText();
    if (text.trim().isEmpty) continue;
    final TextStyle style = span.style!;
    final bool icon = e.findAncestorWidgetOfExactType<Icon>() != null;
    expect(
      _contrast(style.color!, _background(e)),
      greaterThanOrEqualTo(icon || _isLarge(style) ? 3 : 4.5),
      reason: '$where: "$text" in ${style.color}, ${style.fontSize} px',
    );
    checked += 1;
  }
  expect(checked, greaterThan(5), reason: where);
}

void main() {
  for (final String surface in <String>[
    Surfaces.flight,
    Surfaces.settings,
    Surfaces.form,
  ]) {
    for (final Brightness brightness in Brightness.values) {
      testWidgets('$surface: every text is readable, ${brightness.name}', (
        WidgetTester tester,
      ) async {
        final ExampleHarness h = await ExampleHarness.show(
          tester,
          surface,
          brightness: brightness,
        );
        _checkTexts(tester, '$surface, ${brightness.name}');
        if (surface == Surfaces.flight) {
          // Every status pill.
          for (final String status in <String>[
            'onTime',
            'boarding',
            'cancelled',
            'unknown',
          ]) {
            await h.agentWrites('/flight/status', status);
            _checkTexts(tester, '$status, ${brightness.name}');
          }
        }
        if (surface == Surfaces.form) {
          // The errors, shown once the empty form is submitted.
          await h.agentWrites('/request/owners', '');
          await tester.ensureVisible(find.text('Submit'));
          await tester.tap(find.text('Submit'));
          await tester.pumpAndSettle();
          expect(find.text('Add at least one owner.'), findsOneWidget);
          _checkTexts(tester, 'form errors, ${brightness.name}');
        }
        expect(h.errors, isEmpty);
      });
    }
  }
}
