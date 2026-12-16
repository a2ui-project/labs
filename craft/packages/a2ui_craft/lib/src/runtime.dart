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

import 'package:meta/meta.dart' show visibleForTesting;

import 'evaluator.dart';
import 'expansion.dart';
import 'functions.dart';
import 'limits.dart';
import 'media_context.dart';
import 'metered_function.dart' show equalityUnits, unitsPerStep;
import 'name_map.dart';
import 'name_resolution.dart';
import 'reuse.dart' show Frame, Meter, PathKey, Reusing;
import 'rfw/model.dart';
import 'template_registry.dart';

/// Something firing a handler gives the host (see the `craft_runtime`
/// blueprint, requirement 9).
sealed class HostEvent {
  const HostEvent(this.arguments);

  /// The merged arguments.
  final Map<String, Object> arguments;
}

/// An `event` handler fired.
final class TemplateEvent extends HostEvent {
  /// Creates the event [name].
  const TemplateEvent(this.name, super.arguments);

  /// The event's name.
  final String name;

  @override
  String toString() => 'TemplateEvent($name, $arguments)';
}

/// A [HostHandler] fired.
final class HostHandlerEvent extends HostEvent {
  /// Creates the firing of [handler].
  const HostHandlerEvent(this.handler, super.arguments);

  /// The host's handler.
  final HostHandler handler;

  @override
  String toString() => 'HostHandlerEvent(${handler.id}, $arguments)';
}

/// Why a handler, or a whole firing, did nothing: a `set state`, a handler
/// whose payload is evaluated when it fires (see the `craft_runtime`
/// blueprint, requirement 14), or a firing that ran out of steps.
enum FireErrorKind {
  /// The instance is no longer in the expansion, or the parts do not name
  /// existing state.
  unknownState,

  /// The value to set is absent.
  absentValue,

  /// A payload calls something that is neither a widget nor a function.
  unknownFunction,

  /// A payload passes a function an argument it does not have.
  invalidArgument,

  /// A host function failed in a payload.
  functionFailed,

  /// A payload holds a node that this engine does not evaluate.
  notEvaluated,

  /// A payload gives, or passes a function, something that is not a value.
  invalidValue,

  /// A payload holds a setter with no stateful template around it.
  noState,

  /// The firing, payloads included, took more than `maxSteps` steps, so it
  /// fired nothing.
  stepsExceeded,

  /// The event arguments, the state that a setter would give, or the
  /// evaluation of a payload are nested deeper than `maxDepth` (see the
  /// `craft_limits` blueprint).
  depthExceeded,

  /// The event arguments, or a value computed by a payload, hold a string
  /// longer than `maxStringBytes`.
  stringTooLong,

  /// The state that a setter would give has more than `maxNodes` nodes.
  nodesExceeded,
}

/// A handler, or a whole firing, that did nothing.
final class FireError {
  /// Creates a firing error of [kind].
  const FireError(this.kind, this.message);

  /// The kind of failure.
  final FireErrorKind kind;

  /// A description for authors.
  final String message;

  @override
  String toString() => 'FireError(${kind.name}): $message';
}

/// What firing a handler did.
final class FireResult {
  /// Creates a result.
  const FireResult(this.events, this.errors, {required this.stateChanged});

  /// The events for the host, in order.
  final List<HostEvent> events;

  /// The handlers that did nothing, in order, or the one error of a firing
  /// that did nothing.
  final List<FireError> errors;

  /// Whether some state was set.
  final bool stateChanged;
}

/// Whether firing [value] can do anything: an event, a setter or a host
/// handler, a handler application of such a handler, or a list holding one.
bool isRunnableHandler(Object? value) => switch (value) {
  EventValue() || SetStateValue() || HostHandler() => true,
  HandlerCallValue() => isRunnableHandler(value.handler),
  List<Object>() => value.any(isRunnableHandler),
  _ => false,
};

/// Expands one template of a [TemplateRegistry] with its arguments, data and
/// local state into a tree of primitives, and fires its handlers (see the
/// `craft_runtime` blueprint). It knows no UI framework: adapters render the
/// [Expansion] and fire the handlers they find in it.
class CraftRuntime {
  /// Creates a runtime for the widget [widget] as written in [library].
  ///
  /// Throws an [ArgumentError] when [args] or [data] is not valid host input
  /// (see [args] and [data]); so do their setters. Input beyond the limits of
  /// the registry is no host error: it makes every expansion an error node
  /// (see the `craft_limits` blueprint).
  CraftRuntime(
    this.registry, {
    required this.library,
    required this.widget,
    Map<String, Object?> args = const <String, Object?>{},
    Object? data,
    MediaContext? media,
    this.incremental = true,
  }) : _media = media {
    _setArgs(args);
    _setData(data);
  }

  /// The libraries and functions templates use.
  final TemplateRegistry registry;

  /// The library the root widget name is resolved from.
  final LibraryName library;

  /// The root widget's name, as a call in [library] would write it.
  final String widget;

  /// Whether [expand] reuses what did not change since the previous
  /// expansion (see the `craft_runtime` blueprint, requirement 15). The
  /// expansion is the same either way; false expands every node again, for
  /// comparison.
  final bool incremental;

  /// The subtrees of the previous expansion of the root, for reuse.
  Frame? _root;

  /// Orders the creation of frames and template arguments.
  int _clock = 0;

  /// Numbers the passes, for checks that hold for a whole pass.
  int _passes = 0;

  /// Count the changes of the data, the media context and the state of any
  /// instance, so that reuse can skip checking what did not change.
  int _dataEpoch = 0;
  int _mediaEpoch = 0;
  int _stateEpoch = 0;

  late Map<String, Object> _args;
  late Object _data;
  CraftLimitException? _argsLimit;
  CraftLimitException? _dataLimit;
  MediaContext? _media;
  final Map<Object, StateInstance> _instances = <Object, StateInstance>{};

  /// The keys whose outputs were expanded, by the path of their builder, so
  /// that [keepBuilderKeys] finds the keys a builder no longer has without
  /// walking every instance.
  final Map<PathKey, NameMap<Object, bool>> _outputKeys =
      <PathKey, NameMap<Object, bool>>{};

  /// How many instances and builder paths the runtime keeps, for tests that
  /// check that they stay bounded.
  @visibleForTesting
  ({int instances, int builders}) get retained =>
      (instances: _instances.length, builders: _outputKeys.length);
  final List<void Function()> _listeners = <void Function()>[];

  /// Each declaration's initial state, converted once and shared by its
  /// instances, since state is never changed in place.
  final Expando<Map<String, Object>> _initialStates =
      Expando<Map<String, Object>>();

  /// The nodes of each state this runtime gave an instance, so that a setter
  /// need not count them again (see `Firing._set`).
  final Expando<int> _stateNodes = Expando<int>();

  /// The limits of expansions and of host input: those of [registry].
  CraftLimits get limits => registry.limits;

  /// The root's arguments: values, possibly holding [HostHandler]s and
  /// [HostWidget]s; empty when they exceed [limits].
  Map<String, Object> get args => _args;
  set args(Map<String, Object?> value) {
    _setArgs(value);
    _notify();
  }

  void _setArgs(Map<String, Object?> value) {
    try {
      _args = _hostValue(value, limits, host: true) as Map<String, Object>;
      _argsLimit = null;
    } on CraftLimitException catch (failure) {
      _args = const <String, Object>{};
      _argsLimit = failure;
    }
  }

