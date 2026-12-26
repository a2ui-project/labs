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

// The skills teach what the checker accepts: every `craft` example of the
// template-author skill checks clean, and `init` writes its first one.

import 'dart:io';

import 'package:craft_studio/craft_check.dart';
import 'package:craft_studio/src/check/building_blocks.g.dart';
import 'package:craft_studio/src/scaffold.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support.dart';

final RegExp _craftBlock = RegExp(r'```craft\n(.*?)```', dotAll: true);

void main() {
  final String skill = File(
    'skills/craft-template-author/SKILL.md',
  ).readAsStringSync();
  final List<String> examples = <String>[
    for (final Match m in _craftBlock.allMatches(skill)) m.group(1)!,
  ];

  test('the skill has examples, the first of which init writes', () {
    expect(examples.length, greaterThanOrEqualTo(5));
    expect(examples.first, starterTemplate);
  });

  for (final (int i, String example) in examples.indexed) {
    test('example ${i + 1} checks clean', () {
      final Directory dir = projectWith(<String, String>{
        'main.craft': example,
        'tests.json': '{}',
      });
      addTearDown(() => dir.deleteSync(recursive: true));
      final CheckResult result = checkProject(CraftProject.load(dir.path));
      expect(result.diagnostics.map((Diagnostic d) => '$d'), isEmpty);
    });
  }

  test('the building block table lists every block', () {
    for (final String block in blockArgs.keys) {
      expect(
        skill,
        contains(RegExp('^\\| `$block` +\\|', multiLine: true)),
        reason: block,
      );
    }
  });
}
