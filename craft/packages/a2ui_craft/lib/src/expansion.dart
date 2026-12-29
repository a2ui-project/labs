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

import 'canonical_json.dart';
import 'rfw/model.dart';

/// A position in an expansion: from the root node, the argument names, map
/// keys and list indexes that lead to it (see the `craft_runtime` blueprint).
typedef ExpansionPath = List<Object>;

/// Why a node of an expansion is an [ErrorNode] (see the `craft_runtime`
/// blueprint, requirement 12).
enum ExpansionErrorKind {
  /// A call names neither a widget nor a function (`craft_functions`).
  unknownFunction,

  /// A call passes an argument that its function does not have
  /// (`craft_functions`).
  invalidArgument,

  /// A host function failed (`craft_functions`).
  functionFailed,

  /// A node that no feature implemented by this engine evaluates, such as a
  /// theme reference.
  notEvaluated,

  /// The root, a template's root or a builder's output is not a widget.
  notAWidget,

  /// A template is called inside its own expansion.
  recursiveWidget,

  /// A widget, builder or handler where only a value is allowed, or a node
  /// where the text format never puts one.
  invalidValue,

  /// A `set state` with no stateful template around it.
  noState,

  /// Evaluation or expansion went deeper than `maxDepth`, a value is nested
  /// deeper, or the host's input is (see the `craft_limits` blueprint).
  depthExceeded,

  /// A value holds a string longer than `maxStringBytes`.
  stringTooLong,

  /// The expansion took more than `maxSteps` evaluation steps.
  stepsExceeded,

  /// The expansion has more than `maxNodes` nodes.
  nodesExceeded,

  /// A widget call of an imported library that failed to load (see
  /// `TemplateRegistry.setFailedLibrary`).
  libraryUnavailable,
}

/// A primitive in an expansion: its fully qualified [name] and its arguments,
/// evaluated and expanded.
final class WidgetNode {
  /// Creates a node for the primitive [name] at [path].
  WidgetNode(this.name, this.arguments, this.path);

  /// The primitive's library and name.
  final FullyQualifiedWidgetName name;

  /// The expanded arguments, in the order the call gives them.
  final Map<String, Object> arguments;

  /// Where the node is.
  final ExpansionPath path;
}

/// The placeholder for a widget whose expansion failed.
final class ErrorNode {
  /// Creates a placeholder at [path].
  ErrorNode(this.kind, this.message, this.path, {this.template, this.source});

  /// The kind of failure.
  final ExpansionErrorKind kind;

  /// A description for authors.
  final String message;

  /// Where the node is.
  final ExpansionPath path;

  /// The declaration whose body holds the node that failed, or null when no
  /// node failed (see the `craft_runtime` blueprint, requirement 12).
  final FullyQualifiedWidgetName? template;

  /// Where the node that failed is written, when its library was parsed with
  /// a source identifier; its start has the line and column.
  final SourceRange? source;
}

/// A [HostWidget] placed in an expansion; the adapter renders the host's
/// widget [id] there.
final class HostWidgetNode {
  /// Creates the node of the host widget [id] at [path].
  HostWidgetNode(this.id, this.path);

  /// The host's identifier.
  final String id;

  /// Where the node is.
  final ExpansionPath path;
}

/// A widget call of [library], which is still loading (see
/// `TemplateRegistry.setPendingLibrary`): the adapter shows a placeholder,
/// and the next expansion after the library is registered fills it in. Not
/// an error.
final class PendingNode {
  /// Creates the placeholder of a call of [library] at [path].
  PendingNode(this.library, this.path);

  /// The library being loaded.
  final LibraryName library;

  /// Where the node is.
  final ExpansionPath path;
}

/// A widget builder in an expansion; the host expands its output with
/// `CraftRuntime.expandBuilder`.
final class BuilderNode {
  /// Creates a builder node; [closure] is opaque to everything but the
  /// runtime that created it.
  BuilderNode(this.path, this.closure);

  /// Where the node is.
  final ExpansionPath path;

  /// The builder and the scope it was written in.
  final Object closure;
}

/// The instance of a stateful template at one position of an expansion.
final class StateInstance {
  /// Creates an instance of [declaration], called as [widget], at [path],
  /// for the [generation] of the declaring library's registration.
  StateInstance(
    this.path,
    this.widget,
    this.declaration,
    this.generation,
    this.value,
  );