  /// The data that `data.` references read: a value; absent when it exceeds
  /// [limits].
  Object get data => _data;
  set data(Object? value) {
    _setData(value);
    _notify();
  }

  void _setData(Object? value) {
    _dataEpoch += 1;
    try {
      _data = _hostValue(value, limits, host: false);
      _dataLimit = null;
    } on CraftLimitException catch (failure) {
      _data = missing;
      _dataLimit = failure;
    }
  }

  /// The media context that `media.` references read (see the
  /// `craft_media_context` blueprint), or null when the host gives none.
  /// Setting a different one notifies listeners; setting an equal one does not.
  MediaContext? get media => _media;
  set media(MediaContext? value) => setMedia(value);

  /// Sets [media] to [value], notifying listeners when it changes unless
  /// [notify] is false; a host that passes false calls [refresh] later.
  /// Returns whether it changed.
  bool setMedia(MediaContext? value, {bool notify = true}) {
    if (value == _media) return false;
    _media = value;
    _mediaEpoch += 1;
    if (notify) _notify();
    return true;
  }

  /// Calls [listener] whenever an expansion may have changed: after a change
  /// of [args], [data] or [media], a [fire] that set state, and [refresh].
  void addListener(void Function() listener) => _listeners.add(listener);

  /// Stops calling [listener].
  void removeListener(void Function() listener) => _listeners.remove(listener);

  /// Tells listeners that the registry changed, or that an expansion may
  /// have changed for another reason (see [setMedia]). First drops the state
  /// of every instance whose template's library was registered again or
  /// removed, so that its old handlers set nothing (see the `craft_runtime`
  /// blueprint, requirement 10).
  void refresh() {
    _instances.removeWhere(
      (Object key, StateInstance instance) =>
          instance.generation != registry.generation(instance.widget.library),
    );
    _notify();
  }

  void _notify() {
    for (final void Function() listener in List<void Function()>.of(
      _listeners,
    )) {
      listener();
    }
  }

  /// Expands the root. Keeps the state of the stateful instances in the
  /// result, and of those inside the output of its builders, and drops all
  /// other state.
  ///
  /// An expansion that exceeds [limits] as a whole (host input beyond them,
  /// too many steps or nodes) is one error node and keeps all state.
  ///
  /// A node that did not change since the previous expansion, with all of
  /// its subtree, is the same object as in that expansion, so an adapter
  /// can skip rebuilding it (see the `craft_runtime` blueprint, requirement
  /// 15).
  Expansion expand() {
    if (_argsLimit ?? _dataLimit case final CraftLimitException input) {
      return Pass(this).stopped(Stop.of(input), const <Object>[]);
    }
    if (incremental) {
      final Pass pass = Pass(this, reuse: true);
      try {
        final Expansion expansion = _expandRoot(pass);
        _root = pass.root;
        return expansion;
      } on Stop {
        // A full expansion tells which limit it exceeds first.
      }
    }
    final Pass pass = Pass(this);
    try {
      return _expandRoot(pass);
    } on Stop catch (stop) {
      return pass.stopped(stop, const <Object>[]);
    }
  }

  Expansion _expandRoot(Pass pass) {
    final ResolvedName? resolved = switch (registry.classify(
      widget,
      library: library,
    )) {
      WidgetCall(widget: final ResolvedName name) => name,
      _ => null,
    };
    pass.depth = 1;
    final Object root = resolved == null
        ? pass.fail(
            const <Object>[],
            ExpansionErrorKind.notAWidget,
            '$widget is not a widget visible from $library.',
          )
        : pass.expandWidget(
            pass.thunk(resolved, NameMap<String, Object>.of(_args)),
            const <Object>[],
          );
    final _PathTrie builders = _PathTrie.of(pass.builders);
    _instances.removeWhere(
      (Object key, StateInstance instance) =>
          !pass.seen.contains(key) &&
          !builders.isBelow(
            (key as PathKey).parts,
            key.hashes,
            // The parts of the instance's path, without its widget name.
            key.parts.length - 2,
          ),
    );
    // A builder in a kept output is below a builder of the root.
    _outputKeys.removeWhere(
      (PathKey builder, _) =>
          !builders.isAtOrBelow(builder.parts, builder.hashes),
    );
    return pass.expansion(root);
  }

  /// Tells the runtime that [builder] has only the outputs of [keys] (such
  /// as the keys of a list's items), so that it drops the state of the
  /// instances in its outputs for other keys: an output expanded again for
  /// such a key starts from its initial state (see the `craft_runtime`
  /// blueprint, requirement 11). The outputs of [keys] keep their state,
  /// whether or not the host expands them again.
  ///
  /// Throws an [ArgumentError] when a key is neither a string nor an
  /// integer.
  void keepBuilderKeys(BuilderNode builder, Iterable<Object> keys) {
    final NameMap<Object, bool> kept = NameMap<Object, bool>();
    for (final Object key in keys) {
      if (key is! String && key is! int) {
        throw ArgumentError.value(key, 'keys', 'Must be strings or integers');
      }
      kept[key] = true;
    }
    final NamePath at = (builder.closure as _PlacedBuilder).path;
    final NameMap<Object, bool>? expanded =
        _outputKeys[PathKey(0, at, at.hashes)];
    if (expanded == null) return;
    final NameMap<Object, bool> gone = NameMap<Object, bool>();
    for (final Object key in expanded.keys.toList()) {
      final int hash = keyHash(key);
      if (kept.getWithHash(key, hash) == null) {
        gone.putWithHash(key, hash, true);
        expanded.remove(key);
      }
    }
    if (gone.isEmpty) return;
    final int length = at.length;
    // Whether the first [count] parts of [key] are a path in a gone output.
    bool inGone(PathKey key, int count) {
      if (count <= length) return false;
      for (int i = 0; i < length; i += 1) {
        if (key.hashes[i] != at.hashes[i] || key.parts[i] != at[i]) {
          return false;
        }
      }
      return gone.getWithHash(key.parts[length], key.hashes[length]) != null;
    }

    // The parts of an instance's key are its path, then its widget name.
    _instances.removeWhere(
      (Object key, _) => inGone(key as PathKey, key.parts.length - 2),
    );
    // And the keys recorded for the builders in those outputs.
    _outputKeys.removeWhere(
      (PathKey builder, _) => inGone(builder, builder.parts.length),
    );
  }

  /// Expands the output of [builder] for the argument [argument], at the
  /// position `builder.path` followed by [key] (a string or an integer that
  /// the host chooses, such as an item's index).
  ///
  /// Throws an [ArgumentError] when [key] is neither, or [argument] is not a
  /// value.
  Expansion expandBuilder(BuilderNode builder, Object key, Object? argument) {
    if (key is! String && key is! int) {
      throw ArgumentError.value(key, 'key', 'Must be a string or an integer');
    }
    final Pass pass = Pass(this);
    final _PlacedBuilder placed = builder.closure as _PlacedBuilder;
    final _Builder closure = placed.builder;
    final int hash = keyHash(key);
    final NamePath path = placed.path.child(key, hash);
    (_outputKeys[PathKey(0, placed.path, placed.path.hashes)] ??=
            NameMap<Object, bool>())
        .putWithHash(key, hash, true);
    final Object root;
    try {
      final Object value;
      try {
        value = _hostValue(argument, limits, host: false);
      } on CraftLimitException catch (failure) {
        throw Stop.of(failure);
      }
      pass.depth = placed.depth;
      root = pass.guard(path, () {
        final Object output = pass.eval(
          closure.node.widget,
          closure.env.withBuilderArgument(
            closure.node.argumentName,
            _builderArgumentHash(closure.node, closure.node.argumentName),
            value,
          ),
        );
        return pass.deeper(
          () => switch (output) {
            Thunk() => pass.expandWidget(output, path),
            HostWidget() => pass.place(output, path),
            _ => throw Pass._failure(
              ExpansionErrorKind.notAWidget,
              'The builder did not give a widget.',
              closure.env,
              closure.node.widget,
            ),
          },
        );
      });
    } on Stop catch (stop) {
      return pass.stopped(stop, path);
    }
    return pass.expansion(root);
  }

