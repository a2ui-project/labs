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

import 'functions.dart';
import 'limits.dart';
import 'name_map.dart';
import 'rfw/model.dart';

/// What a [MeteredFunction] can use of the evaluation that calls it.
final class MeteredFunctionContext {
  /// A context under [limits] that counts steps with [charge].
  const MeteredFunctionContext(this.limits, this.charge);

  /// The limits of the evaluation.
  final CraftLimits limits;

  /// Counts that many more evaluation steps (see the `craft_limits`
  /// blueprint, requirement 8). Throws, ending the evaluation, when the
  /// budget runs out.
  final void Function(int steps) charge;
}

/// A standard function whose work depends on more than the size of its
/// arguments, so it counts steps and checks its output as it computes.
///
/// It may throw an `EvaluationException`, which is its result, unlike a host
/// function's failure.
final class MeteredFunction extends LocalFunction {
  /// Creates a function with the given parameters whose [metered]
  /// implementation receives a [MeteredFunctionContext]; its plain
  /// [implementation] runs it under the default limits and counts nothing.
  MeteredFunction({
    required super.arguments,
    required Object? Function(
      DynamicMap arguments,
      MeteredFunctionContext context,
    )
    metered,
  }) : _metered = metered,
       super(
         implementation: (DynamicMap arguments) => metered(
           arguments,
           MeteredFunctionContext(CraftLimits.defaults, _free),
         ),
       );

  final Object? Function(DynamicMap arguments, MeteredFunctionContext context)
  _metered;

  /// Runs the function with [arguments] in [context].
  Object? call(DynamicMap arguments, MeteredFunctionContext context) =>
      _metered(arguments, context);

  static void _free(int steps) {}
}

/// The work units that one step pays for (see the `craft_functions`
/// blueprint, requirement 6).
const int unitsPerStep = 16;

/// Counts the work units of one function call and charges
/// ⌊units ÷ [unitsPerStep]⌋ steps in all, each as soon as the units reach it,
/// so fewer than [unitsPerStep] units are ever uncharged. Count units before
/// the work they stand for.
final class WorkMeter {
  /// A meter that charges to [context].
  WorkMeter(this.context);

  /// The evaluation the call is part of.
  final MeteredFunctionContext context;

  int _units = 0;

  /// Counts [units] more.
  void count(int units) {
    final int before = _units ~/ unitsPerStep;
    _units += units;
    final int steps = _units ~/ unitsPerStep - before;
    if (steps > 0) context.charge(steps);
  }
}

/// The work units of comparing [a] and [b] with [valueEquals], whatever it
/// stops at (see the `craft_functions` blueprint, requirement 9): two strings,
/// the shorter's length; two lists, the units of the elements at each index
/// they both have; two maps, for each key they both have, its length and the
/// units of its two values; anything else, none.
int equalityUnits(Object? a, Object? b) {
  if (a is String && b is String) {
    return a.length < b.length ? a.length : b.length;
  }
  if (a is List<Object?> && b is List<Object?>) {
    int units = 0;
    for (int i = 0; i < a.length && i < b.length; i += 1) {
      units += equalityUnits(a[i], b[i]);
    }
    return units;
  }
  if (a is Map<Object?, Object?> && b is Map<Object?, Object?>) {
    // Symmetric, so walk the smaller map: its nodes are paid for.
    final (Map<Object?, Object?> small, Map<Object?, Object?> large) =
        a.length <= b.length ? (a, b) : (b, a);
    int units = 0;
    eachWithHash(small, (Object? key, Object? value, int hash) {
      if (key is String && containsWithHash(large, key, hash)) {
        units +=
            key.length +
            equalityUnits(value, lookupWithHash<Object?>(large, key, hash));
      }
    });
    return units;
  }
  return 0;
}