  /// Where the template's expansion is.
  final ExpansionPath path;

  /// The template's library and name.
  final FullyQualifiedWidgetName widget;

  /// The declaration the instance was created from.
  final WidgetDeclaration declaration;

  /// The registry's generation of the declaring library (see
  /// `TemplateRegistry.generation`) when the instance was created.
  final int generation;

  /// The current state. The runtime replaces it, never changes it in place,
  /// so an expansion that read it keeps what it read.
  Map<String, Object> value;
}

/// A handler of an expansion: what firing it does (see the `craft_runtime`
/// blueprint, requirement 8).
sealed class HandlerValue {
  const HandlerValue();
}

/// A handler's payload that reads `event.<parts>`: it is evaluated when the
/// handler fires, with the event's arguments (see the `craft_runtime`
/// blueprint, requirement 14).
final class FireTimeValue {
  /// Creates a payload; [closure] is opaque to everything but the runtime
  /// that created it.
  const FireTimeValue(this.closure);

  /// The payload and the scope it was written in.
  final Object closure;
}

/// `event N {...}`: emits the event [name] to the host.
final class EventValue extends HandlerValue {
  /// Creates an event handler.
  const EventValue(this.name, this.arguments);

  /// The event's name.
  final String name;

  /// The event's own arguments: a map of values, or a [FireTimeValue] that
  /// gives one.
  final Object arguments;
}

/// `set state.p = v`: sets the state of [owner] at [parts] to [value].
final class SetStateValue extends HandlerValue {
  /// Creates a state setter.
  const SetStateValue(this.owner, this.parts, this.value);

  /// The stateful instance whose state is set.
  final StateInstance owner;

  /// The path into the state.
  final List<Object> parts;

  /// The value, computed when the handler was expanded, or a
  /// [FireTimeValue].
  final Object value;
}

/// `call H {...}`: applies [handler] with [arguments].
final class HandlerCallValue extends HandlerValue {
  /// Creates a handler application.
  const HandlerCallValue(this.handler, this.arguments);

  /// The handler applied.
  final Object handler;

  /// The arguments, which win over the event's: a map of values, or a
  /// [FireTimeValue] that gives one.
  final Object arguments;
}

/// A handler that the host passes in a template's arguments, identified by
/// [id]; firing it gives the host back its [id].
final class HostHandler extends HandlerValue {
  /// Creates a host handler.
  const HostHandler(this.id);

  /// The host's identifier.
  final String id;

  @override
  bool operator ==(Object other) => other is HostHandler && other.id == id;

  @override
  int get hashCode => id.hashCode;
}

/// A widget that the host passes in a template's arguments, identified by
/// [id]; wherever the template places it, the expansion has a
/// [HostWidgetNode] for the adapter to render.
final class HostWidget {
  /// Creates a host widget.
  const HostWidget(this.id);

  /// The host's identifier.
  final String id;

  @override
  bool operator ==(Object other) => other is HostWidget && other.id == id;

  @override
  int get hashCode => id.hashCode;

  @override
  String toString() => 'HostWidget($id)';
}

/// A stateful instance as an expansion saw it.
final class ExpandedState {
  /// Records [instance] with its current state.
  ExpandedState(this.instance) : value = instance.value;

  /// The instance.
  final StateInstance instance;

  /// Its state when it was expanded.
  final Map<String, Object> value;
}

/// One error of an expansion.
final class ExpansionError {
  /// Creates the report of [node].
  const ExpansionError(this.node);

  /// The placeholder that replaced the failed widget.
  final ErrorNode node;

  /// The kind of failure.
  ExpansionErrorKind get kind => node.kind;

  /// Where the placeholder is.
  ExpansionPath get path => node.path;

  /// See [ErrorNode.template].
  FullyQualifiedWidgetName? get template => node.template;

  /// See [ErrorNode.source].
  SourceRange? get source => node.source;

  /// The template and position of the failure, as in
  /// `main::Card, line 3 column 5 of main.craft`, or null when unknown.
  String? get location {
    final FullyQualifiedWidgetName? template = this.template;
    if (template == null) return null;
    final SourceLocation? start = source?.start;
    return switch (start) {
      SourceLocation(:final int line, :final int column) =>
        '${widgetNameString(template)}, line $line column $column of '
            '${start.source}',
      _ => widgetNameString(template),
    };
  }

