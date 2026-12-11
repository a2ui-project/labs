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

import 'package:a2ui_craft/src/regex.dart';
import 'package:test/test.dart';

void main() {
  // The size check rejects these patterns first; the compiler's own bound
  // backs it up, so that no size rule that undercounts can make a compile
  // run away. Without the bound they compile to a few thousand
  // instructions, so this test fails rather than running out of memory.
  for (final String pattern in <String>[
    'a{${4 * maxRegexSize}}',
    '(?:a{40}){100}',
  ]) {
    test('the compiler emits at most what a pattern of the largest size '
        'takes: $pattern', () {
      final CraftRegex regex = CraftRegex.uncheckedForTesting(pattern);
      expect(regex.size, greaterThan(maxRegexSize));
      expect(
        () => regex.search(RegexInput('a'), 0, RegexCaptures.none),
        throwsA(isA<StateError>()),
      );
    });
  }

  test('a pattern of the largest size compiles', () {
    final CraftRegex regex = CraftRegex('a{${maxRegexSize - 1}}');
    expect(regex.size, maxRegexSize);
    expect(regex.search(RegexInput('a'), 0, RegexCaptures.none), isNull);
  });
}