  /// Fires [handler], a value found in an expansion, with the arguments that
  /// the primitive firing it supplies (see the `craft_runtime` blueprint,
  /// requirement 9). Tells listeners when it set state.
  ///
  /// A firing that takes more than `maxSteps` steps (see the `craft_limits`
  /// blueprint, requirement 9) gives no event, sets no state and has one
  /// error, [FireErrorKind.stepsExceeded].
  ///
  /// Throws an [ArgumentError] when [eventArguments] is not a map of values.
  FireResult fire(
    Object handler, [
    Map<String, Object?> eventArguments = const <String, Object?>{},
  ]) {
    final Map<String, Object> arguments;
    try {
      arguments =
          _hostValue(eventArguments, limits, host: false)
              as Map<String, Object>;
    } on CraftLimitException catch (failure) {
      return FireResult(const <HostEvent>[], <FireError>[
        FireError(switch (failure.limit) {
          CraftLimit.maxStringBytes => FireErrorKind.stringTooLong,
          _ => FireErrorKind.depthExceeded,
        }, failure.message),
      ], stateChanged: false);
    }
    final Firing firing = Firing(this);
    try {
      firing.run(handler, arguments);
    } on _OutOfSteps {
      return FireResult(const <HostEvent>[], <FireError>[
        FireError(
          FireErrorKind.stepsExceeded,
          'The firing took more than ${limits.maxSteps} steps.',
        ),
      ], stateChanged: false);
    }
    for (final MapEntry<StateInstance, Map<String, Object>> set
        in firing.states.entries) {
      set.key.value = set.value;
    }
    final bool changed = firing.states.isNotEmpty;
    if (changed) _stateEpoch += 1;
    if (changed) _notify();
    return FireResult(firing.events, firing.errors, stateChanged: changed);
  }

  bool _isExpanded(StateInstance instance) =>
      identical(_instances[_instanceKeys[instance]], instance);

  /// The key each instance is kept under in [_instances].
  final Expando<PathKey> _instanceKeys = Expando<PathKey>();

  /// The [nameHash] of [name], the builder argument that [node] declares or
  /// reads, hashed once for this runtime rather than at each read.
  int _builderArgumentHash(BlobNode node, String name) =>
      _builderArgumentHashes[node] ??= nameHash(name);

  final Expando<int> _builderArgumentHashes = Expando<int>();

  StateInstance _instance(
    PathKey key,
    ExpansionPath path,
    ResolvedName resolved,
    WidgetDeclaration declaration,
  ) {
    final int generation = registry.generation(resolved.library);
    final StateInstance? existing = _instances[key];
    if (existing != null &&
        existing.generation == generation &&
        identical(existing.declaration, declaration)) {
      return existing;
    }
    final StateInstance instance = StateInstance(
      NamePath.of(path),
      resolved.fullName,
      declaration,
      generation,
      _initialState(declaration),
    );
    _instanceKeys[instance] = key;
    return _instances[key] = instance;
  }

  Map<String, Object> _initialState(WidgetDeclaration declaration) {
    if (_initialStates[declaration] case final Map<String, Object> state) {
      return state;
    }
    final Map<String, Object> state =
        toValue(declaration.initialState) as Map<String, Object>;
    int nodes = 0;
    void count(Object node) {
      nodes += 1;
      switch (node) {
        case List<Object>():
          node.forEach(count);
        case Map<String, Object>():
          node.values.forEach(count);
      }
    }

    count(state);
    _stateNodes[state] = nodes;
    return _initialStates[declaration] = state;
  }

  /// The key of the instance of [declaration], named [widget], at [path],
  /// which hashes no name again (see [NamePath]).
  static PathKey _instanceKey(
    ExpansionPath path,
    FullyQualifiedWidgetName widget,
    WidgetDeclaration declaration,
  ) => PathKey(
    0,
    <Object>[...path, widget.widget, widget.library],
    <int>[
      ...hashesOf(path),
      _declarationHashes[declaration] ??= nameHash(declaration.name),
      widget.library.hashCode,
    ],
  );

  static final Expando<int> _declarationHashes = Expando<int>();

  /// Converts host input into a value, as `limitedValue` does, also keeping
  /// [HostHandler]s and [HostWidget]s when [host] is true.
  ///
  /// Throws an [ArgumentError] when [value] is not a value, and a
  /// [CraftLimitException] when it exceeds [limits].
  static Object _hostValue(
    Object? value,
    CraftLimits limits, {
    required bool host,
  }) {
    try {
      return limitedValue(
        value,
        limits,
        keep: host ? (Object v) => v is HostHandler || v is HostWidget : null,
      );
    } on FormatException catch (error) {
      throw ArgumentError.value(value, 'value', error.message);
    }
  }
}

/// The paths of builders, so that whether a path is inside one takes time
/// in proportion to the path, however many builders there are.
final class _PathTrie {
  _PathTrie.of(Iterable<NamePath> paths) {
    for (final NamePath path in paths) {
      _PathTrie node = this;
      for (int i = 0; i < path.length; i += 1) {
        final int hash = path.hashes[i];
        node =
            node._children.getWithHash(path[i], hash) ??
            _put(node, path[i], hash);
      }
      node._end = true;
    }
  }

  _PathTrie._();

  static _PathTrie _put(_PathTrie parent, Object part, int hash) {
    final _PathTrie child = _PathTrie._();
    parent._children.putWithHash(part, hash, child);
    return child;
  }

  final NameMap<Object, _PathTrie> _children = NameMap<Object, _PathTrie>();
  bool _end = false;

  /// Whether one of the paths is [parts], whose hashes are [hashes], or a
  /// prefix of it.
  bool isAtOrBelow(List<Object> parts, List<int> hashes) {
    _PathTrie? node = this;
    for (int i = 0; i < parts.length; i += 1) {
      if (node!._end) return true;
      node = node._children.getWithHash(parts[i], hashes[i]);
      if (node == null) return false;
    }
    return node!._end;
  }

  /// Whether one of the paths is a proper prefix of the first [length] parts
  /// of [parts], whose hashes are [hashes].
  bool isBelow(List<Object> parts, List<int> hashes, int length) {
    _PathTrie? node = this;
    for (int i = 0; i < length; i += 1) {
      if (node!._end) return true;
      node = node._children.getWithHash(parts[i], hashes[i]);
      if (node == null) return false;
    }
    return false;
  }
}

/// [name] for a message, its parts truncated.
String _shortName(FullyQualifiedWidgetName name) =>
    '${truncated('${name.library}')}::${truncated(name.widget)}';

/// A reference written [head].[parts] for a message: its first parts, each
/// truncated, so that a message never copies a long path.
String _written(String head, List<Object> parts) => <Object>[
  head,
  for (final Object part in parts.take(4)) truncated('$part', 20),
  if (parts.length > 4) '… (${parts.length} parts)',
].join('.');

/// A firing that ran out of steps.
class _OutOfSteps implements Exception {
  const _OutOfSteps();
}

