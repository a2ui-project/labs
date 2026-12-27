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

import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:my_app/assistant/app_actions.dart';
import 'package:my_app/assistant/app_catalog.dart';
import 'package:my_app/assistant/app_tools.dart';
import 'package:my_app/assistant/chat_session.dart';
import 'package:my_app/assistant/llm_client.dart';
import 'package:my_app/standing.dart';
import 'package:my_app/tasks.dart';

import 'fake_client.dart';

void main() {
  final String key = Platform.environment['A2UI_RECORD_KEY'] ?? '';
  // Not test/fixtures/sidebar.json: standing_test asserts on that hand fixture.
  final String out =
      Platform.environment['A2UI_RECORD_OUT'] ??
      '${Directory.systemTemp.path}/sidebar.json';

  testWidgets(
    'record the side panel',
    skip: key.isEmpty,
    timeout: const Timeout(Duration(minutes: 10)),
    (tester) async {
      // flutter_test answers every HTTP request with 400.
      HttpOverrides.global = null;
      WidgetController.hitTestWarningShouldBeFatal = true;
      parkPlatformChannels(tester);
      final store = TaskStore()
        ..tasks.add(const Task('Buy milk'))
        ..selected.value = {'Water plants'};
      final recorder = RecordingClient(
        GeminiClient(apiKey: () => key, tools: readTools(store)),
      );
      final session = ChatSession(
        client: recorder,
        instructions: appInstructions,
        catalogs: [appCatalog],
        onAction: appActions(store),
      );
      addTearDown(session.dispose);
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: ListScreen(
              session: session,
              store: store,
              apiKey: ValueNotifier(key),
            ),
          ),
        ),
      );
      await tester.tap(find.text('Assistant'));
      await tester.pump();
      do {
        await tester.runAsync(
          () => Future<void>.delayed(const Duration(milliseconds: 100)),
        );
        await tester.pump(const Duration(milliseconds: 100));
      } while (session.busy && session.errors.isEmpty);
      if (session.errors.isNotEmpty) {
        for (final List<String> reply in recorder.replies) {
          debugPrint(reply.join());
        }
      }
      expect(session.errors, isEmpty);
      expect(session.slot('sidebar').surface, isNotNull);

      // The idle timers of the HTTP client end.
      await tester.pump(const Duration(minutes: 1));
      File(out).writeAsStringSync(
        '${const JsonEncoder.withIndent('  ').convert(recorder)}\n',
      );
    },
  );

  testWidgets('in real time, a channel with no mock gets the answer that '
      'there is no plugin', (tester) async {
    await tester.runAsync(
      () => expectLater(
        const MethodChannel('no_mock').invokeMethod<void>('call'),
        throwsA(isA<MissingPluginException>()),
      ),
    );
  });

  testWidgets('a call that is not awaited on a channel with no mock does '
      'not fail a real-time wait', (tester) async {
    parkPlatformChannels(tester);
    await tester.pumpWidget(
      Builder(
        builder: (context) {
          const MethodChannel('no_mock').invokeMethod<void>('call');
          return const SizedBox();
        },
      ),
    );
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 100)),
    );
  });
}
