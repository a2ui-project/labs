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

// An Image whose picture is still loading shows the placeholder
// (craft_building_blocks requirement 7). In its own file, because the
// network image client is created once per test isolate.

import 'dart:async';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../../harness.dart';

/// An HTTP client whose requests never complete.
class _HangingClient implements HttpClient {
  @override
  Future<HttpClientRequest> getUrl(Uri url) =>
      Completer<HttpClientRequest>().future;

  @override
  Object? noSuchMethod(Invocation invocation) => null;
}

void main() {
  testWidgets('the placeholder fills the box while the picture loads', (
    WidgetTester tester,
  ) async {
    await HttpOverrides.runZoned(() async {
      await render(
        tester,
        'widget root = Image(url: "https://example.com/slow.png", width: 120, height: 30);',
      );
      await tester.pump(const Duration(milliseconds: 100));
      expect(find.byType(Image), findsOneWidget);
      final Finder placeholder = find.byWidgetPredicate(
        (Widget w) => w is ColoredBox && w.color == const Color(0x1F000000),
      );
      expect(placeholder, findsOneWidget);
      expect(tester.getRect(placeholder), const Rect.fromLTWH(0, 0, 120, 30));
    }, createHttpClient: (SecurityContext? _) => _HangingClient());
  });
}