/// One firing: the events and errors it gives, the state its setters give,
/// set only when it completes, and its steps, which include those of the
/// payloads it evaluates (see the `craft_runtime` blueprint, requirement 14,
/// and `craft_limits`, requirement 9).
class Firing {
  Firing(this.runtime);

  final CraftRuntime runtime;
  final List<HostEvent> events = <HostEvent>[];
  final List<FireError> errors = <FireError>[];
  final Map<StateInstance, Map<String, Object>> states =
      Map<StateInstance, Map<String, Object>>.identity();
  int stepCount = 0;
  Pass? _pass;

  CraftLimits get limits => runtime.limits;

  /// Takes [count] steps, before doing the work they stand for.
  void _step([int count = 1]) {
    stepCount += count;
    if (stepCount > limits.maxSteps) throw const _OutOfSteps();
  }

  void run(Object handler, Map<String, Object> arguments) {
    _step();
    switch (handler) {
      case EventValue():
        if (payload(handler.arguments, arguments, errors)
            case final Map<String, Object> own) {
          _step((handler.name.length >> 4) + _size(own) + _size(arguments));
          events.add(
            TemplateEvent(
              handler.name,
              NameMap<String, Object>.merged(<Map<String, Object>>[
                own,
                arguments,
              ]),
            ),
          );
        }
      case SetStateValue():
        if (_set(handler, arguments) case final FireError error) {
          errors.add(error);
        }
      case HandlerCallValue():
        if (payload(handler.arguments, arguments, errors)
            case final Map<String, Object> own) {
          _step(_size(arguments) + _size(own));
          run(
            handler.handler,
            NameMap<String, Object>.merged(<Map<String, Object>>[
              arguments,
              own,
            ]),
          );
        }
      case HostHandler():
        _step(_size(arguments));
        events.add(HostHandlerEvent(handler, arguments));
      case List<Object>():
        for (final Object e in handler) {
          run(e, arguments);
        }
      default:
    }
  }

  /// The size of an argument map, which each event, handler application
  /// and host handler that merges it counts, so that a firing gives the host
  /// no more than its steps allow (see the `craft_limits` blueprint,
  /// requirement 9): over its entries, one per 16 code units of the key, and
  /// the value's nodes, one per 16 code units of each string and key in it.
  /// Each list and map is measured once.
  int _size(Map<String, Object> arguments) {
    int size = 0;
    for (final MapEntry<String, Object> entry in arguments.entries) {
      size += (entry.key.length >> 4) + _sizeOf(entry.value);
    }
    return size;
  }

  final Expando<int> _sizes = Expando<int>();

  int _sizeOf(Object value) {
    switch (value) {
      case String():
        return 1 + (value.length >> 4);
      case List<Object>():
        return _sizes[value] ??= value.fold<int>(
          1,
          (int size, Object e) => size + _sizeOf(e),
        );
      case Map<String, Object>():
        return _sizes[value] ??= 1 + _size(value);
      default:
        return 1;
    }
  }

  /// [payload] when it was computed at expansion; otherwise its evaluation
  /// with [eventArguments], whose steps are the firing's, or null after
  /// adding why it failed to [errors].
  Object? payload(
    Object payload,
    Map<String, Object> eventArguments,
    List<FireError> errors,
  ) {
    if (payload is! FireTimeValue) return payload;
    final Deferred deferred = payload.closure as Deferred;
    final Pass pass = (_pass ??= Pass(runtime)..firing = this)
      ..event = eventArguments
      ..data = deferred.data
      ..media = deferred.media
      ..depth = deferred.depth;
    try {
      return deferred.evaluate(pass);
    } on Failure catch (failure) {
      errors.add(_error(failure.kind, failure.message));
    } on Stop catch (stop) {
      errors.add(_error(stop.kind, stop.message));
    }
    return null;
  }

  static FireError _error(ExpansionErrorKind kind, String message) =>
      FireError(FireErrorKind.values.byName(kind.name), message);

  /// Sets the state of [setter] in [states], evaluating its value first when
  /// it is a [FireTimeValue], or gives why it did not. Its
  /// steps are its copies and the nodes of the values it replaces and sets
  /// (see the `craft_limits` blueprint, requirement 9), so it does not count
  /// the rest of the state: the old state's nodes are known, and the old
  /// state is within `maxDepth`.
  FireError? _set(SetStateValue setter, Map<String, Object> eventArguments) {
    final StateInstance owner = setter.owner;
    final List<Object> parts = setter.parts;
    if (!runtime._isExpanded(owner)) {
      return const FireError(
        FireErrorKind.unknownState,
        'The template instance is no longer expanded.',
      );
    }
    final List<FireError> failures = <FireError>[];
    final Object? value = payload(setter.value, eventArguments, failures);
    if (value == null) return failures.single;
    if (value is Missing) {
      return FireError(
        FireErrorKind.absentValue,
        '${_written('state', parts)} was not set to an absent value.',
      );
    }
    final Map<String, Object> old = states[owner] ?? owner.value;
    int replaced = 0;
    int added = 0;
    int depth = 0;
    final List<int> hashes = partHashes(parts);
    Object? replace(Object current, int i) {
      if (i == parts.length) {
        (replaced, _) = _measure(current);
        (added, depth) = _measure(value);
        return value;
      }
      switch ((current, parts[i])) {
        case (final Map<String, Object> map, final String key)
            when lookupWithHash(map, key, hashes[i]) != null:
          final Object? element = replace(
            lookupWithHash(map, key, hashes[i])!,
            i + 1,
          );
          if (element == null) return null;
          _step(map.length);
          return NameMap<String, Object>.of(map)
            ..putWithHash(key, hashes[i], element);
        case (final List<Object> list, final int index)
            when index >= 0 && index < list.length:
          final Object? element = replace(list[index], i + 1);
          if (element == null) return null;
          _step(list.length);
          return List<Object>.of(list)..[index] = element;
        default:
          return null;
      }
    }

    final Object? state = parts.isEmpty ? null : replace(old, 0);
    if (state is! Map<String, Object>) {
      return FireError(
        FireErrorKind.unknownState,
        '${_written('state', parts)} does not name existing state.',
      );
    }
    final int nodes =
        (runtime._stateNodes[old] ?? _measure(old).$1) - replaced + added;
    if (nodes > limits.maxNodes) {
      return FireError(
        FireErrorKind.nodesExceeded,
        'The state would have more than ${limits.maxNodes} nodes.',
      );
    }
    // The state map is 1 deep, so the value's root is parts.length + 1 deep.
    if (parts.length + depth > limits.maxDepth) {
      return FireError(
        FireErrorKind.depthExceeded,
        'The state would be nested deeper than ${limits.maxDepth}.',
      );
    }
    runtime._stateNodes[state] = nodes;
    states[owner] = state;
    return null;
  }

  /// The nodes of [value] and its depth; each node is a step.
  (int, int) _measure(Object value) {
    int nodes = 0;
    int measure(Object node) {
      nodes += 1;
      _step();
      int deepest = 0;
      for (final Object e in switch (node) {
        List<Object>() => node,
        Map<String, Object>() => node.values,
        _ => const <Object>[],
      }) {
        final int depth = measure(e);
        if (depth > deepest) deepest = depth;
      }
      return deepest + 1;
    }

    final int depth = measure(value);
    return (nodes, depth);
  }
}

/// A payload left for firing, with what its evaluation reads as it was at
/// expansion: the depth it would have been evaluated at, the data and the
/// media context. Its scope's arguments are read at expansion too.
class Deferred {
  Deferred(
    this.evaluate,
    this.payload,
    this.references,
    this.env,
    this.depth,
    this.data,
    this.media,
  );

