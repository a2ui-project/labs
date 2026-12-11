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
