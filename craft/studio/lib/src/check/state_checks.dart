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
import 'project.dart';
import 'suggest.dart';
import 'workspace.dart';

/// The widths at which `check` expands every state: one per width class
/// that templates commonly switch on.
const List<double> smokeWidths = <double>[380, 680, 960];

/// Checks [state] against the interface of its component, and expands it at
/// each of [smokeWidths], reporting the expansion's errors.
List<Diagnostic> checkState(Workspace workspace, SampleState state) {
  final List<Diagnostic> out = <Diagnostic>[];
  final List<Diagnostic> unrelated = <Diagnostic>[];
  final TemplateRegistry registry = workspace.registry(
    const BlockVocabulary(),
    problems: unrelated,
  );
  final (:LibraryName? library, :Diagnostic? problem) = workspace
      .componentLibrary(registry, state);
  if (problem != null) return <Diagnostic>[problem];
  final TemplateInterface interface = templateInterfaces(
    registry,
    library!,
  )[state.component]!;
  Diagnostic finding(
    Severity severity,
    String code,
    String message, {
    String? hint,
  }) => Diagnostic(
    severity: severity,
    code: code,
    message: message,
    file: testsFile,
    line: state.line,
    state: state.name,
    hint: hint,
  );

  for (final MapEntry<String, Object?> p in state.properties.entries) {
    final ArgKind? kind = interface.properties[p.key];
    if (kind == null) {
      if (checkResultArgs.contains(p.key) && interface.checkable) continue;
      out.add(
        finding(
          Severity.warning,
          'unknown-prop',
          '${state.component} has no property "${p.key}": its template never '
              'reads args.${p.key}.',
          hint: suggest(p.key, interface.properties.keys),
        ),
      );
    } else if (propertyProblem(kind, p.value) case final String why) {
      out.add(
        finding(
          Severity.warning,
          'prop-type',
          '"${p.key}" is a ${kind.commonType}, but $why.',
        ),
      );
    }
  }

  for (final String why in _localStateProblems(workspace, library, state)) {
    out.add(finding(Severity.error, 'state-override', why));
  }

  final List<Diagnostic> registration = <Diagnostic>[];
  final TemplateRegistry rendered = workspace.registry(
    const BlockVocabulary(),
    state: state,
    root: library,
    problems: registration,
  );
  // A library that fails without the state's `$state` too is reported with
  // the library; what is left failed because of the `$state`.
  final Set<String?> failing = <String?>{
    for (final Diagnostic d in unrelated) d.file,
  };
  final List<Diagnostic> overrides = <Diagnostic>[
    for (final Diagnostic d in registration)
      if (!failing.contains(d.file)) d,
  ];
  if (overrides.isNotEmpty) {
    for (final Diagnostic d in overrides) {
      out.add(finding(d.severity, d.code, d.message));
    }
    return out;
  }
  final TemplateArgs args = TemplateArgs.from(
    interface,
    a2uiProps(interface, state),
    limits: rendered.limits,
  );
  final Set<String> seen = <String>{};
  for (final double width in smokeWidths) {
    final CraftRuntime runtime = CraftRuntime(
      rendered,
      library: library,
      widget: state.component,
      args: args.args,
      media: MediaContext.fromSize(width, 800),
    );
    for (final ExpansionError e in expandAll(runtime)) {
      final SourceLocation? at = e.source?.start;
      final String message = expansionMessage(e);
      if (!seen.add('$message@${at?.line}:${at?.column}')) continue;
      out.add(
        Diagnostic(
          severity: Severity.error,
          code: 'render-error',
          message: message,
          file: at?.source is String ? at!.source as String : null,
          line: at?.line,
          column: at?.column,
          state: state.name,
        ),
      );
    }
  }
  return out;
}

/// What is wrong with [state]'s `$state`.
List<String> _localStateProblems(
  Workspace workspace,
  LibraryName library,
  SampleState state,
) {
  final Map<String, Object?>? local = state.localState;
  if (local == null) return const <String>[];
  final WidgetDeclaration declaration = workspace.libraries.entries
      .firstWhere((e) => e.key.name == library)
      .value
      .widgets
      .firstWhere((WidgetDeclaration d) => d.name == state.component);
  final DynamicMap? initial = declaration.initialState;
  if (initial == null) {
    return <String>[
      '${StateKeys.state} is given, but ${state.component} has no local '
          'state.',
    ];
  }
  return <String>[
    for (final String key in local.keys)
      if (!initial.containsKey(key))
        '${StateKeys.state} sets "$key", which ${state.component}\'s state '
            'doesn\'t have (it has ${initial.keys.join(', ')}).',
  ];
}

