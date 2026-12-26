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
import 'package:a2ui_craft/model.dart';

import 'building_blocks.g.dart';
import 'diagnostic.dart';
import 'project.dart';
import 'suggest.dart';
import 'values.dart';

/// What `media.` references may read (`craft_media_context`).
const Set<String> mediaProperties = <String>{
  'width',
  'height',
  'orientation',
  'platform',
  'reducedMotion',
};

/// Checks what the parser and the registry don't: that every call names a
/// widget or a function, that every argument is one its widget or function
/// takes and every literal is in its format, that state, media and theme
/// references can have a value, that imports exist and that private widgets
/// are used. The runtime checks none of these before a template renders, and
/// renders most of them as placeholders or silently drops them.
List<Diagnostic> lintLibrary(
  TemplateRegistry registry,
  ProjectLibrary file,
  RemoteWidgetLibrary library,
  Set<LibraryName> projectLibraries,
) {
  final List<Diagnostic> out = <Diagnostic>[];
  for (final Import i in library.imports) {
    if (i.name != coreLibrary && !projectLibraries.contains(i.name)) {
      out.add(
        _at(
          file,
          i,
          Severity.error,
          'unknown-import',
          'No library "${i.name}": the project\'s libraries are '
              '${projectLibraries.join(', ')}, and core.',
          hint: suggest('${i.name}', <String>[
            for (final LibraryName l in projectLibraries) '$l',
            'core',
          ]),
        ),
      );
    }
  }
  final Set<String> used = <String>{};
  for (final WidgetDeclaration d in library.widgets) {
    _DeclarationLint(registry, file, library, d, out, used).visit(d.root);
  }
  for (final WidgetDeclaration d in library.widgets) {
    if (!d.exported && !used.contains(d.name)) {
      out.add(
        _at(
          file,
          d,
          Severity.warning,
          'unused-widget',
          '"${d.name}" is private and nothing uses it.',
          hint:
              'Export it (`export widget ${d.name}`) to make it a '
              'component, or remove it.',
        ),
      );
    }
  }
  return out;
}

Diagnostic _at(
  ProjectLibrary file,
  Object node,
  Severity severity,
  String code,
  String message, {
  String? hint,
  BlobNode? fallback,
}) {
  final SourceLocation? start =
      (node is BlobNode ? node.source : null)?.start ?? fallback?.source?.start;
  return Diagnostic(
    severity: severity,
    code: code,
    message: message,
    file: file.file,
    line: start?.line,
    column: start?.column,
    hint: hint,
  );
}

class _DeclarationLint {
  _DeclarationLint(
    this.registry,
    this.file,
    this.library,
    this.declaration,
    this.out,
    this.used,
  );

  final TemplateRegistry registry;
  final ProjectLibrary file;
  final RemoteWidgetLibrary library;
  final WidgetDeclaration declaration;
  final List<Diagnostic> out;
  final Set<String> used;

  /// The innermost node with a source position, for nodes without one.
  BlobNode? _near;

  void _report(
    Object node,
    Severity severity,
    String code,
    String message, {
    String? hint,
  }) => out.add(
    _at(
      file,
      node,
      severity,
      code,
      message,
      hint: hint,
      fallback: _near ?? declaration.root as BlobNode?,
    ),
  );

  void visit(Object? node) {
    final BlobNode? outer = _near;
    if (node is BlobNode && node.source != null) _near = node;
    switch (node) {
      case ConstructorCall(:final String name, :final DynamicMap arguments):
        _call(node, name, arguments);
        arguments.values.forEach(visit);
      case Switch(:final Object input, :final Map<Object?, Object> outputs):
        visit(input);
        outputs.values.forEach(visit);
      case Loop(:final Object input, :final Object output):
        visit(input);
        visit(output);
      case EventHandler(:final DynamicMap eventArguments):
        eventArguments.values.forEach(visit);
      case SetStateHandler(:final Object stateReference):
        // Parsed templates only hold unbound references.
        if (stateReference case final StateReference reference) {
          _state(reference, setter: true);
        }
        visit(node.value);
      case WidgetBuilderDeclaration(:final BlobNode widget):
        visit(widget);
      case StateReference():
        _state(node, setter: false);
      case ThemeReference():
        _report(
          node,
          Severity.error,
          'theme-reference',
          '$node has no value yet: theme references are not defined, so it '
              'renders an error placeholder.',
          hint: 'Use a literal color such as "#FF1A73E8".',
        );
      case DataReference():
        _report(
          node,
          Severity.warning,
          'data-reference',
          '$node is absent in A2UI components, which see only their '
              'properties.',
          hint: 'Read the value from args, and let the agent bind it.',
        );
      case MediaReference(:final List<Object> parts):
        if (parts.isEmpty || !mediaProperties.contains(parts.first)) {
          _report(
            node,
            Severity.error,
            'unknown-media',
            '$node is always absent: media has ${mediaProperties.join(', ')}.',
            hint: parts.isEmpty
                ? null
                : suggest('${parts.first}', mediaProperties),
          );
        }
      case final List<Object?> list:
        list.forEach(visit);
      case final Map<String, Object?> map:
        map.values.forEach(visit);
    }
    _near = outer;
  }

