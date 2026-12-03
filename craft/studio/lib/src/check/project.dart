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

import 'dart:convert';
import 'dart:io';

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:path/path.dart' as p;

import 'diagnostic.dart';

/// The file of a project's sample states.
const String testsFile = 'tests.json';

/// The keys of a sample state that are not properties of its component.
/// `$`-prefixed, so that they never collide with a property.
abstract final class StateKeys {
  /// The library that exports the component, when more than one does.
  static const String library = r'$library';

  /// The root template's local state for this preview.
  static const String state = r'$state';

  /// The surface's data model, which `{"@path": ...}` properties read.
  static const String data = r'$data';

  /// More A2UI components of the surface, for `Child` properties.
  static const String components = r'$components';

  static const Set<String> all = <String>{library, state, data, components};
}

/// One template library of a project: a `.craft` file, registered under the
/// name of the file (`travel.craft` is `travel`).
class ProjectLibrary {
  ProjectLibrary(this.file, this.source)
    : name = LibraryName(<String>[p.basenameWithoutExtension(file)]);

  /// The file name, relative to the project.
  final String file;
  final String source;
  final LibraryName name;

  /// Whether the file name makes a library name: lower case letters, digits
  /// and underscores, starting with a letter, and not `core`.
  bool get hasValidName =>
      RegExp(r'^[a-z][a-z0-9_]*$').hasMatch(name.toString()) &&
      name != coreLibrary;
}

/// A named sample state of `tests.json`: one instance of a component, with
/// its properties as the agent would send them.
class SampleState {
  SampleState({
    required this.name,
    required this.component,
    required this.properties,
    this.library,
    this.localState,
    this.data,
    this.components = const <Map<String, Object?>>[],
    this.line,
  });

  final String name;
  final String component;

  /// The A2UI properties: literals, `{"@path": ...}` bindings, actions, and
  /// component ids for `Child` and `ChildList` properties.
  final Map<String, Object?> properties;

  /// The `$library` the state names, if any.
  final String? library;

  /// The `$state` the state gives the root template, if any.
  final Map<String, Object?>? localState;

  /// The `$data` of the surface, if any.
  final Object? data;

  /// The `$components` of the surface.
  final List<Map<String, Object?>> components;

  /// The line of the state's name in `tests.json`.
  final int? line;
}

/// A Craft project: a directory with one or more `.craft` libraries and the
/// sample states in `tests.json`.
class CraftProject {
  CraftProject._(this.dir, this.libraries, this.states, this.problems);

  /// Reads the project in [dir]. Problems with its files are in [problems]
  /// rather than thrown.
  factory CraftProject.load(String dir) {
    final List<Diagnostic> problems = <Diagnostic>[];
    final Directory d = Directory(dir);
    final List<ProjectLibrary> libraries = <ProjectLibrary>[
      if (d.existsSync())
        for (final File f in d.listSync().whereType<File>().where(
          (File f) => f.path.endsWith('.craft'),
        ))
          ProjectLibrary(p.basename(f.path), f.readAsStringSync()),
    ]..sort((ProjectLibrary a, ProjectLibrary b) => a.file.compareTo(b.file));
    if (libraries.isEmpty) {
      problems.add(
        Diagnostic(
          severity: Severity.error,
          code: 'missing-file',
          message: 'No .craft file in "$dir".',
          hint: 'Create a project with: craft-studio init $dir',
        ),
      );
    }
    return CraftProject._(
      dir,
      libraries,
      _loadStates(File(p.join(dir, testsFile)), problems),
      problems,
    );
  }

  final String dir;
  final List<ProjectLibrary> libraries;
  final List<SampleState> states;

  /// What is wrong with the files themselves (missing, not JSON, ...).
  final List<Diagnostic> problems;

  /// The project's name: its directory's.
  String get name => p.basename(p.absolute(dir));
}

List<SampleState> _loadStates(File file, List<Diagnostic> problems) {
  Diagnostic problem(String code, String message, {int? line, String? hint}) =>
      Diagnostic(
        severity: Severity.error,
        code: code,
        message: message,
        file: testsFile,
        line: line,
        hint: hint,
      );
  if (!file.existsSync()) {
    problems.add(
      Diagnostic(
        severity: Severity.warning,
        code: 'missing-file',
        message: 'No $testsFile, so there is nothing to render.',
        file: testsFile,
        hint: 'Add {"<state name>": {"component": "<Component>", ...}}.',
      ),
    );
    return const <SampleState>[];
  }
  final String source = file.readAsStringSync();
  final Object? decoded;
  try {
    decoded = jsonDecode(source);
  } on FormatException catch (e) {
    problems.add(
      problem(
        'invalid-json',
        e.message,
        line: e.offset == null ? null : _lineAt(source, e.offset!),
      ),
    );
    return const <SampleState>[];
  }
  if (decoded is! Map<String, Object?>) {
    problems.add(
      problem(
        'invalid-tests',
        '$testsFile must be an object of sample states by name.',
      ),
    );
    return const <SampleState>[];
  }
  final List<SampleState> states = <SampleState>[];
  for (final MapEntry<String, Object?> e in decoded.entries) {
    final int? line = _lineOfKey(source, e.key);
    final Object? value = e.value;
    if (value is! Map<String, Object?> || value['component'] is! String) {
      problems.add(
        problem(
          'invalid-tests',
          'State "${e.key}" must be an object with a "component".',
          line: line,
        ),
      );
      continue;
    }
    final Object? local = value[StateKeys.state];
    final Object? library = value[StateKeys.library];
    final Object? components = value[StateKeys.components];
    if ((local != null && local is! Map<String, Object?>) ||
        (library != null && library is! String) ||
        (components != null &&
            (components is! List<Object?> ||
                components.any((Object? c) => c is! Map<String, Object?>)))) {
      problems.add(
        problem(
          'invalid-tests',
          'In state "${e.key}", ${StateKeys.state} must be an object, '
              '${StateKeys.library} a string and ${StateKeys.components} a '
              'list of components.',
          line: line,
        ),
      );
      continue;
    }
    states.add(
      SampleState(
        name: e.key,
        component: value['component']! as String,
        properties: <String, Object?>{
          for (final MapEntry<String, Object?> p in value.entries)
            if (p.key != 'component' && !StateKeys.all.contains(p.key))
              p.key: p.value,
        },
        library: library as String?,
        localState: local as Map<String, Object?>?,
        data: value[StateKeys.data],
        components: <Map<String, Object?>>[
          for (final Object? c in (components as List<Object?>?) ?? <Object?>[])
            c! as Map<String, Object?>,
        ],
        line: line,
      ),
    );
  }
  return states;
}

int _lineAt(String source, int offset) =>
    '\n'
        .allMatches(source.substring(0, offset.clamp(0, source.length)))
        .length +
    1;

/// The line of the first occurrence of [key] as an object key in [source].
int? _lineOfKey(String source, String key) {
  final int at = source.indexOf('${jsonEncode(key)}:');
  final int spaced = at >= 0 ? at : source.indexOf('${jsonEncode(key)} :');
  return spaced < 0 ? null : _lineAt(source, spaced);
}