/// Why [value] can't be a property of [kind] in `tests.json`, or null.
String? propertyProblem(ArgKind kind, Object? value) {
  if (value is Map<String, Object?> &&
      (value.containsKey('@path') || value.containsKey('functionCall'))) {
    return kind.isValue ? null : 'it is bound like a value';
  }
  return switch (kind) {
    ArgKind.action =>
      value is Map<String, Object?> &&
              (value.containsKey('event') || value.containsKey('functionCall'))
          ? null
          : 'it is not {"event": {"name": ...}}',
    ArgKind.child => value is String ? null : 'it is not a component id',
    ArgKind.children =>
      value is List<Object?> && value.every((Object? v) => v is String)
          ? null
          : 'it is not a list of component ids',
    ArgKind.number => value is num ? null : 'it is ${_describe(value)}',
    ArgKind.boolean => value is bool ? null : 'it is ${_describe(value)}',
    ArgKind.string =>
      value is Map || value is List ? 'it is ${_describe(value)}' : null,
    ArgKind.value => null,
  };
}

String _describe(Object? value) => switch (value) {
  null => 'null',
  String() => 'a string',
  num() => 'a number',
  bool() => 'a boolean',
  List<Object?>() => 'a list',
  _ => 'an object',
};

/// [state]'s properties as an A2UI renderer would resolve them for
/// [interface]: bindings read from its `$data`, actions, and child ids.
Map<String, Object?> a2uiProps(TemplateInterface interface, SampleState state) {
  final Map<String, Object?> out = <String, Object?>{};
  for (final MapEntry<String, ArgKind> p in interface.properties.entries) {
    final Object? value = state.properties[p.key];
    if (value == null || propertyProblem(p.value, value) != null) continue;
    out[p.key] = switch (p.value) {
      ArgKind.action => ActionProp(value),
      ArgKind.child => ChildProp(value),
      ArgKind.children => ChildListProp(<Object>[
        ...(value as List<Object?>).nonNulls,
      ]),
      _ => switch (value) {
        {'@path': final String path} => BoundValue(
          readPath(state.data, path),
          path: path,
        ),
        {'functionCall': _} => const BoundValue(null),
        _ => BoundValue(value),
      },
    };
  }
  for (final String check in checkResultArgs) {
    if (state.properties.containsKey(check)) {
      out[check] = state.properties[check];
    }
  }
  return out;
}

/// The value at the JSON pointer-like [path] (`/user/name`, `/items/0`) of
/// [data], or null.
Object? readPath(Object? data, String path) {
  Object? at = data;
  for (final String part in path.split('/').where((String s) => s.isNotEmpty)) {
    at = switch (at) {
      final Map<String, Object?> map => map[part],
      final List<Object?> list => switch (int.tryParse(part)) {
        final int i when i >= 0 && i < list.length => list[i],
        _ => null,
      },
      _ => null,
    };
  }
  return at;
}

/// The errors of [runtime]'s expansion, with those of the first items of
/// every builder (a `LazyList` builds the rest on scroll).
List<ExpansionError> expandAll(CraftRuntime runtime, {int items = 3}) {
  final List<ExpansionError> errors = <ExpansionError>[];
  void visit(Object? node, List<Object?> nearbyItems) {
    switch (node) {
      case WidgetNode(:final Map<String, Object> arguments):
        final Object? listed = arguments['items'];
        for (final Object value in arguments.values) {
          visit(value, listed is List<Object?> ? listed : const <Object?>[]);
        }
      case BuilderNode():
        for (final (int i, Object? item) in nearbyItems.take(items).indexed) {
          final Expansion e = runtime.expandBuilder(node, i, item);
          errors.addAll(e.errors);
          visit(e.root, const <Object?>[]);
        }
      case final List<Object?> list:
        for (final Object? e in list) {
          visit(e, nearbyItems);
        }
    }
  }

  final Expansion root = runtime.expand();
  errors.addAll(root.errors);
  visit(root.root, const <Object?>[]);
  return errors;
}

/// How diagnostics describe [error].
String expansionMessage(ExpansionError error) {
  final String message = '${error.kind.name}: ${error.node.message}';
  final FullyQualifiedWidgetName? template = error.template;
  return template == null
      ? message
      : '$message (in ${template.library}::${template.widget})';
}
