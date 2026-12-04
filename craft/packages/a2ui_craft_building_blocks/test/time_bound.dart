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

// Wall-time bounds of the tests that check work is bounded, as in the
// engine's test/support/time_bound.dart.

import 'environment_vm.dart'
    if (dart.library.js_interop) 'environment_web.dart';

/// Compiled to JavaScript or WebAssembly, tests run several times slower.
const bool onTheWeb =
    identical(1, 1.0) || bool.fromEnvironment('dart.tool.dart2wasm');

/// How many times slower than a developer machine the runner may be:
/// `CRAFT_TIME_SCALE`, by default 3 where `CI` is set and 1 elsewhere. A
/// browser has no environment, so there it is 1.
final double timeScale = _timeScale();

double _timeScale() {
  final String? given = environment('CRAFT_TIME_SCALE');
  if (given != null && given.isNotEmpty) {
    final double? scale = double.tryParse(given);
    if (scale == null || scale <= 0) {
      throw ArgumentError.value(
        given,
        'CRAFT_TIME_SCALE',
        'Not a positive number',
      );
    }
    return scale;
  }
  final String? ci = environment('CI');
  return ci != null && ci.isNotEmpty && ci != 'false' ? 3 : 1;
}

/// The wall time that work taking well under [milliseconds] on a developer
/// machine's VM may take here: times [timeScale], and five times more on the
/// web.
Duration timeBound(int milliseconds) => Duration(
  microseconds: (milliseconds * 1000 * timeScale * (onTheWeb ? 5 : 1)).round(),
);
