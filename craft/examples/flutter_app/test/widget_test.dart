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

// The whole app: it loads the libraries (from the assets, and one as
// downloaded bytes), the agent fills the three screens, and the navigation
// switches between them. A library that fails to load shows why.

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:craft_example/src/app.dart';
import 'package:craft_example/src/craft_host.dart';
import 'package:craft_example/src/template_server.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

/// Starts the app with [download] and waits for it to load, outside the
/// test's fake clock, as the assets load.
Future<List<Object>> _startApp(
  WidgetTester tester, {
  DownloadLibrary? download,
}) async {
  final List<Object> errors = <Object>[];
  await tester.pumpWidget(
    CraftExampleApp(
      download: download,
      agentLatency: Duration.zero,
      onError: (String componentId, Object error) => errors.add(error),
    ),
  );
  final Finder loading = find.byType(CircularProgressIndicator);
  for (int i = 0; i < 100 && loading.evaluate().isNotEmpty; i++) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 20)),
    );
    await tester.pump();
  }
  expect(loading, findsNothing, reason: 'loaded');
  await tester.pumpAndSettle();
  return errors;
}

/// Serves [source] as the compiled library, whatever is asked for, compiled
/// under [limits].
DownloadLibrary _serve(String source, {CraftLimits? limits}) =>
    (LibraryName library) async =>
        encodeLibraryBlob(parseLibraryFile(source, limits: limits));

void main() {
  // Each test loads the assets anew, not from futures of an earlier test.
  setUp(rootBundle.clear);

  testWidgets('the app shows each screen', (WidgetTester tester) async {
    final List<Object> errors = await _startApp(tester);
    expect(find.text('UA 523'), findsOneWidget);
    expect(find.text('Delayed'), findsOneWidget);

    await tester.tap(find.text('Settings'));
    await tester.pumpAndSettle();
    expect(find.text('Push notifications'), findsOneWidget);

    await tester.tap(find.text('Request'));
    await tester.pumpAndSettle();
    expect(find.text('Access request'), findsOneWidget);

    await tester.tap(find.text('Flight'));
    await tester.pumpAndSettle();
    expect(find.text('UA 523'), findsOneWidget);
    expect(errors, isEmpty);
  });

  testWidgets('the downloaded bytes are what the form renders', (
    WidgetTester tester,
  ) async {
    final String source =
        await tester.runAsync(
              () => rootBundle.loadString('assets/templates/forms.craft'),
            )
            as String;
    final List<Object> errors = await _startApp(
      tester,
      download: _serve(
        source.replaceFirst('"Access request"', '"Access request v2"'),
      ),
    );
    await tester.tap(find.text('Request'));
    await tester.pumpAndSettle();
    expect(find.text('Access request v2'), findsOneWidget);
    expect(errors, isEmpty);
  });

  testWidgets('a corrupt download shows the decoding error', (
    WidgetTester tester,
  ) async {
    final Uint8List good =
        await tester.runAsync(
              () => FakeTemplateServer(rootBundle).download(formsLibrary),
            )
            as Uint8List;
    await _startApp(
      tester,
      download: (LibraryName library) async =>
          Uint8List.sublistView(good, 0, good.length ~/ 2),
    );
    expect(find.byType(ExampleScreens), findsNothing);
    expect(
      find.textContaining('Corrupt library (truncated) at byte'),
      findsOneWidget,
    );
  });

  testWidgets('a library beyond the limits shows which limit', (
    WidgetTester tester,
  ) async {
    final String deep = List<String>.filled(150, '[').join();
    await _startApp(
      tester,
      download: _serve(
        'import core; widget A = Text(text: $deep${']' * 150});',
        limits: CraftLimits(maxDepth: 200),
      ),
    );
    expect(
      find.textContaining('The library exceeds the maxDepth limit'),
      findsOneWidget,
    );
  });
}
