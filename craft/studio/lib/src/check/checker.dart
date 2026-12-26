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

import 'package:a2ui_craft/a2ui_craft.dart';

import 'diagnostic.dart';
import 'library_lints.dart';
import 'project.dart';
import 'state_checks.dart';
import 'workspace.dart';

/// Checks [project]: its files, every library (syntax, names, arguments,
/// literals, state, imports) and every sample state (its component and
/// properties, and an expansion at each width class). Doesn't render with
/// Flutter; `craft-studio render` adds what only a layout shows.
CheckResult checkProject(CraftProject project) {
  final Workspace workspace = Workspace.parse(project);
  final List<Diagnostic> out = <Diagnostic>[...workspace.problems];
  final TemplateRegistry registry = workspace.registry(
    const BlockVocabulary(),
    problems: out,
  );
  final Set<LibraryName> names = <LibraryName>{
    for (final ProjectLibrary l in project.libraries)
      if (l.hasValidName) l.name,
  };
  for (final MapEntry<ProjectLibrary, RemoteWidgetLibrary> l
      in workspace.libraries.entries) {
    out.addAll(lintLibrary(registry, l.key, l.value, names));
  }
  if (workspace.libraries.length == project.libraries.length) {
    // An expansion fails where a static error says it will; report it once.
    final Set<String> statically = <String>{
      for (final Diagnostic d in out)
        if (d.isError && d.line != null) '${d.file}:${d.line}',
    };
    for (final SampleState state in project.states) {
      out.addAll(
        checkState(workspace, state).where(
          (Diagnostic d) =>
              d.code != 'render-error' ||
              !statically.contains('${d.file}:${d.line}'),
        ),
      );
    }
  }
  return CheckResult(_sorted(out));
}

/// Errors first, then by file and position, keeping the order of equals.
List<Diagnostic> _sorted(List<Diagnostic> diagnostics) {
  final List<(int, Diagnostic)> indexed = diagnostics.indexed.toList()
    ..sort(((int, Diagnostic) a, (int, Diagnostic) b) {
      final Diagnostic x = a.$2, y = b.$2;
      int c = (x.isError ? 0 : 1).compareTo(y.isError ? 0 : 1);
      if (c == 0) c = (x.file ?? '').compareTo(y.file ?? '');
      if (c == 0) c = (x.line ?? 0).compareTo(y.line ?? 0);
      if (c == 0) c = (x.column ?? 0).compareTo(y.column ?? 0);
      return c == 0 ? a.$1.compareTo(b.$1) : c;
    });
  return <Diagnostic>[for (final (_, Diagnostic d) in indexed) d];
}