  void _state(StateReference reference, {required bool setter}) {
    final DynamicMap? state = declaration.initialState;
    final Object? key = reference.parts.isEmpty ? null : reference.parts.first;
    if (state != null && key != null && state.containsKey(key)) return;
    final String what = setter ? 'set $reference' : '$reference';
    _report(
      reference,
      setter ? Severity.error : Severity.warning,
      'undeclared-state',
      state == null
          ? '"${declaration.name}" has no state, so $what '
                '${setter ? 'fails' : 'is absent'}: state belongs to the '
                'template that declares it.'
          : '"${declaration.name}" declares no state "$key", so $what '
                '${setter ? 'fails' : 'is absent'}.',
      hint: state == null
          ? 'Declare it: widget ${declaration.name} { $key: ... } = ...; or '
                'pass a setter from the template that has the state.'
          : suggest('$key', state.keys) ??
                'Add $key to the initial state of ${declaration.name}.',
    );
  }

  void _call(ConstructorCall node, String name, DynamicMap arguments) {
    switch (registry.classify(
      name,
      library: file.name,
      declaration: declaration.name,
    )) {
      case UnknownCall():
        _unknownCall(node, name);
      case WidgetCall(:final ResolvedName widget) when widget.isPrimitive:
        _blockArguments(node, widget.name, arguments);
      case WidgetCall(:final ResolvedName widget):
        if (widget.library == file.name) used.add(widget.name);
        _templateArguments(node, widget, arguments);
      case FunctionCall(:final String key):
        final LocalFunction? function = registry.functionsFor(file.name)[key];
        for (final String arg in arguments.keys) {
          if (function != null && !function.arguments.containsKey(arg)) {
            _report(
              node,
              Severity.error,
              'unknown-arg',
              '$name takes no argument "$arg"; it takes '
                  '${function.arguments.keys.join(', ')}.',
              hint: suggest(arg, function.arguments.keys),
            );
          }
        }
      case AbsentCall() || HandlerApplication():
    }
  }

  void _unknownCall(ConstructorCall node, String name) {
    final NameResolution resolution = registry.resolver.resolve(
      file.name,
      name,
      excluding: declaration.name,
    );
    final bool coreImported = library.imports.any(
      (Import i) => i.name == coreLibrary,
    );
    final String? hint = switch (name) {
      _ when blockArgs.containsKey(name) && !coreImported =>
        'Add `import core;` at the top of ${file.file}.',
      _ when widgetAliases.containsKey(name) => widgetAliases[name],
      _ => suggest(name, <String>[
        ...blockArgs.keys,
        for (final WidgetDeclaration d in library.widgets)
          if (d.name != declaration.name) d.name,
        ...registry.functionsFor(file.name).keys,
      ]),
    };
    _report(
      node,
      Severity.error,
      'unknown-widget',
      resolution is UnresolvedName
          ? '"$name" is neither a widget nor a function here: '
                '${resolution.message}'
          : '"$name" is neither a widget nor a function here.',
      hint: hint,
    );
  }

