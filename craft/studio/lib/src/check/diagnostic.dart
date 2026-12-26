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

/// How bad a finding is: an error fails `check`, a warning does not (unless
/// `--strict`).
enum Severity { error, warning }

/// One finding about a project, in a form both people and agents read.
class Diagnostic {
  /// Creates a finding.
  const Diagnostic({
    required this.severity,
    required this.code,
    required this.message,
    this.file,
    this.line,
    this.column,
    this.state,
    this.cell,
    this.hint,
  });

  /// Reads the [toJson] form.
  factory Diagnostic.fromJson(Map<String, Object?> json) => Diagnostic(
    severity: Severity.values.byName('${json['severity']}'),
    code: '${json['code']}',
    message: '${json['message']}',
    file: json['file'] as String?,
    line: json['line'] as int?,
    column: json['column'] as int?,
    state: json['state'] as String?,
    cell: json['cell'] as String?,
    hint: json['hint'] as String?,
  );

  final Severity severity;

  /// A stable kebab-case identifier, such as `unknown-widget` (the README
  /// lists them).
  final String code;

  final String message;

  /// The project file the finding is about, relative to the project.
  final String? file;

  /// The 1-based position in [file], when known.
  final int? line;
  final int? column;

  /// The sample state the finding is about, when it is about one.
  final String? state;

  /// The rendered cell the finding is about, when it is about one.
  final String? cell;

  /// A concrete suggestion for fixing it.
  final String? hint;

  bool get isError => severity == Severity.error;

  Map<String, Object?> toJson() => <String, Object?>{
    'severity': severity.name,
    'code': code,
    'message': message,
    if (file != null) 'file': file,
    if (line != null) 'line': line,
    if (column != null) 'column': column,
    if (state != null) 'state': state,
    if (cell != null) 'cell': cell,
    if (hint != null) 'hint': hint,
  };

  @override
  String toString() {
    final String where = switch ((file, line)) {
      (final String f, final int l) => '$f:$l:${column ?? 1}: ',
      (final String f, null) => '$f: ',
      _ => '',
    };
    final String about = cell != null
        ? ' (cell $cell)'
        : state != null
        ? ' (state "$state")'
        : '';
    return '$where${severity.name} [$code] $message$about'
        '${hint == null ? '' : '\n    hint: $hint'}';
  }
}

/// The findings of one check.
class CheckResult {
  CheckResult(Iterable<Diagnostic> diagnostics)
    : diagnostics = List<Diagnostic>.unmodifiable(diagnostics);

  final List<Diagnostic> diagnostics;

  Iterable<Diagnostic> get errors => diagnostics.where((d) => d.isError);
  Iterable<Diagnostic> get warnings => diagnostics.where((d) => !d.isError);

  /// Whether there are no errors (warnings are allowed).
  bool get ok => errors.isEmpty;

  Map<String, Object?> toJson() => <String, Object?>{
    'ok': ok,
    'errorCount': errors.length,
    'warningCount': warnings.length,
    'diagnostics': <Object?>[
      for (final Diagnostic d in diagnostics) d.toJson(),
    ],
  };
}
