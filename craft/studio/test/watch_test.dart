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

import 'dart:async';
import 'dart:io';

import 'package:craft_studio/craft_studio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:path/path.dart' as p;
import 'package:watcher/watcher.dart';

import 'support.dart';

void main() {
  test('watchProject keeps firing after onChange throws once', () async {
    final Directory dir = projectWith(<String, String>{
      'main.craft': 'import core; export widget A = Text(text: "1");',
    });
    addTearDown(() => dir.deleteSync(recursive: true));
    int calls = 0;
    final List<Object> errors = <Object>[];
    final Completer<void> second = Completer<void>();
    final StreamSubscription<WatchEvent> sub = await watchProject(dir.path, (
      List<String> _,
    ) async {
      calls += 1;
      if (calls == 1) throw StateError('transient read error');
      if (!second.isCompleted) second.complete();
    }, onError: (Object e, StackTrace _) => errors.add(e));
    addTearDown(sub.cancel);

    final File library = File(p.join(dir.path, 'main.craft'));
    library.writeAsStringSync(
      'import core; export widget A = Text(text: "2");',
    );
    await Future<void>.delayed(const Duration(milliseconds: 300));
    library.writeAsStringSync(
      'import core; export widget A = Text(text: "3");',
    );
    await second.future.timeout(const Duration(seconds: 5));
    expect(calls, greaterThanOrEqualTo(2));
    expect(errors, <Matcher>[isA<StateError>()]);
  });

  test('cancel stops a pending change', () async {
    final Directory dir = projectWith(<String, String>{
      'main.craft': 'import core; export widget A = Text(text: "1");',
    });
    addTearDown(() => dir.deleteSync(recursive: true));
    int calls = 0;
    final StreamSubscription<WatchEvent> sub = await watchProject(
      dir.path,
      (List<String> _) async => calls += 1,
    );
    File(
      p.join(dir.path, 'main.craft'),
    ).writeAsStringSync('import core; export widget A = Text(text: "2");');
    // Let the watcher see the write, then cancel inside the quiet time.
    await Future<void>.delayed(const Duration(milliseconds: 50));
    await sub.cancel();
    await Future<void>.delayed(const Duration(milliseconds: 300));
    expect(calls, 0);
  });
}
