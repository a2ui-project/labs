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

import 'package:path/path.dart' as p;

/// The example app's template libraries (craft/examples/flutter_app).
final String exampleTemplates = p.normalize(
  p.join(
    Directory.current.path,
    '..',
    'examples',
    'flutter_app',
    'assets',
    'templates',
  ),
);

/// A temporary project with the example app's flight card: its `travel` and
/// `ui` libraries and the sample states of `fixtures/flight_card_tests.json`.
Directory flightCardProject() {
  final Directory dir = Directory.systemTemp.createTempSync('flight_card');
  for (final String library in <String>['travel.craft', 'ui.craft']) {
    File(p.join(exampleTemplates, library)).copySync(p.join(dir.path, library));
  }
  File(
    'test/fixtures/flight_card_tests.json',
  ).copySync(p.join(dir.path, 'tests.json'));
  return dir;
}

/// A temporary project with [files] (name → content).
Directory projectWith(Map<String, String> files) {
  final Directory dir = Directory.systemTemp.createTempSync('craft_project');
  for (final MapEntry<String, String> f in files.entries) {
    File(p.join(dir.path, f.key)).writeAsStringSync(f.value);
  }
  return dir;
}
