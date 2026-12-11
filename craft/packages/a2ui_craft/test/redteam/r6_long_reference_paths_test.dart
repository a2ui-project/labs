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

// References with many parts: a reference has at most maxDepth parts, costs
// a step per 16 of them, and reading it stops at the first absent value
// without copying its parts.
import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:test/test.dart';

import 'redteam_support.dart';

void main() {
  test('a reference with more parts than maxDepth is rejected', () {
    within(1000, () {
      expect(
        () => parseLibraryFile(
          'import core;\nwidget Root = Text(text: data${'.a' * 450000});',
        ),
        throwsA(
          isA<ParserException>().having(
            (ParserException e) => e.limit,
            'limit',
            CraftLimit.maxDepth,
          ),
        ),
      );
    });
  });

  for (final String root in <String>['data', 'args.x', 'state.x']) {
    test('$root references of 99 parts in a loop', () {
      Expansion expand(int parts) => within(
        1000,
        runtimeOf('''
import core;
widget T {x: 1} = Column(children: [...for i in ${itemsOf(8000)}: Text(text: $root${'.a' * parts})]);
widget Root = T(x: 1);
''').expand,
      );
      final Expansion short = expand(1);
      // 99 parts in all: `args` and `state` are no part, `x` is one.
      final Expansion long = expand(root == 'data' ? 99 : 98);
      expect(short.errors, isEmpty);
      expect(long.errors, isEmpty);
      // A step per 16 parts of each of the 8,000 references.
      expect(long.steps - short.steps, 8000 * (99 ~/ 16));
    });
  }
}
