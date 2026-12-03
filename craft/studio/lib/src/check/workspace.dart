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

import 'building_blocks.g.dart';
import 'diagnostic.dart';
import 'parse_hints.dart';
import 'project.dart';

/// The core building blocks as the checker sees them: their names and the
/// kinds of their arguments, without widgets.
class BlockVocabulary extends PrimitiveLibrary {
  const BlockVocabulary();

  @override
  Iterable<String> get widgetNames => blockArgs.keys;

  @override
  Map<String, Map<String, Object?>> get widgetMeta =>
      <String, Map<String, Object?>>{
        for (final MapEntry<String, Map<String, String>> b in blockArgs.entries)
          b.key: <String, Object?>{'args': b.value},
      };
}

/// A project with its libraries parsed: what both the checker and the
/// renderer start from.
class Workspace {
  Workspace._(this.project, this.libraries, this.problems);

  /// Parses every library of [project]; a library that doesn't parse is left
  /// out, with a `parse-error` in [problems].
  factory Workspace.parse(CraftProject project, {CraftLimits? limits}) {
    final List<Diagnostic> problems = <Diagnostic>[...project.problems];
    final Map<ProjectLibrary, RemoteWidgetLibrary> parsed =
        <ProjectLibrary, RemoteWidgetLibrary>{};
    for (final ProjectLibrary library in project.libraries) {
      if (!library.hasValidName) {
        problems.add(
          Diagnostic(
            severity: Severity.error,
            code: 'invalid-library-name',
            message:
                '"${library.file}" doesn\'t name a library: a library\'s file '
                'name is lower case letters, digits and underscores, starting '
                'with a letter, and not "core".',
            file: library.file,
          ),
        );
        continue;
      }
      try {
        parsed[library] = parseLibraryFile(
          library.source,
          sourceIdentifier: library.file,
          limits: limits,
        );
      } on ParserException catch (e) {
        problems.add(
          Diagnostic(
            severity: Severity.error,
            code: e.limit == null ? 'parse-error' : 'limit-exceeded',
            message: e.message,
            file: library.file,
            line: e.line,
            column: e.column,
            hint: parseHint(library.source, e.line, e.column, e.message),
          ),
        );
      }
    }
    return Workspace._(project, parsed, problems);
  }

  final CraftProject project;

  /// The libraries that parsed.
  final Map<ProjectLibrary, RemoteWidgetLibrary> libraries;

  /// The problems found reading and parsing the project.
  final List<Diagnostic> problems;

  /// The project's library [name], if it parsed.
  ProjectLibrary? library(LibraryName name) {
    for (final ProjectLibrary l in libraries.keys) {
      if (l.name == name) return l;
    }
    return null;
  }

  /// A registry with [blocks] as `core` and every parsed library, as
  /// [state] renders it: with the root template's initial state replaced by
  /// the state's `$state`. Registration failures go to [problems].
  TemplateRegistry registry(
    PrimitiveLibrary blocks, {
    SampleState? state,
    LibraryName? root,
    CraftLimits? limits,
    List<Diagnostic>? problems,
  }) {
    final TemplateRegistry registry = TemplateRegistry(limits: limits)
      ..setPrimitiveLibrary(coreLibrary, blocks);
    for (final MapEntry<ProjectLibrary, RemoteWidgetLibrary> l
        in libraries.entries) {
      RemoteWidgetLibrary library = l.value;
      if (state?.localState case final Map<String, Object?> local
          when l.key.name == root) {
        library = withLocalState(library, state!.component, local);
      }
      try {
        registry.setTemplateLibrary(l.key.name, library);
      } on CraftLimitException catch (e) {
        problems?.add(
          Diagnostic(
            severity: Severity.error,
            code: 'limit-exceeded',
            message: e.message,
            file: l.key.file,
          ),
        );
      }
    }
    return registry;
  }

  /// The project library that offers [state]'s component, or a problem that
  /// says why there is none.
  ({LibraryName? library, Diagnostic? problem}) componentLibrary(
    TemplateRegistry registry,
    SampleState state,
  ) {
    Diagnostic problem(String code, String message, {String? hint}) =>
        Diagnostic(
          severity: Severity.error,
          code: code,
          message: message,
          file: testsFile,
          line: state.line,
          state: state.name,
          hint: hint,
        );
    final List<LibraryName> offering = <LibraryName>[
      for (final ProjectLibrary l in libraries.keys)
        if ((state.library == null || state.library == '${l.name}') &&
            registry.offeredComponents(l.name).contains(state.component))
          l.name,
    ];
    if (offering.length == 1) return (library: offering.single, problem: null);
    if (offering.length > 1) {
      return (
        library: null,
        problem: problem(
          'ambiguous-component',
          'More than one library offers "${state.component}": '
              '${offering.join(', ')}.',
          hint: 'Add "${StateKeys.library}": "<library>" to the state.',
        ),
      );
    }
    for (final MapEntry<ProjectLibrary, RemoteWidgetLibrary> l
        in libraries.entries) {
      if (state.library != null && state.library != '${l.key.name}') continue;
      for (final WidgetDeclaration d in l.value.widgets) {
        if (d.name != state.component) continue;
        if (!d.exported) {
          return (
            library: null,
            problem: problem(
              'component-not-exported',
              '"${state.component}" in ${l.key.file} is not exported, so it '
                  'is no component.',
              hint: 'Declare it with `export widget ${d.name} = ...;`.',
            ),
          );
        }
        final LibraryAvailability? availability = registry.availability(
          l.key.name,
        );
        final List<Object> unmet = <Object>[
          ...?availability?.unmet,
          ...?availability?.components[d.name]?.unmet,
        ];
        return (
          library: null,
          problem: problem(
            'component-unavailable',
            unmet.isEmpty
                ? '"${state.component}" is not offered.'
                : '"${state.component}" is not offered: ${unmet.join(', ')} '
                      '${unmet.length == 1 ? 'is' : 'are'} not met.',
          ),
        );
      }
    }
    return (
      library: null,
      problem: problem(
        'unknown-component',
        state.library == null
            ? 'No library declares a component "${state.component}".'
            : 'Library "${state.library}" declares no component '
                  '"${state.component}".',
      ),
    );
  }
}

/// [library] with the initial state of its declaration [widget] updated
/// from [local]. Keys the declaration doesn't have are left out (the checker
/// reports them).
RemoteWidgetLibrary withLocalState(
  RemoteWidgetLibrary library,
  String widget,
  Map<String, Object?> local,
) => RemoteWidgetLibrary(library.imports, <WidgetDeclaration>[
  for (final WidgetDeclaration d in library.widgets)
    if (d.name == widget && d.initialState != null)
      WidgetDeclaration(
        d.name,
        <String, Object?>{
          ...d.initialState!,
          for (final MapEntry<String, Object?> e in local.entries)
            if (d.initialState!.containsKey(e.key) && e.value != null)
              e.key: toValue(e.value),
        },
        d.root,
        exported: d.exported,
      )
    else
      d,
]);
