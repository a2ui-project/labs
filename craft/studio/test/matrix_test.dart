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

import 'package:a2ui_craft/a2ui_craft.dart' show WidthClass;
import 'package:craft_studio/craft_studio.dart';
import 'package:craft_studio/src/scaffold.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('every state at every named size in both modes, by default', () {
    expect(
      const CellFilter().cells(<String>['On time', 'b']).map((Cell c) => c.id),
      <String>[
        'on-time__compact__light',
        'on-time__medium__light',
        'on-time__expanded__light',
        'on-time__compact__dark',
        'on-time__medium__dark',
        'on-time__expanded__dark',
        'b__compact__light',
        'b__medium__light',
        'b__expanded__light',
        'b__compact__dark',
        'b__medium__dark',
        'b__expanded__dark',
      ],
    );
  });

  test('filters by state name or slug, size or width, and mode', () {
    final CellFilter filter = CellFilter.parse(
      states: 'on-time',
      sizes: 'expanded, 412',
      modes: 'dark',
    );
    expect(
      filter.cells(<String>['On time', 'b']).map((Cell c) => c.toJson()),
      <Object?>[
        <String, Object?>{
          'id': 'on-time__expanded__dark',
          'state': 'On time',
          'size': 'expanded',
          'width': 960,
          'mode': 'dark',
        },
        <String, Object?>{
          'id': 'on-time__412__dark',
          'state': 'On time',
          'size': '412',
          'width': 412,
          'mode': 'dark',
        },
      ],
    );
  });

  test('rejects unknown sizes, modes and states', () {
    expect(() => CellFilter.parse(sizes: 'huge'), throwsFormatException);
    expect(() => CellFilter.parse(sizes: '50'), throwsFormatException);
    expect(() => CellFilter.parse(modes: 'sepia'), throwsFormatException);
    expect(
      () => CellFilter.parse(states: 'c').cells(<String>['a']),
      throwsFormatException,
    );
  });

  test('each named size is in its own width class', () {
    expect(frameSizes.map((FrameSize f) => f.widthClass), <WidthClass>[
      WidthClass.compact,
      WidthClass.medium,
      WidthClass.expanded,
    ]);
  });

  test('init names the library after the directory', () {
    expect(starterLibraryName('ui/Leave Card'), 'leave_card');
    expect(starterLibraryName('ui/2fa-prompt'), 'fa_prompt');
    expect(starterLibraryName('ui/core'), 'main');
    expect(starterLibraryName('ui/__'), 'main');
  });

  test('distinct state names produce distinct cell ids', () {
    final List<Cell> cells = const CellFilter(
      sizes: <FrameSize>[FrameSize('compact', 380)],
      modes: <String>['light'],
    ).cells(<String>['on time', 'on-time']);
    expect(cells.map((Cell c) => c.id).toList(), <String>[
      'on-time__compact__light',
      'on-time-2__compact__light',
    ]);
  });
}