  @override
  String toString() {
    final String? location = this.location;
    final String at = path.isEmpty ? 'the root' : path.join('.');
    return 'ExpansionError(${kind.name} at $at'
        '${location == null ? '' : ' in $location'}): ${node.message}';
  }
}

/// The result of expanding a template, or a builder's output.
final class Expansion {
  /// Creates an expansion that counted [steps] and [nodes].
  const Expansion(
    this.root,
    this.states,
    this.errors, {
    this.steps = 0,
    this.nodes = 0,
  });

  /// The root node: a [WidgetNode], a [HostWidgetNode], a [PendingNode] or
  /// an [ErrorNode].
  final Object root;

  /// The libraries of the [PendingNode]s in the tree, in document order:
  /// what the host should fetch. Each call walks the tree, so that subtrees
  /// that an incremental expansion reuses count too.
  Set<LibraryName> get pendingLibraries {
    final Set<LibraryName> found = <LibraryName>{};
    void walk(Object node) {
      switch (node) {
        case PendingNode():
          found.add(node.library);
        case WidgetNode():
          node.arguments.values.forEach(walk);
        case List<Object>():
          node.forEach(walk);
        case Map<String, Object>():
          node.values.forEach(walk);
      }
    }

    walk(root);
    return found;
  }

  /// The stateful instances expanded, in document order.
  final List<ExpandedState> states;

  /// The errors, one per [ErrorNode], in document order.
  final List<ExpansionError> errors;

  /// The evaluation steps and the nodes that the expansion counted against
  /// its budget, up to the limit that stopped it if one did (see the
  /// `craft_limits` blueprint, requirement 8).
  final int steps;
  final int nodes;

  /// The canonical JSON form (see the `craft_runtime` blueprint, requirement
  /// 2).
  Map<String, Object?> toJson() => <String, Object?>{
    'root': canonicalExpansionValue(root),
    'states': <Object?>[
      for (final ExpandedState s in states)
        <String, Object?>{
          'at': s.instance.path,
          'widget': widgetNameString(s.instance.widget),
          'value': canonicalValue(s.value),
        },
    ],
    'errors': <Object?>[
      for (final ExpansionError e in errors)
        <String, Object?>{'at': e.path, 'kind': e.kind.name},
    ],
  };
}

/// `lib::name`, the way names are written in Craft.
String widgetNameString(FullyQualifiedWidgetName name) =>
    '${name.library}::${name.widget}';

/// The canonical JSON form of a node or value of an expansion: values as in
/// `craft_text_format`, and a map with a `"$"` key for every other node.
Object? canonicalExpansionValue(Object value) => switch (value) {
  WidgetNode() => <String, Object?>{
    r'$': 'widget',
    'name': widgetNameString(value.name),
    'args': canonicalExpansionValue(value.arguments),
  },
  HostWidgetNode() => <String, Object?>{r'$': 'hostWidget', 'id': value.id},
  HostWidget() => <String, Object?>{r'$': 'hostWidget', 'id': value.id},
  ErrorNode() => <String, Object?>{r'$': 'error', 'kind': value.kind.name},
  PendingNode() => <String, Object?>{
    r'$': 'pending',
    'library': value.library.toString(),
  },
  BuilderNode() => <String, Object?>{r'$': 'builder'},
  EventValue() => <String, Object?>{
    r'$': 'event',
    'name': value.name,
    'args': _canonicalPayload(value.arguments),
  },
  SetStateValue() => <String, Object?>{
    r'$': 'setState',
    'state': <String, Object?>{
      'at': value.owner.path,
      'widget': widgetNameString(value.owner.widget),
    },
    'parts': value.parts,
    'value': _canonicalPayload(value.value),
  },
  HandlerCallValue() => <String, Object?>{
    r'$': 'call',
    'handler': canonicalExpansionValue(value.handler),
    'args': _canonicalPayload(value.arguments),
  },
  HostHandler() => <String, Object?>{r'$': 'hostHandler', 'id': value.id},
  List<Object>() => <Object?>[
    for (final Object e in value) canonicalExpansionValue(e),
  ],
  Map<String, Object>() => <String, Object?>{
    for (final MapEntry<String, Object> e in value.entries)
      e.key: canonicalExpansionValue(e.value),
  },
  _ => canonicalValue(value),
};

Object? _canonicalPayload(Object payload) => payload is FireTimeValue
    ? const <String, Object?>{r'$': 'fireTime'}
    : canonicalValue(payload);
