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

import 'package:flutter/material.dart';

import 'assistant/app_actions.dart';
import 'assistant/app_catalog.dart';
import 'assistant/app_tools.dart';
import 'assistant/chat_session.dart';
import 'assistant/llm_client.dart';
import 'settings.dart';
import 'standing.dart';
import 'tasks.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final ValueNotifier<String?> apiKey = await loadApiKey();
  final store = TaskStore();
  runApp(
    FixtureApp(
      session: ChatSession(
        client: GeminiClient(
          apiKey: () => apiKey.value ?? '',
          tools: readTools(store),
        ),
        instructions: appInstructions,
        catalogs: [appCatalog],
        onAction: appActions(store),
      ),
      store: store,
      apiKey: apiKey,
    ),
  );
}
