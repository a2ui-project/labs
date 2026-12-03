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

import 'dart:io';

import 'package:craft_studio/craft_studio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:path/path.dart' as p;

void main() {
  test(
    'FlutterWorker.start cleans up its jobs directory when the worker fails',
    () async {
      final Directory root = Directory.systemTemp.createTempSync(
        'render_client_test',
      );
      addTearDown(() => root.deleteSync(recursive: true));
      final Directory fakeHome = Directory(p.join(root.path, 'home'));
      File(p.join(fakeHome.path, 'tool', 'render_worker.dart'))
        ..createSync(recursive: true)
        ..writeAsStringSync('void main() { throw StateError("boom"); }');
      // The worker's jobs go to a temporary directory of the test's own.
      final Directory tmp = Directory(p.join(root.path, 'tmp'))..createSync();

      await IOOverrides.runZoned(
        () => expectLater(
          () => FlutterWorker.start(home: fakeHome.path),
          throwsA(isA<RenderUnavailable>()),
        ),
        getSystemTempDirectory: () => tmp,
      );
      expect(tmp.listSync(), isEmpty);
    },
    timeout: const Timeout(Duration(minutes: 5)),
  );
}