  final Object Function(Pass pass) evaluate;

  /// The payload as written, and the references in it.
  final Object? payload;
  final List<Reference> references;
  final Env env;
  final int depth;
  final Object data;
  final MediaContext? media;
}

/// An expansion stopped as a whole by a limit.
class Stop implements Exception {
  Stop(this.kind, this.message);

  Stop.of(CraftLimitException failure)
    : kind = switch (failure.limit) {
        CraftLimit.maxStringBytes => ExpansionErrorKind.stringTooLong,
        _ => ExpansionErrorKind.depthExceeded,
      },
      message = 'The host input: ${failure.message}';

  final ExpansionErrorKind kind;
  final String message;
}

/// The references of a payload, at any depth and each once as written,
/// whether one reads `event`, and the units of walking them: one per
/// reference and per part.
class _Payload {
  _Payload(this.references)
    : readsEvent = references.any((Reference r) => r is EventArgReference),
      units = references.fold(
        0,
        (int n, Reference r) => n + 1 + r.parts.length,
      );

  factory _Payload.of(Object payload) => _Payload(Pass._references(payload));

  final List<Reference> references;
  final bool readsEvent;
  final int units;
}

/// A builder placed at a position of depth [depth].
class _PlacedBuilder {
  _PlacedBuilder(this.builder, this.depth, this.path);

  final _Builder builder;
  final int depth;
  final NamePath path;
}

/// The hashes of the parts of [path].
List<int> hashesOf(ExpansionPath path) => pathHashes(path);

/// An expansion failure, turned into an [ErrorNode] at the innermost widget.
class Failure implements Exception {
  Failure(this.kind, this.message);

  Failure.of(EvaluationException failure)
    : kind = ExpansionErrorKind.values.byName(failure.kind.name),
      message = failure.message;

  final ExpansionErrorKind kind;
  final String message;

  /// The scope of the failing node (see the `craft_runtime` blueprint,
  /// requirement 12); null until [locate] is first called.
  Env? _scope;
  SourceRange? source;

  FullyQualifiedWidgetName? get template => switch (_scope) {
    Env(:final LibraryName library, :final String declaration) =>
      FullyQualifiedWidgetName(library, declaration),
    _ => null,
  };

  /// Records that [node], evaluated in [env], failed or holds what failed:
  /// the first call names the failing node's scope, and the innermost node of
  /// that scope with a source range gives the position.
  void locate(Env env, Object? node) {
    final Env scope = _scope ??= env;
    if (source == null &&
        node is BlobNode &&
        scope.library == env.library &&
        scope.declaration == env.declaration) {
      source = node.source;
    }
  }
}

/// A template argument, evaluated when first read in the scope of the call.
class Argument {
  Argument.value(Object value, this.stamp)
    : _value = value,
      _node = null,
      _env = null;
  Argument.lazy(Object? node, Env env, this.stamp) : _node = node, _env = env;

  final Object? _node;
  final Env? _env;
  Object? _value;
  Object? _failure;

  /// When it was created (see [CraftRuntime._clock]).
  final int stamp;

  bool get isRead => _value != null || _failure != null;

  /// Its value, or the failure that reading it throws; null before it is
  /// read.
  Object? get outcome => _failure ?? _value;

  Object read(Pass pass) {
    if (_failure case final Object failure) throw failure;
    if (_value case final Object value) return value;
    try {
      return _value = pass.eval(_node, _env!);
    } on Stop {
      rethrow;
    } on _OutOfSteps {
      // Backstop: payloads read their arguments at expansion (craft_runtime,
      // requirement 14), so a firing never evaluates one; never cache this.
      rethrow;
    } on Object catch (failure) {
      _failure = failure;
      rethrow;
    }
  }
}

/// The scope a node is evaluated in.
class Env {
  const Env({
    required this.library,
    this.declaration,
    this.arguments = const <String, Argument>{},
    this.instance,
    this.chain = const <WidgetDeclaration>[],
    this.loops = const <Object>[],
    this.builderArguments = const <String, Object>{},
  });

  final LibraryName library;
  final String? declaration;
  final Map<String, Argument> arguments;

  /// The instance of the template whose body is being evaluated, which
  /// `state` references read; null for a template without initial state.
  final StateInstance? instance;

  /// The declarations whose bodies are being expanded, outermost first.
  final List<WidgetDeclaration> chain;

  /// The loop variables in scope, innermost last.
  final List<Object> loops;
  final Map<String, Object> builderArguments;

  Env _copy({List<Object>? loops, Map<String, Object>? builderArguments}) =>
      Env(
        library: library,
        declaration: declaration,
        arguments: arguments,
        instance: instance,
        chain: chain,
        loops: loops ?? this.loops,
        builderArguments: builderArguments ?? this.builderArguments,
      );

  Env withLoop(Object item) => _copy(loops: <Object>[...loops, item]);

  /// With the builder argument [name], whose [nameHash] is [hash], set to
  /// [value].
  Env withBuilderArgument(String name, int hash, Object value) => _copy(
    builderArguments: NameMap<String, Object>.of(builderArguments)
      ..putWithHash(name, hash, value),
  );
}

/// A widget call, evaluated but not yet placed in the tree.
sealed class Thunk {
  Thunk(this.site, this.call);

  /// The scope of the call.
  final Env site;

  /// The call as written, or null for the root.
  final ConstructorCall? call;
}

class PrimitiveThunk extends Thunk {
  PrimitiveThunk(this.name, this.arguments, super.site, super.call);

  final FullyQualifiedWidgetName name;
  final Map<String, Object?> arguments;
}

class TemplateThunk extends Thunk {
  TemplateThunk(this.resolved, this.arguments, super.site, super.call);

  final ResolvedName resolved;
  final Map<String, Argument> arguments;
}

class _Builder {
  _Builder(this.node, this.env);

  final WidgetBuilderDeclaration node;
  final Env env;
}

/// One expansion of a root or a builder's output, or the evaluation of the
/// payloads of one firing.
class Pass {
  /// The runtime's input epochs, for reuse.dart.
  int get dataEpoch => runtime._dataEpoch;
  int get mediaEpoch => runtime._mediaEpoch;
  int get stateEpoch => runtime._stateEpoch;

  /// The root frame of the previous expansion, for reuse.dart.
  Frame? get previousRoot => runtime._root;

  /// The runtime's stateful instances, for reuse.dart.
  Map<Object, StateInstance> get instances => runtime._instances;

  Pass(this.runtime, {this.reuse = false})
    : data = runtime._data,
      media = runtime._media,
      id = runtime._passes++;

  final CraftRuntime runtime;

  /// Whether this expansion of the root reuses subtrees of the previous one
  /// and records its own for the next (see `reuse.dart`).
  final bool reuse;
  final int id;

  /// What `data.` and `media.` references read.
  Object data;
  MediaContext? media;

  /// The firing whose payloads this pass evaluates, or null for an
  /// expansion.
  Firing? firing;

  /// The event arguments that `event.` references read: those of the
  /// handler whose payload is being evaluated in a firing, otherwise null.
  Map<String, Object>? event;
  final List<ExpansionError> errors = <ExpansionError>[];
  final List<ExpandedState> states = <ExpandedState>[];
  final Set<Object> seen = <Object>{};
  final List<NamePath> builders = <NamePath>[];

