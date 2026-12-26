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

// The Flutter half of `craft-studio render`: the CLI runs
//   CRAFT_STUDIO_JOBS=<dir> flutter test tool/render_worker.dart
// and puts render jobs in <dir> (see lib/src/render/worker.dart).

import 'dart:io';

import 'package:craft_studio/src/render/worker.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('craft-studio render worker', (WidgetTester tester) async {
    final String? jobs = Platform.environment['CRAFT_STUDIO_JOBS'];
    if (jobs == null) return;
    await runWorker(
      tester,
      jobs,
      parentPid: int.tryParse(
        Platform.environment['CRAFT_STUDIO_PARENT_PID'] ?? '',
      ),
    );
  }, timeout: Timeout.none);
}