  void _blockArguments(
    ConstructorCall node,
    String block,
    DynamicMap arguments,
  ) {
    final Map<String, String> takes = blockArgs[block] ?? const {};
    for (final MapEntry<String, Object?> a in arguments.entries) {
      if (!takes.containsKey(a.key)) {
        _report(
          node,
          Severity.error,
          'unknown-arg',
          '$block takes no argument "${a.key}", so it is ignored. It takes '
              '${takes.keys.join(', ')}.',
          hint:
              argAliases['$block.${a.key}'] ??
              suggest(a.key, takes.keys) ??
              argAliases[a.key],
        );
        continue;
      }
      final Object? value = a.value;
      if (_kindProblem(takes[a.key]!, value) case final String why) {
        _report(
          node,
          Severity.error,
          'wrong-kind',
          '$block\'s ${a.key} $why',
          hint: takes[a.key] == 'widgets' && value is ConstructorCall
              ? 'Wrap it in a list: ${a.key}: [${value.name}(...)].'
              : takes[a.key] == 'widget' && value is String
              ? 'Pass a widget, such as ${a.key}: Text(text: "$value").'
              : null,
        );
      } else if (block == 'Icon' && a.key == 'name' && value is String) {
        if (!iconNames.contains(value)) {
          _report(
            node,
            Severity.error,
            'unknown-icon',
            'Icon has no "$value".',
            hint:
                suggest(value, iconNames) ??
                'Icon names: ${iconNames.join(', ')}.',
          );
        }
      } else if (literalProblem(block, a.key, value) case final String p) {
        _report(
          node,
          Severity.error,
          'invalid-value',
          '$p A value outside the format takes the default.',
          hint: value is String
              ? suggest(value, argNames['$block.${a.key}'] ?? const [])
              : null,
        );
      }
    }
  }

  /// Why [value] can't be an argument of [kind] (`widget`, `widgets`,
  /// `handler`, `builder`), or null.
  String? _kindProblem(String kind, Object? value) {
    bool isWidgetCall(Object? v) =>
        v is ConstructorCall &&
        registry.classify(
              v.name,
              library: file.name,
              declaration: declaration.name,
            )
            is WidgetCall;
    return switch (kind) {
      'widget' || 'builder' when isLiteral(value) =>
        'takes a ${kind == 'widget' ? 'widget' : 'widget builder, (item) => ...'}, '
            'not ${_describe(value)}; it shows nothing.',
      'widgets' when isWidgetCall(value) =>
        'takes a list of widgets, not one widget; it shows nothing.',
      'widgets' when isLiteral(value) && value is! List<Object?> =>
        'takes a list of widgets, not ${_describe(value)}; it shows nothing.',
      'handler' when isLiteral(value) =>
        'takes a handler, not ${_describe(value)}; the control is disabled.',
      _ => null,
    };
  }

  void _templateArguments(
    ConstructorCall node,
    ResolvedName widget,
    DynamicMap arguments,
  ) {
    final Set<String> reads = argsRead(widget.declaration!);
    for (final String arg in arguments.keys) {
      if (!reads.contains(arg)) {
        _report(
          node,
          Severity.warning,
          'unknown-arg',
          '${widget.name} never reads args.$arg, so "$arg" is ignored.',
          hint: suggest(arg, reads),
        );
      }
    }
  }
}

/// The names of the arguments that [declaration] reads (`args.<name>`).
Set<String> argsRead(WidgetDeclaration declaration) {
  final Set<String> out = <String>{};
  void visit(Object? node) {
    switch (node) {
      case ArgsReference(:final List<Object> parts) when parts.isNotEmpty:
        out.add('${parts.first}');
      case ConstructorCall(:final DynamicMap arguments):
        arguments.values.forEach(visit);
      case Switch(:final Object input, :final Map<Object?, Object> outputs):
        visit(input);
        outputs.keys.forEach(visit);
        outputs.values.forEach(visit);
      case Loop(:final Object input, :final Object output):
        visit(input);
        visit(output);
      case EventHandler(:final DynamicMap eventArguments):
        eventArguments.values.forEach(visit);
      case SetStateHandler():
        visit(node.value);
      case WidgetBuilderDeclaration(:final BlobNode widget):
        visit(widget);
      case final List<Object?> list:
        list.forEach(visit);
      case final Map<String, Object?> map:
        map.values.forEach(visit);
    }
  }

  visit(declaration.initialState);
  visit(declaration.root);
  return out;
}

String _describe(Object? value) => switch (value) {
  String() => 'the string "$value"',
  num() => 'the number $value',
  bool() => 'the boolean $value',
  List<Object?>() => 'a list of values',
  _ => 'a map',
};