  /// The depth of the node being evaluated or of the position being placed
  /// (see the `craft_limits` blueprint).
  int depth = 0;
  int stepCount = 0;
  int nodeCount = 0;

  /// The subtrees being expanded, outermost first, while [reuse] is on.
  final List<Frame> frames = <Frame>[];

  /// While a template argument is evaluated for the first time, its stamp:
  /// frames that started after it was created are muted, because what it
  /// reads shows in its value (see `reuse.dart`).
  int mute = _unmuted;
  // The largest integer that is exact on the web too.
  static const int _unmuted = 9007199254740991;

  /// What deciding to reuse may still compare (see `reuse.dart`).
  late final Meter comparisons = Meter(limits.maxSteps);

  /// The root's subtree as this expansion expanded or reused it, for the
  /// next one.
  Frame? root;

  int tick() => runtime._clock++;

  TemplateRegistry get registry => runtime.registry;
  CraftLimits get limits => runtime.limits;

  /// Runs [body] one level deeper.
  T deeper<T>(T Function() body) {
    depth += 1;
    try {
      return body();
    } finally {
      depth -= 1;
    }
  }

  void _step() => _charge(1);

  /// Counts [steps] more steps of this pass's budget, or, in a firing, of
  /// the firing's.
  void _charge(int steps) {
    if (firing case final Firing firing) return firing._step(steps);
    stepCount += steps;
    if (stepCount > limits.maxSteps) {
      throw Stop(
        ExpansionErrorKind.stepsExceeded,
        'The expansion took more than ${limits.maxSteps} steps.',
      );
    }
  }

  void _node() {
    nodeCount += 1;
    if (nodeCount > limits.maxNodes) {
      throw Stop(
        ExpansionErrorKind.nodesExceeded,
        'The expansion has more than ${limits.maxNodes} nodes.',
      );
    }
  }

  /// Evaluates one node with [body], one level deeper, as one step.
  T _evaluating<T>(T Function() body) => deeper(() {
    _step();
    if (depth > limits.maxDepth) {
      throw Failure(
        ExpansionErrorKind.depthExceeded,
        'A node is nested deeper than ${limits.maxDepth}.',
      );
    }
    return body();
  });

  /// The expansion of a pass that [stop] ended: one error node at [path].
  /// The runtime drops no instance because of it.
  Expansion stopped(Stop stop, ExpansionPath path) {
    final ErrorNode node = ErrorNode(
      stop.kind,
      stop.message,
      NamePath.of(path),
    );
    return Expansion(
      node,
      const <ExpandedState>[],
      <ExpansionError>[ExpansionError(node)],
      steps: stepCount,
      nodes: nodeCount,
    );
  }

  Expansion expansion(Object root) =>
      Expansion(root, states, errors, steps: stepCount, nodes: nodeCount);

  ErrorNode fail(
    ExpansionPath path,
    ExpansionErrorKind kind,
    String message, {
    FullyQualifiedWidgetName? template,
    SourceRange? source,
  }) {
    _node();
    final ErrorNode node = ErrorNode(
      kind,
      message,
      NamePath.of(path),
      template: template,
      source: source,
    );
    errors.add(ExpansionError(node));
    return node;
  }

  /// [expand], or an [ErrorNode] at [path] when it fails.
  Object guard(ExpansionPath path, Object Function() expand) {
    try {
      return expand();
    } on Failure catch (failure) {
      return fail(
        path,
        failure.kind,
        failure.message,
        template: failure.template,
        source: failure.source,
      );
    }
  }

  /// A failure of [node], evaluated in [env].
  static Failure _failure(
    ExpansionErrorKind kind,
    String message,
    Env env,
    Object? node,
  ) => Failure(kind, message)..locate(env, node);

  /// The root as a thunk whose arguments are the host's values.
  Thunk thunk(ResolvedName resolved, Map<String, Object> arguments) {
    final Env env = Env(library: resolved.library);
    return resolved.isPrimitive
        ? PrimitiveThunk(resolved.fullName, arguments, env, null)
        : TemplateThunk(
            resolved,
            NameMap.mapped<String, Object, Argument>(
              arguments,
              (Object value) => Argument.value(value, tick()),
            ),
            env,
            null,
          );
  }

  /// Expands [thunk] at [path]. In an expansion of the root that reuses, a
  /// template call or the root reuses the previous expansion's subtree at
  /// [path] when nothing it read changed.
  Object expandWidget(Thunk thunk, ExpansionPath path) =>
      reuse && (thunk is TemplateThunk || frames.isEmpty)
      ? expandRecorded(thunk, path)
      : expandWidgetBody(thunk, path);

  Object expandWidgetBody(Thunk thunk, ExpansionPath path) => guard(path, () {
    switch (thunk) {
      case PrimitiveThunk():
        final Map<String, Object> arguments;
        try {
          arguments = NameMap.mapped<String, Object?, Object>(
            thunk.arguments,
            (Object? node) => eval(node, thunk.site),
          );
        } on Failure catch (failure) {
          failure.locate(thunk.site, thunk.call);
          rethrow;
        }
        final WidgetNode node = WidgetNode(
          thunk.name,
          deeper(() => _placeEntries(arguments, path)),
          NamePath.of(path),
        );
        _node();
        return node;
      case TemplateThunk():
        final WidgetDeclaration declaration = thunk.resolved.declaration!;
        if (thunk.site.chain.any(
          (WidgetDeclaration d) => identical(d, declaration),
        )) {
          throw _failure(
            ExpansionErrorKind.recursiveWidget,
            '${_shortName(thunk.resolved.fullName)} is called inside '
            'its own expansion.',
            thunk.site,
            thunk.call,
          );
        }
        StateInstance? own;
        if (declaration.initialState != null) {
          final PathKey key = CraftRuntime._instanceKey(
            path,
            thunk.resolved.fullName,
            declaration,
          );
          own = runtime._instance(key, path, thunk.resolved, declaration);
          for (final Frame frame in frames) {
            frame.addInstance(key, own);
          }
          if (seen.add(key)) states.add(ExpandedState(own));
        }
        final Env scope = Env(
          library: thunk.resolved.library,
          declaration: declaration.name,
          arguments: thunk.arguments,
          instance: own,
          chain: <WidgetDeclaration>[...thunk.site.chain, declaration],
        );
        final Object root = eval(declaration.root, scope);
        return deeper(
          () => switch (root) {
            Thunk() => expandWidget(root, path),
            HostWidget() => place(root, path),
            _ => throw _failure(
              ExpansionErrorKind.notAWidget,
              'The root of ${_shortName(thunk.resolved.fullName)} did '
              'not give a widget.',
              scope,
              declaration.root,
            ),
          },
        );
    }
  });

  /// Places an evaluated value at [path]: expands its widgets and gives its
  /// builders their position.
  Object place(Object value, ExpansionPath path) {
    if (value is Thunk) return expandWidget(value, path);
    _node();
    switch (value) {
      case HostWidget():
        return HostWidgetNode(value.id, NamePath.of(path));
      case _Builder():
        for (final Frame frame in frames) {
          frame.tainted = true;
        }
        final NamePath at = NamePath.of(path);
        builders.add(at);
        return BuilderNode(NamePath.of(path), _PlacedBuilder(value, depth, at));
      case List<Object>():
        final NamePath at = NamePath.of(path);
        return deeper(
          () => <Object>[
            for (int i = 0; i < value.length; i += 1)
              place(value[i], at.child(i, i.hashCode)),
          ],
        );
      case Map<String, Object>():
        return deeper(() => _placeEntries(value, path));
      case HandlerValue():
        _countHandler(value);
        return value;
      default:
        return value;
    }
  }

