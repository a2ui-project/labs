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
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:my_app/settings.dart';

void main() {
  testWidgets('the key is read from the secure store once, and the key '
      'entry saves it there', (tester) async {
    FlutterSecureStorage.setMockInitialValues({keyName: 'old'});
    final ValueNotifier<String?> apiKey = (await tester.runAsync(loadApiKey))!;
    expect(apiKey.value, 'old');

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(body: KeyButton(apiKey: apiKey)),
      ),
    );
    await tester.tap(find.text('Add a key'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'API key'), 'new');
    await tester.tap(find.text('Save'));
    await tester.pumpAndSettle();

    expect(apiKey.value, 'new');
    expect(await tester.runAsync(() => keyStore.read(key: keyName)), 'new');
  });
}
