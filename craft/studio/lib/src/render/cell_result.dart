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

import '../check/diagnostic.dart';
import '../check/project.dart';

/// What rendering one cell found.
class CellResult {
  CellResult({
    this.file,
    this.width,
    this.height,
    this.diagnostics = const <Diagnostic>[],
  });

  /// Reads the [toJson] form.
  factory CellResult.fromJson(Map<String, Object?> json) => CellResult(
    file: json['file'] as String?,
    width: (json['width'] as num?)?.toDouble(),
    height: (json['height'] as num?)?.toDouble(),
    diagnostics: <Diagnostic>[
      for (final Object? d
          in (json['diagnostics'] as List<Object?>?) ?? const <Object?>[])
        Diagnostic.fromJson(d! as Map<String, Object?>),
    ],
  );

  /// A cell that failed to render for [why].
  factory CellResult.failed(SampleState state, String cell, String why) =>
      CellResult(
        diagnostics: <Diagnostic>[
          Diagnostic(
            severity: Severity.error,
            code: 'render-error',
            message: why,
            state: state.name,
            cell: cell,
          ),
        ],
      );

  /// The PNG's file name, or null when nothing rendered.
  final String? file;

  /// The size of the frame, in logical pixels.
  final double? width;
  final double? height;

  /// Template errors, layout errors and measured layout problems.
  final List<Diagnostic> diagnostics;

  Map<String, Object?> toJson() => <String, Object?>{
    'file': file,
    'width': width,
    'height': height,
    'diagnostics': <Object?>[
      for (final Diagnostic d in diagnostics) d.toJson(),
    ],
  };
}