  /// [map]'s values placed at [path] followed by each key.
  NameMap<String, Object> _placeEntries(
    Map<String, Object> map,
    ExpansionPath path,
  ) {
    final NamePath at = NamePath.of(path);
    final NameMap<String, Object> result = NameMap<String, Object>();
    eachWithHash(map, (String key, Object value, int hash) {
      result.putWithHash(key, hash, place(value, at.child(key, hash)));
    });
    return result;
  }

  /// Counts the nodes that a handler holds besides its own: the values of an
  /// event's arguments, a setter's value, and the values of a handler
  /// application's arguments and the handler it fires, each time it would
  /// fire it (see the `craft_limits` blueprint, requirement 8).
  void _countHandler(Object handler) {
    switch (handler) {
      case EventValue():
        _countPayload(handler.arguments);
      case SetStateValue(value: FireTimeValue()):
        _node();
      case SetStateValue():
        _countValue(handler.value);
      case HandlerCallValue():
        _countPayload(handler.arguments);
        _countFired(handler.handler);
    }
  }

  /// Counts the arguments of an event or a handler application by their
  /// values, or, when they are left for firing, as one node.
  void _countPayload(Object arguments) => switch (arguments) {
    Map<String, Object>() => arguments.values.forEach(_countValue),
    _ => _node(),
  };

  void _countFired(Object handler) {
    _node();
    _countHandler(handler);
    if (handler is List<Object>) handler.forEach(_countFired);
  }

  /// Counts a value's nodes: itself and those of its elements.
  void _countValue(Object value) {
    _node();
    switch (value) {
      case List<Object>():
        value.forEach(_countValue);
      case Map<String, Object>():
        value.values.forEach(_countValue);
    }
  }

  /// Evaluates [node] in [env], one level deeper, as one step.
  Object eval(Object? node, Env env) {
    try {
      return _evaluating(() => _eval(node, env));
    } on Failure catch (failure) {
      failure.locate(env, node);
      rethrow;
    } on EvaluationException catch (failure) {
      throw Failure.of(failure)..locate(env, node);
    }
  }

  Object _eval(Object? node, Env env) {
    // A reference counts a step per 16 parts, besides the step of its node
    // (see the `craft_limits` blueprint, requirement 8).
    if (node case Reference(
      :final List<Object> parts,
    ) when parts.length >= 16) {
      _charge(parts.length ~/ 16);
    } else if (node case SetStateHandler(
      :final Reference stateReference,
    ) when stateReference.parts.length >= 16) {
      _charge(stateReference.parts.length ~/ 16);
    }
    return _evalNode(node, env);
  }

  Object _evalNode(Object? node, Env env) => switch (node) {
    null || Missing() => missing,
    bool() ||
    int() ||
    double() ||
    String() ||
    HostHandler() ||
    HostWidget() => node,
    List<Object?>() => _list(node, env),
    Map<String, Object?>() => NameMap.mapped<String, Object?, Object>(
      node,
      (Object? value) => eval(value, env),
    ),
    ArgsReference() => _readArgs(node.parts, env),
    DataReference() => observeData(node.parts),
    StateReference() => observeState(env.instance, node.parts),
    EventArgReference() => readPath(
      event ??
          (throw Failure(
            ExpansionErrorKind.invalidValue,
            '${_written('event', node.parts)} is read outside the payload of a '
            'handler.',
          )),
      node.parts,
    ),
    LoopReference() =>
      node.loop >= 0 && node.loop < env.loops.length
          ? readPath(env.loops[env.loops.length - 1 - node.loop], node.parts)
          : throw Failure(
              ExpansionErrorKind.invalidValue,
              'loop${node.loop} has no enclosing loop.',
            ),
    WidgetBuilderArgReference() => readPath(
      lookupWithHash(
            env.builderArguments,
            node.argumentName,
            runtime._builderArgumentHash(node, node.argumentName),
          ) ??
          (throw Failure(
            ExpansionErrorKind.invalidValue,
            '${truncated(node.argumentName)} is not the argument of an '
            'enclosing builder.',
          )),
      node.parts,
    ),
    SymbolReference() => observeSymbol(env.library, node),
    ConstructorCall() => _call(node, env),
    Switch() => _switch(node, env),
    WidgetBuilderDeclaration() => _Builder(node, env),
    EventHandler() => EventValue(
      node.eventName,
      _payload(
        node.eventArguments,
        env,
        (Pass pass) => pass._values(
          NameMap.mapped<String, Object?, Object>(
            node.eventArguments,
            (Object? value) => pass.eval(value, env),
          ),
          () => 'An argument of event "${truncated(node.eventName)}"',
        ),
      ),
    ),
    SetStateHandler() => SetStateValue(
      env.instance ??
          (throw Failure(
            ExpansionErrorKind.noState,
            'set ${_written('state', node.stateReference.parts)} is not in a '
            'template with initial '
            'state; state is only that of the template whose body reads it.',
          )),
      // Parts of a registered library, which are unmodifiable.
      node.stateReference.parts,
      _payload(
        node.value,
        env,
        (Pass pass) => pass._values(
          pass.eval(node.value, env),
          () =>
              'The value of set '
              '${_written('state', node.stateReference.parts)}',
        ),
      ),
    ),
    MediaReference() => observeMedia(node.parts),
    ThemeReference() => throw Failure(
      ExpansionErrorKind.notEvaluated,
      '${_written('theme', node.parts)} is not evaluated by this engine.',
    ),
    _ => throw Failure(
      ExpansionErrorKind.invalidValue,
      'A ${node.runtimeType} cannot be evaluated here.',
    ),
  };

  /// The state that a `state` reference in a body of [instance] reads: in a
  /// firing, the state when the firing began, since a firing sets state only
  /// when it completes.
  Object stateOf(StateInstance? instance) => instance?.value ?? missing;

  /// A handler's [payload] (written in [env]) computed with [evaluate], or,
  /// when it reads `event.`, a [FireTimeValue] that a firing computes with
  /// [evaluate]. The arguments it reads are read now, so that they are those
  /// of this expansion; a failure to read one fails the firing that reads it.
  Object _payload(
    Object? payload,
    Env env,
    Object Function(Pass pass) evaluate,
  ) {
    final _Payload? found = switch (payload) {
      null || bool() || num() || String() => null,
      _ => _payloads[payload] ??= _Payload.of(payload),
    };
    if (found == null || !found.readsEvent) return evaluate(this);
    final List<Reference> references = found.references;
    // Walking the references, and their parts, is a step per 16 (see the
    // `craft_limits` blueprint, requirement 8).
    _charge(found.units ~/ 16);
    void read(String key, Argument argument, int hash) {
      try {
        readArgument(env.arguments, key, hash, argument);
      } on Failure {
        // Kept by the argument, and thrown again when a firing reads it.
      }
    }

    for (final Reference r in references) {
      switch (r) {
        case ArgsReference(parts: <Object>[]):
          _chargeAllArguments(env);
          eachWithHash(env.arguments, read);
        case ArgsReference(parts: <Object>[final String name, ...]):
          final int hash = partHashes(r.parts)[0];
          if (lookupWithHash(env.arguments, name, hash)
              case final Argument argument) {
            read(name, argument, hash);
          }
        case DataReference():
          observeData(r.parts);
        case MediaReference():
          observeMedia(r.parts);
        default:
      }
    }
    return FireTimeValue(
      Deferred(evaluate, payload, references, env, depth, data, media),
    );
  }

