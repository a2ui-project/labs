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

// Unit tests of the canonical JSON form for values the text format never
// produces; the conformance cases cover the rest.

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:a2ui_craft/model.dart';
import 'package:test/test.dart';

void main() {
  test('null and the missing value', () {
    expect(canonicalValue(null), isNull);
    expect(canonicalValue(missing), <String, Object?>{r'$': 'missing'});
    expect(canonicalValue(<Object?>[null, missing]), <Object?>[
      null,
      <String, Object?>{r'$': 'missing'},
    ]);
  });

  test('a value that is not a library value is an ArgumentError', () {
    expect(() => canonicalValue(Object()), throwsArgumentError);
    expect(() => canonicalValue(<Object, Object>{1: 'a'}), throwsArgumentError);
  });

  test('reference parts are copied', () {
    final List<Object> parts = <Object>['color'];
    final Map<String, Object?> form =
        canonicalValue(ThemeReference(parts))! as Map<String, Object?>;
    (form['parts']! as List<Object>).add('primary');
    expect(parts, <Object>['color']);
  });
}
