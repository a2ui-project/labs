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

/// Times updates of the scenarios in `scenarios.dart` and compares median
/// times taken moments apart on the same machine, as A2UI's timing cases
/// do, rather than against limits in milliseconds:
///
/// - growth: the time of an update at 4n divided by that at n. A cost in
///   proportion to n gives about 4; `maxRatio` tells it from the square.
/// - reuse: the time of an update with reuse divided by that of the same
///   update expanding everything (`incremental: false`).
///
/// Each update expands the root once, as a view does, and the lazy list
/// also expands the outputs a view shows.
///
/// The tests are tagged `performance`, which `dart_test.yaml` skips unless
/// the `performance` preset is selected: `dart test -P performance`.
@Tags(<String>['performance'])
@TestOn('vm')
library;

import 'package:test/test.dart';

import 'scenarios.dart';

void main() {
  group('growth', () {
    test('a list with one row changing', () {
      _expectRatio(
        _updates(listScenario(1000)),
        _updates(listScenario(250)),
        8,
        what: 'an update at 1000 rows against 250',
      );
    });

    test('a form with one keystroke', () {
      _expectRatio(
        _updates(formScenario(180)),
        _updates(formScenario(45)),
        8,
        what: 'a keystroke at 180 fields against 45',
      );
    });

    test('a deep template chain', () {
      // The path of each node is as long as its depth, so updating the
      // innermost template of n grows with n squared: up to 16 at four
      // times the depth (9 to 13 measured, idle or loaded). Bookkeeping that
      // grew with the depth at every level would grow with its cube, up to
      // 64; the limit is halfway between, on a log scale. Load on the
      // machine slows the deeper chain more, so this compares the fastest
      // runs.
      _expectRatio(
        _updates(chainScenario(300)),
        _updates(chainScenario(75)),
        32,
        what: 'an update at depth 300 against 75',
        fastest: true,
      );
    });

    test('a lazy list with one visible row changing', () {
      _expectRatio(
        _updates(lazyListScenario(4000)),
        _updates(lazyListScenario(1000)),
        8,
        what: 'an update at 4000 rows against 1000',
      );
    });
  });

  group('reuse', () {
    test('a list with one row changing', () {
      _expectRatio(
        _updates(listScenario(1000)),
        _updates(listScenario(1000, incremental: false)),
        0.8,
        what: 'an update of 1000 rows with reuse against without',
      );
    });

    test('a form with one keystroke', () {
      _expectRatio(
        _updates(formScenario(45)),
        _updates(formScenario(45, incremental: false)),
        0.7,
        what: 'a keystroke at 45 fields with reuse against without',
      );
    });

    test('a deep template chain', () {
      _expectRatio(
        _updates(chainScenario(100)),
        _updates(chainScenario(100, incremental: false)),
        0.8,
        what: 'an update at depth 100 with reuse against without',
      );
    });

    test('a lazy list, whose outputs are expanded again', () {
      // A template that holds a builder is expanded again, and so are the
      // outputs that a view shows: reuse saves nothing, and costs little.
      _expectRatio(
        _updates(lazyListScenario(1000)),
        _updates(lazyListScenario(1000, incremental: false)),
        1.5,
        what:
            'an update of a lazy list of 1000 rows with reuse against '
            'without',
      );
    });

    test('costs at most a small factor when everything changes', () {
      _expectRatio(
        _updates(churnScenario(1000)),
        _updates(churnScenario(1000, incremental: false)),
        3,
        what: 'an update of every row with reuse against without',
      );
    });
  });
}

/// Runs 10 updates of [scenario].
void Function() _updates(Scenario scenario) => () {
  for (int i = 0; i < 10; i += 1) {
    scenario.update();
  }
};

const int _runs = 7;

/// Expects the median time of [measured] divided by that of [baseline] (or
/// the [fastest] times) to be at most [maxRatio]: one warm-up run of each,
/// then alternating runs.
void _expectRatio(
  void Function() measured,
  void Function() baseline,
  num maxRatio, {
  required String what,
  bool fastest = false,
}) {
  baseline();
  measured();
  final List<int> baselineTimes = <int>[];
  final List<int> measuredTimes = <int>[];
  for (int run = 0; run < _runs; run += 1) {
    baselineTimes.add(_time(baseline));
    measuredTimes.add(_time(measured));
  }
  final int Function(List<int>) pick = fastest ? _fastest : _median;
  final int measuredTime = pick(measuredTimes);
  final int baselineTime = pick(baselineTimes);
  printOnFailure('$what: $measuredTime µs against $baselineTime µs');
  expect(
    measuredTime / baselineTime,
    lessThanOrEqualTo(maxRatio),
    reason:
        '${fastest ? 'Fastest' : 'Median'} time of $what: $measuredTime µs '
        'against $baselineTime '
        'µs.',
  );
}

int _time(void Function() body) {
  final Stopwatch watch = Stopwatch()..start();
  body();
  return watch.elapsedMicroseconds;
}

int _median(List<int> times) => (times.toList()..sort())[times.length ~/ 2];

int _fastest(List<int> times) => (times.toList()..sort()).first;