  /// What [_payload] needs of each payload, found once.
  static final Expando<_Payload> _payloads = Expando<_Payload>();

  /// The references in [node] and in its children, at any depth, each
  /// once. A `let` binding's value can be at many places in a payload, so
  /// each list, map and node is visited once, and the walk takes time in
  /// proportion to the payload's source, not to the nodes it stands for.
  static List<Reference> _references(Object? node) {
    final List<Reference> found = <Reference>[];
    final Set<Object> visited = Set<Object>.identity();
    void visit(Object? node) {
      if (node == null || node is String || node is num || node is bool) {
        return;
      }
      if (!visited.add(node)) return;
      if (node is Reference) found.add(node);
      libraryNodeChildren(node).forEach(visit);
    }

    visit(node);
    return found;
  }

  List<Object> _list(List<Object?> list, Env env) {
    final List<Object> result = <Object>[];
    for (final Object? element in list) {
      _addElement(result, element, env);
    }
    return result;
  }

  /// Adds the elements that [element] gives: a loop one per item, a loop
  /// whose output is a loop those of the inner loop for each item.
  void _addElement(List<Object> result, Object? element, Env env) {
    if (element is! Loop) {
      result.add(eval(element, env));
      return;
    }
    _evaluating(() {
      if (eval(element.input, env) case final List<Object> items) {
        for (final Object item in items) {
          _addElement(result, element.output, env.withLoop(item));
        }
      }
    });
  }

  /// Reading every argument of [env] (`args` alone) is a step per 16
  /// arguments (see the `craft_limits` blueprint, requirement 8).
  void _chargeAllArguments(Env env) => _charge(env.arguments.length ~/ 16);

  Object _readArgs(List<Object> parts, Env env) {
    if (parts.isEmpty) {
      _chargeAllArguments(env);
      final NameMap<String, Object> all = NameMap<String, Object>();
      eachWithHash(env.arguments, (String key, Argument a, int hash) {
        all.putWithHash(key, hash, readArgument(env.arguments, key, hash, a));
      });
      return all;
    }
    final Object name = parts.first;
    if (name is! String) return missing;
    final int hash = partHashes(parts)[0];
    final Argument? argument = lookupWithHash(env.arguments, name, hash);
    if (argument == null) return missing;
    return readPath(
      readArgument(env.arguments, name, hash, argument),
      parts,
      1,
    );
  }

  /// The value at [parts] (from [from] on) under [root]; it stops at the
  /// first absent value, so it walks no more parts than [root] is deep.
  static Object readPath(Object root, List<Object> parts, [int from = 0]) {
    Object current = root;
    List<int>? hashes;
    for (int i = from; i < parts.length && current is! Missing; i += 1) {
      final Object part = parts[i];
      current = switch ((current, part)) {
        (final Map<String, Object> map, final String key) =>
          lookupWithHash(map, key, (hashes ??= partHashes(parts))[i]) ??
              missing,
        (final List<Object> list, final int index)
            when index >= 0 && index < list.length =>
          list[index],
        _ => missing,
      };
    }
    return current;
  }

  /// [value] when it holds only values, otherwise an `invalidValue` failure
  /// whose message says that what it found is not allowed in [place] (such
  /// as "the argument value of orElse"). Each node checked is one step.
  Object _values(
    Object value,
    String Function() place, {
    bool handlers = false,
  }) {
    _step();
    switch (value) {
      case List<Object>():
        for (final Object e in value) {
          _values(e, place, handlers: handlers);
        }
      case Map<String, Object>():
        for (final Object e in value.values) {
          _values(e, place, handlers: handlers);
        }
      case HandlerValue() when handlers:
        break;
      case Thunk() || HostWidget() || _Builder() || HandlerValue():
        final String found = switch (value) {
          PrimitiveThunk(:final FullyQualifiedWidgetName name) =>
            'the widget ${_shortName(name)}',
          TemplateThunk(:final ResolvedName resolved) =>
            'the widget ${_shortName(resolved.fullName)}',
          HostWidget() => 'a host widget',
          _Builder() => 'a widget builder',
          _ => 'a handler',
        };
        throw Failure(
          ExpansionErrorKind.invalidValue,
          '${place()} is $found, but must be a value'
          '${handlers ? ' or a handler' : ''}.',
        );
    }
    return value;
  }

  Object _call(ConstructorCall call, Env env) {
    switch (observeCall(call, env.library, env.declaration)) {
      case AbsentCall():
        checkCallArguments(call, const <String>{});
        return missing;
      case HandlerApplication():
        checkCallArguments(call, const <String>{'handler', 'arguments'});
        final Object handler = _values(
          switch (call.arguments['handler']) {
            final Object node => eval(node, env),
            null => missing,
          },
          () => 'The handler of call',
          handlers: true,
        );
        final Object? node = call.arguments['arguments'];
        return HandlerCallValue(
          handler,
          _payload(node, env, (Pass pass) {
            final Object arguments = pass._values(switch (node) {
              final Object node => pass.eval(node, env),
              null => const <String, Object>{},
            }, () => 'An argument of call');
            if (arguments is! Map<String, Object>) {
              throw Failure(
                ExpansionErrorKind.invalidValue,
                'The arguments of call are not a map.',
              );
            }
            return arguments;
          }),
        );
      case WidgetCall(widget: final ResolvedName resolved):
        // A template call keeps each argument for its first read: a step per
        // 16 (see the `craft_limits` blueprint, requirement 8).
        if (!resolved.isPrimitive) _charge(call.arguments.length ~/ 16);
        return resolved.isPrimitive
            ? PrimitiveThunk(resolved.fullName, call.arguments, env, call)
            : TemplateThunk(
                resolved,
                NameMap.mapped<String, Object?, Argument>(
                  call.arguments,
                  (Object? node) => Argument.lazy(node, env, tick()),
                ),
                env,
                call,
              );
      case FunctionCall(:final String key):
        final LocalFunction function = registry.functionsFor(env.library)[key]!;
        checkCallArguments(call, function.arguments.keys.toSet());
        return invokeFunction(
          key,
          function,
          <String, Object>{
            for (final MapEntry<String, Object?> a in call.arguments.entries)
              a.key: _values(
                eval(a.value, env),
                () =>
                    'The argument ${truncated(a.key)} of '
                    '${truncated(call.name)}',
              ),
          },
          limits,
          charge: _charge,
        );
      case UnknownCall():
        if (call.name == env.declaration ||
            call.name == '${env.library}::${env.declaration}') {
          throw EvaluationException(
            EvaluationErrorKind.unknownFunction,
            '${truncated(call.name)} calls itself, but a declaration cannot: '
            'its own '
            'name never resolves to it, so templates are not recursive.',
          );
        }
        throw EvaluationException(
          EvaluationErrorKind.unknownFunction,
          '${truncated(call.name)} is neither a widget nor a function '
          'callable from '
          '${env.library}.',
        );
    }
  }

  Object _switch(Switch node, Env env) {
    final Object input = _values(
      eval(node.input, env),
      () => 'The input of switch',
    );
    for (final MapEntry<Object?, Object> c in node.outputs.entries) {
      if (c.key == null) continue;
      final Object key = _values(eval(c.key, env), () => 'A key of switch');
      _charge(equalityUnits(input, key) ~/ unitsPerStep);
      if (valueEquals(input, key)) {
        return eval(c.value, env);
      }
    }
    return node.outputs.containsKey(null)
        ? eval(node.outputs[null], env)
        : missing;
  }
}
