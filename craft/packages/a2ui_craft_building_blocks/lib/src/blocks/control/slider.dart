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

// `Slider` (see the `craft_building_blocks` blueprint, requirements 8 and 9).

import 'package:material_ui/material_ui.dart';

import '../../block_args.dart';
import '../../layout.dart';
import '../../values.dart';
import '../shared.dart';
import 'control.dart';

/// 2^63, exactly, as a double.
const double _twoTo63 = 9223372036854775808.0;

/// Builds `Slider`.
Widget buildSlider(BuildContext context, BlockArgs args) {
  final num min = switch (args['min']) {
    final num n when n.isFinite => n,
    _ => 0,
  };
  final num max = switch (args['max']) {
    final num n when n.isFinite => n,
    _ => 1,
  };
  final int? steps = decodePositiveInt(args['steps']);
  final ValueChanged<Object>? onChanged = args.valueHandler('onChanged');
  final double value = decodeNumber(args['value']) ?? min.toDouble();
  String announce(double v) => displayText(sliderValue(v, min, max, steps));
  final Widget slider = max > min
      ? Slider(
          min: min.toDouble(),
          max: max.toDouble(),
          value: value.clamp(min.toDouble(), max.toDouble()),
          divisions: steps,
          semanticFormatterCallback: announce,
          onChanged: onChanged == null
              ? null
              : (double v) => onChanged(sliderValue(v, min, max, steps)),
        )
      : Slider(
          value: 0,
          onChanged: null,
          semanticFormatterCallback: (double _) => displayText(min),
        );
  return onMaterial(
    context,
    SizedBlock(
      width: const Fill(),
      height: const Fixed(controlHeight),
      natural: const Size(fallbackExtent, controlHeight),
      child: named(decodeString(args['label']), slider),
    ),
  );
}

/// The value a Slider from [min] to [max] reports for the position [v]:
/// with [steps], the nearest of the evenly spaced values, computed as
/// `min + k × (max − min) / steps` (an integer when [min] and [max] are
/// integers and the step is whole); otherwise [v].
///
/// A range beyond the largest double or int still gives values from [min] to
/// [max]: then the steps are computed from halves, or exactly.
num sliderValue(double v, num min, num max, int? steps) {
  if (steps == null) return v;
  final double range = max.toDouble() - min.toDouble();
  final int k;
  if (range <= 0) {
    // Adjacent ints can share a double.
    k = 0;
  } else {
    final double clamped = v.clamp(min.toDouble(), max.toDouble());
    final double position = range.isFinite
        ? (clamped - min) * steps / range
        : (clamped / 2 - min / 2) / (max / 2 - min / 2) * steps;
    k = (position.isFinite ? position : (clamped - min) / range * steps)
        .round()
        .clamp(0, steps);
  }
  // On the web, whole doubles are ints too: keep huge ones off BigInt.
  if (min is int &&
      max is int &&
      min.abs() <= _twoTo63 &&
      max.abs() <= _twoTo63) {
    final BigInt exact = BigInt.from(max) - BigInt.from(min);
    final BigInt step = BigInt.from(steps);
    if (exact % step == BigInt.zero) {
      return (BigInt.from(min) + BigInt.from(k) * (exact ~/ step)).toInt();
    }
  }
  final num value = min + k * range / steps;
  if (value.isFinite) return value;
  final double f = k / steps;
  return min * (1 - f) + max * f;
}
