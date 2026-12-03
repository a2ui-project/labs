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

// The example app's flight card (craft/examples/flutter_app), end to end
// through the CLI: it checks clean, and renders without findings in every
// state, size and mode, with the layouts its template asks for.

// Each test starts the CLI, and most of them a Flutter render worker.
@Timeout(Duration(minutes: 5))
library;

import 'dart:convert';
import 'dart:io';

import 'package:craft_studio/craft_check.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:path/path.dart' as p;

import 'support.dart';

void main() {
  late Directory dir;
  setUp(() => dir = flightCardProject());
  tearDown(() => dir.deleteSync(recursive: true));

  test('checks without findings', () {
    final CheckResult result = checkProject(CraftProject.load(dir.path));
    expect(result.diagnostics.map((Diagnostic d) => '$d'), isEmpty);
  });

  test('renders every cell without findings', () async {
    final String out = p.join(dir.path, 'out');
    final ProcessResult render = await Process.run('dart', <String>[
      'run',
      'bin/craft_studio.dart',
      'render',
      dir.path,
      '--out',
      out,
      '--json',
    ]);
    expect(render.exitCode, 0, reason: '${render.stdout}${render.stderr}');
    final Map<String, Object?> index =
        jsonDecode(render.stdout as String) as Map<String, Object?>;
    expect(index['diagnostics'], isEmpty);
    expect(index['rendered'], 3 * 3 * 2);
    final Map<String, num> heights = <String, num>{
      for (final Map<String, Object?> c
          in (index['cells']! as List<Object?>).cast<Map<String, Object?>>())
        c['id']! as String: c['height']! as num,
    };
    for (final String id in heights.keys) {
      expect(File(p.join(out, '$id.png')).existsSync(), isTrue, reason: id);
    }
    // Phones stack the endpoints; wider frames put them side by side.
    expect(
      heights['on-time__compact__light'],
      greaterThan(heights['on-time__medium__light']!),
    );
    expect(
      heights['on-time__medium__light'],
      heights['on-time__expanded__light'],
    );
    // `$state` opens the details.
    expect(
      heights['delayed-details__expanded__light'],
      greaterThan(heights['on-time__expanded__light']!),
    );
    // Dark mode lays out the same.
    expect(
      heights['bound-cancelled__compact__dark'],
      heights['bound-cancelled__compact__light'],
    );
  });
}
