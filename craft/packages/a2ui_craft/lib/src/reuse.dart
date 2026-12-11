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

import 'evaluator.dart';
import 'expansion.dart';
import 'functions.dart';
import 'media_context.dart';
import 'name_map.dart';
import 'name_resolution.dart';
import 'rfw/model.dart';
import 'runtime.dart'
    show
        Argument,
        CraftRuntime,
        Deferred,
        Env,
        Failure,
        Pass,
        PrimitiveThunk,
        Stop,
        TemplateThunk,
        Thunk,
        hashesOf;
import 'template_registry.dart';

// Incremental expansion (see the `craft_runtime` blueprint, requirement 15).
//
// The expansion of the root and of each template call at a position is a
// frame. A frame records what its expansion depended on:
//
// - the call and its scope (the thunk), compared by `_sameThunk`;
// - the arguments that it read from outside (its call's), with their
//   values, in the order it read them, whether each was read there for the
//   first time, and at which depth (`ArgumentRead`);
// - the data, state and media parts and the registry answers it read
//   (`Observation`s), its own and those of the frames inside it;
// - the stateful instances in it.
//
// The next expansion of the root reuses the frame's subtree at the same
// position when all of these are the same. Reusing a frame reads its
// arguments again, in order and at the recorded depths, as expanding it
// would: an argument that nothing read yet is evaluated there, once, at the
// depth of that first read, and its steps count. The frame's own steps and
// nodes, which leave out those evaluations, count as if it was expanded
// again, so limits apply to the whole tree.
//
// An argument that a frame evaluates for the first time and that was
// created before the frame started mutes the frame and those inside it:
// what the argument's evaluation reads is part of its value, which the
// frame compares instead.
//
// A frame is not reused (it is tainted) when its subtree holds a builder
// node, whose closure keeps the arguments of its scope for later
// expansions, or when it reads an argument of a scope other than its
// call's. Widget calls and builders made outside a frame reach it only in
// arguments, which are never the same as before (see `_same`), so a frame
// that placed one is expanded again.

/// A frame: while it is expanded, what its expansion reads; afterwards,
/// what reusing it needs (unless it is [tainted]) and the frames directly
/// inside it, whose observations count as its own.
class Frame {
  Frame(
    this.thunk,
    this.position,
    this.pathLength,
    this.depth,
    this.previous,
    this.start,
    this._errorsAt,
    this._stepsAt,
    this._nodesAt,
    this._textAt,
  );

  Thunk thunk;

  /// Its position among the frames directly inside its parent (see
  /// [_position]), the length of its path and its depth.
  final Object position;
  final int pathLength;
  final int depth;

  /// The frame at its position in the previous expansion of the root, while
  /// it is expanded.
  Frame? previous;

  /// When it started (see [CraftRuntime._clock]).
  final int start;

  /// The errors, steps, nodes and text of the pass when it started.
  final int _errorsAt;
  final int _stepsAt;
  final int _nodesAt;
  final int _textAt;

  /// The steps of arguments created before [start] that it evaluated.
  int _externalSteps = 0;

  bool tainted = false;

  /// What it expanded to, its errors, its text, and its steps and nodes
  /// without the steps of arguments that it read from outside, which
  /// reusing it evaluates again when it read them first.
  Object node = missing;
  List<ExpansionError> errors = const <ExpansionError>[];
  int steps = 0;
  int nodes = 0;
  int text = 0;

  List<ArgumentRead> reads = const <ArgumentRead>[];
  List<(Object, StateInstance)> instances = const <(Object, StateInstance)>[];
  List<Observation> observations = const <Observation>[];

  /// The frames directly inside it, in order.
  List<Frame> children = const <Frame>[];

  /// Where the next child is looked for in [previous], and [children] by
  /// position once looking in order failed.
  int _cursor = 0;
  Map<Object, Frame>? _byPosition;

  /// The inputs that its observations and those of [children] read (bits of
  /// [Observation.input]), and their epochs when they last held.
  int _inputs = 0;
  int _data = -1;
  int _media = -1;
  int _state = -1;
  int _registry = -1;

  /// The pass that last checked the observations, and the result.
  int _checked = -1;
  bool _held = false;

  void addRead(ArgumentRead read) {
    if (reads.isEmpty) reads = <ArgumentRead>[];
    reads.add(read);
  }

  void addInstance(Object key, StateInstance instance) {
    if (instances.isEmpty) instances = <(Object, StateInstance)>[];
    instances.add((key, instance));
  }

  void addObservation(Observation observation) {
    if (observations.isEmpty) observations = <Observation>[];
    observations.add(observation);
    _inputs |= observation.input;
  }

  void addChild(Frame child) {
    if (children.isEmpty) children = <Frame>[];
    children.add(child);
    _inputs |= child._inputs;
  }

  /// The child of the previous frame at [position]: in the common case the
  /// one after the last found.
  Frame? previousChild(Object position) {
    final Frame? previous = this.previous;
    if (previous == null) return null;
    final List<Frame> candidates = previous.children;
    if (_cursor < candidates.length &&
        candidates[_cursor].position == position) {
      return candidates[_cursor++];
    }
    return (previous._byPosition ??= <Object, Frame>{
      for (final Frame child in candidates) child.position: child,
    })[position];
  }

  /// Whether its observations, and those of the frames inside it, hold in
  /// [pass]: at once when none of the inputs they read changed since they
  /// last held.
  bool holdIn(Pass pass) {
    if (_checked == pass.id) return _held;
    _checked = pass.id;
    final CraftRuntime runtime = pass.runtime;
    if ((_inputs & Observation.data == 0 || _data == pass.dataEpoch) &&
        (_inputs & Observation.media == 0 || _media == pass.mediaEpoch) &&
        (_inputs & Observation.state == 0 || _state == pass.stateEpoch) &&
        (_inputs & Observation.registry == 0 ||
            _registry == runtime.registry.revision)) {
      return _held = true;
    }
    _held =
        pass.comparisons.take(observations.length) &&
        observations.every((Observation o) => o.holdsIn(pass)) &&
        children.every((Frame c) => c.holdIn(pass));
    if (_held) heldIn(pass);
    return _held;
  }

  /// Records that its observations hold for the inputs of [pass].
  void heldIn(Pass pass) {
    final CraftRuntime runtime = pass.runtime;
    _checked = pass.id;
    _held = true;
    _data = pass.dataEpoch;
    _media = pass.mediaEpoch;
    _state = pass.stateEpoch;
    _registry = runtime.registry.revision;
  }
}

/// The arguments that the frame of [thunk] reads from outside: the call's
/// arguments for a template, the arguments of the call's scope for a
/// primitive, whose arguments are evaluated there.
Map<String, Argument> _outside(Thunk thunk) => switch (thunk) {
  TemplateThunk(:final Map<String, Argument> arguments) => arguments,
  PrimitiveThunk(:final Env site) => site.arguments,
};

/// The key of the position [path] at [depth] among the frames directly
/// inside [frame]: the depth below it and the rest of the path.
Object _position(ExpansionPath path, int depth, Frame frame) {
  final int from = frame.pathLength;
  return from == path.length
      ? depth - frame.depth
      : PathKey(
          depth - frame.depth,
          path.sublist(from),
          hashesOf(path).sublist(from),
        );
}

/// A path, with a number in front, as a key whose hash combines the hashes
/// of its parts (see [NamePath]): no name is hashed again or copied into a new
/// string, and names that template content chooses to collide in a
/// runtime's own string hash do not collide here (see the `craft_limits`
/// blueprint, requirement 10).
final class PathKey {
  PathKey(this.depth, this.parts, this.hashes);

  final int depth;
  final List<Object> parts;
  final List<int> hashes;

  @override
  late final int hashCode = Object.hash(depth, Object.hashAll(hashes));

  @override
  bool operator ==(Object other) {
    if (other is! PathKey ||
        other.depth != depth ||
        other.parts.length != parts.length ||
        other.hashCode != hashCode) {
      return false;
    }
    for (int i = 0; i < parts.length; i += 1) {
      if (other.hashes[i] != hashes[i]) return false;
    }
    for (int i = 0; i < parts.length; i += 1) {
      if (!identical(parts[i], other.parts[i]) && parts[i] != other.parts[i]) {
        return false;
      }
    }
    return true;
  }
}

/// The comparisons that one expansion may make to decide what to reuse (see
/// the `craft_runtime` blueprint, requirement 15): once they run out, every
/// check fails and the rest is expanded again, which the expansion's own
/// budget bounds.
final class Meter {
  Meter(this._left);

  int _left;

  /// Takes [count] comparisons; false when they ran out.
  bool take([int count = 1]) => (_left -= count) >= 0;
}

/// A read of an argument from outside a frame, at a depth.
class ArgumentRead {
  ArgumentRead(this.name, this.hash, this.depth, this.outcome);

  final String name;

  /// The [keyHash] of [name].
  final int hash;
  final int depth;

  /// Its value, or the [Failure] that reading it threw.
  final Object outcome;
}

/// Something outside the runtime's scopes that an expansion read. Each
/// remembers the input it last held for, so that checking it again is cheap
/// while that input is the same object.
sealed class Observation {
  static const int data = 1;
  static const int media = 2;
  static const int state = 4;
  static const int registry = 8;

  /// The input it reads: one of the bits above.
  int get input;

  bool holdsIn(Pass pass);
}

final class _DataObservation extends Observation {
  _DataObservation(this.parts, this.value, this._data);

  @override
  int get input => Observation.data;

  final List<Object> parts;
  final Object value;
  Object _data;

  @override
  bool holdsIn(Pass pass) {
    if (identical(pass.data, _data)) return true;
    if (!_same(pass.comparisons, Pass.readPath(pass.data, parts), value)) {
      return false;
    }
    _data = pass.data;
    return true;
  }
}

final class _MediaObservation extends Observation {
  _MediaObservation(this.parts, this.value, this._media);

  @override
  int get input => Observation.media;

  final List<Object> parts;
  final Object value;
  MediaContext? _media;

  @override
  bool holdsIn(Pass pass) {
    if (identical(pass.media, _media)) return true;
    if (!_same(pass.comparisons, readMedia(pass.media, parts), value)) {
      return false;
    }
    _media = pass.media;
    return true;
  }
}

final class _StateObservation extends Observation {
  _StateObservation(this.instance, this.parts, this.value, this._state);

  @override
  int get input => Observation.state;

  final StateInstance instance;
  final List<Object> parts;
  final Object value;
  Map<String, Object> _state;

  @override
  bool holdsIn(Pass pass) {
    final Map<String, Object> state = instance.value;
    if (identical(state, _state)) return true;
    if (!_same(pass.comparisons, Pass.readPath(state, parts), value)) {
      return false;
    }
    _state = state;
    return true;
  }
}

final class _SymbolObservation extends Observation {
  _SymbolObservation(this.library, this.reference, this.value, this._revision);

  @override
  int get input => Observation.registry;

  final LibraryName library;
  final SymbolReference reference;
  final Object value;
  int _revision;

  @override
  bool holdsIn(Pass pass) {
    final TemplateRegistry registry = pass.registry;
    if (registry.revision == _revision) return true;
    if (!_same(
      pass.comparisons,
      registry.readSymbol(library, reference),
      value,
    )) {
      return false;
    }
    _revision = registry.revision;
    return true;
  }
}

final class _CallObservation extends Observation {
  _CallObservation(
    this.registry,
    this.name,
    this.library,
    this.declaration,
    this.kind,
    this.function,
    this.textArguments,
    this._revision,
  );

  @override
  int get input => Observation.registry;

  final TemplateRegistry registry;
  final String name;
  final LibraryName library;
  final String? declaration;
  final CallKind kind;

  /// The function that a function call calls.
  final LocalFunction? function;

  /// The text arguments of the primitive that a widget call calls, which
  /// its expansion counts (see the `craft_limits` blueprint, requirement
  /// 11).
  final List<String> textArguments;
  int _revision;

  /// Whether it answers the classification of a call named [name] in
  /// [library] and [declaration] of [registry] as it is now.
  bool answers(
    TemplateRegistry registry,
    LibraryName library,
    String? declaration,
  ) =>
      identical(registry, this.registry) &&
      registry.revision == _revision &&
      library == this.library &&
      declaration == this.declaration;

  @override
  bool holdsIn(Pass pass) {
    if (registry.revision == _revision) return true;
    final CallKind now = registry.classify(
      name,
      library: library,
      declaration: declaration,
    );
    final bool same = switch ((kind, now)) {
      (WidgetCall(widget: final ResolvedName a), WidgetCall(widget: final b)) =>
        a.fullName == b.fullName &&
            identical(a.declaration, b.declaration) &&
            identical(
              registry.primitiveTextArguments(b.fullName),
              textArguments,
            ),
      (FunctionCall(key: final String a), FunctionCall(key: final String b)) =>
        a == b && identical(registry.functionsFor(library)[b], function),
      _ => kind.runtimeType == now.runtimeType,
    };
    if (same) _revision = registry.revision;
    return same;
  }
}

/// The last classification of each call (see [Reusing.observeCall]).
final Expando<_CallObservation> _calls = Expando<_CallObservation>();

extension Reusing on Pass {
  /// [Pass.expandWidget] for an expansion of the root that reuses.
  Object expandRecorded(Thunk thunk, ExpansionPath path) {
    final Frame? parent = frames.isEmpty ? null : frames.last;
    final Object position = parent == null ? 0 : _position(path, depth, parent);
    final Frame? previous = parent == null
        ? previousRoot
        : parent.previousChild(position);
    if (previous != null && !previous.tainted) {
      if (_reuse(previous, thunk) case final Object node) {
        _adopt(parent, previous);
        return node;
      }
    }
    final Frame frame = Frame(
      thunk,
      position,
      path.length,
      depth,
      previous,
      tick(),
      errors.length,
      stepCount,
      nodeCount,
      textCount,
    );
    frames.add(frame);
    try {
      frame.node = expandWidgetBody(thunk, path);
    } finally {
      frames.removeLast();
    }
    frame
      ..previous = null
      ..steps = stepCount - frame._stepsAt - frame._externalSteps
      ..nodes = nodeCount - frame._nodesAt
      ..text = textCount - frame._textAt
      ..heldIn(this);
    if (errors.length > frame._errorsAt) {
      frame.errors = errors.sublist(frame._errorsAt);
    }
    _adopt(parent, frame);
    return frame.node;
  }

  void _adopt(Frame? parent, Frame frame) {
    if (parent == null) {
      root = frame;
    } else {
      parent.addChild(frame);
    }
  }

  /// The node of [frame] when it can stand for the expansion of [thunk] at
  /// its position, after counting it and reading again what it read first;
  /// otherwise null, the reads done so far being those that expanding the
  /// frame does first.
  Object? _reuse(Frame frame, Thunk thunk) {
    if (!_sameThunk(comparisons, frame.thunk, thunk)) return null;
    for (final (Object key, StateInstance instance) in frame.instances) {
      if (!comparisons.take() ||
          !identical(instances[key], instance) ||
          instance.generation != registry.generation(instance.widget.library)) {
        return null;
      }
    }
    if (!frame.holdIn(this)) return null;
    final Map<String, Argument> arguments = _outside(thunk);
    final int outer = depth;
    try {
      for (final ArgumentRead read in frame.reads) {
        final Argument? argument = lookupWithHash(
          arguments,
          read.name,
          read.hash,
        );
        if (argument == null || !comparisons.take()) return null;
        depth = read.depth;
        Object outcome;
        try {
          outcome = readArgument(arguments, read.name, read.hash, argument);
        } on Failure catch (failure) {
          outcome = failure;
        }
        if (!_same(comparisons, read.outcome, outcome)) return null;
      }
    } finally {
      depth = outer;
    }
    stepCount += frame.steps;
    if (stepCount > limits.maxSteps) {
      throw Stop(ExpansionErrorKind.stepsExceeded, 'Too many steps.');
    }
    nodeCount += frame.nodes;
    if (nodeCount > limits.maxNodes) {
      throw Stop(ExpansionErrorKind.nodesExceeded, 'Too many nodes.');
    }
    textCount += frame.text;
    if (textCount > limits.maxTextUnits) {
      throw Stop(ExpansionErrorKind.textExceeded, 'Too much text.');
    }
    errors.addAll(frame.errors);
    for (final (Object key, StateInstance instance) in frame.instances) {
      if (seen.add(key)) states.add(ExpandedState(instance));
      for (final Frame outer in frames) {
        outer.addInstance(key, instance);
      }
    }
    frame.thunk = thunk;
    return frame.node;
  }

  /// Reads [argument], named [name] in [arguments], and records the read in
  /// the frames that it comes from outside of.
  Object readArgument(
    Map<String, Argument> arguments,
    String name,
    int hash,
    Argument argument,
  ) {
    if (frames.isEmpty) return argument.read(this);
    final bool first = !argument.isRead;
    final int outer = mute;
    final int at = depth;
    final int before = stepCount;
    if (first && argument.stamp < mute) mute = argument.stamp;
    Object? value;
    Failure? failure;
    try {
      value = argument.read(this);
    } on Failure catch (thrown) {
      failure = thrown;
    } finally {
      mute = outer;
    }
    for (int i = frames.length - 1; i >= 0; i -= 1) {
      final Frame frame = frames[i];
      if (frame.start < argument.stamp) break;
      if (frame.start > outer) continue;
      frame._externalSteps += stepCount - before;
      if (identical(arguments, _outside(frame.thunk))) {
        frame.addRead(ArgumentRead(name, hash, at, failure ?? value!));
      } else {
        // Only a widget call made outside the frame reads another scope's
        // arguments, and the frame read it in an argument that is never the
        // same as before (see `_same`); not recording the read would rely on
        // that.
        frame.tainted = true;
      }
    }
    if (failure != null) throw failure;
    return value!;
  }

  /// Records [observation] in the innermost frame that is not muted.
  void _observe(Observation observation) {
    for (int i = frames.length - 1; i >= 0; i -= 1) {
      if (frames[i].start < mute) {
        frames[i].addObservation(observation);
        return;
      }
    }
  }

  Object observeData(List<Object> parts) {
    final Object value = Pass.readPath(data, parts);
    if (frames.isNotEmpty) _observe(_DataObservation(parts, value, data));
    return value;
  }

  Object observeMedia(List<Object> parts) {
    final Object value = readMedia(media, parts);
    if (frames.isNotEmpty) _observe(_MediaObservation(parts, value, media));
    return value;
  }

  Object observeState(StateInstance? instance, List<Object> parts) {
    final Object value = Pass.readPath(stateOf(instance), parts);
    if (frames.isNotEmpty && instance != null) {
      _observe(_StateObservation(instance, parts, value, instance.value));
    }
    return value;
  }

  Object observeSymbol(LibraryName library, SymbolReference reference) {
    final Object value = registry.readSymbol(library, reference);
    if (frames.isNotEmpty) {
      _observe(
        _SymbolObservation(library, reference, value, registry.revision),
      );
    }
    return value;
  }

  /// Classifies [call], written in [library] and [declaration], as the
  /// registry does; remembers the answer in the call until the
  /// registrations change.
  CallKind observeCall(
    ConstructorCall call,
    LibraryName library,
    String? declaration,
  ) {
    _CallObservation? known = _calls[call];
    if (known == null || !known.answers(registry, library, declaration)) {
      final CallKind kind = registry.classify(
        call.name,
        library: library,
        declaration: declaration,
      );
      _calls[call] = known = _CallObservation(
        registry,
        call.name,
        library,
        declaration,
        kind,
        switch (kind) {
          FunctionCall(:final String key) => registry.functionsFor(
            library,
          )[key],
          _ => null,
        },
        switch (kind) {
          WidgetCall(:final ResolvedName widget) =>
            registry.primitiveTextArguments(widget.fullName),
          _ => const <String>[],
        },
        registry.revision,
      );
    }
    if (frames.isNotEmpty) _observe(known);
    return known.kind;
  }
}

/// Whether expanding [b] does what expanding [a] did, given that the
/// arguments, observations and instances that the expansion read are the
/// same.
bool _sameThunk(Meter m, Thunk a, Thunk b) {
  final Env x = a.site;
  final Env y = b.site;
  if (!identical(a.call, b.call) ||
      x.library != y.library ||
      x.declaration != y.declaration ||
      !_sameObjects(m, x.chain, y.chain)) {
    return false;
  }
  return switch ((a, b)) {
    (final TemplateThunk a, final TemplateThunk b) =>
      identical(a.resolved.declaration, b.resolved.declaration) &&
          a.resolved.fullName == b.resolved.fullName &&
          _sameKeys(m, a.arguments, b.arguments),
    (final PrimitiveThunk a, final PrimitiveThunk b) =>
      a.name == b.name &&
          identical(a.textArguments, b.textArguments) &&
          (a.call != null || _same(m, a.arguments, b.arguments)) &&
          _sameScope(m, x, y),
    _ => false,
  };
}

/// Whether [x] and [y] give the same values for what a node evaluated in
/// them reads, apart from their arguments' values.
bool _sameScope(Meter m, Env x, Env y) =>
    identical(x.instance, y.instance) &&
    _same(m, x.loops, y.loops) &&
    _same(m, x.builderArguments, y.builderArguments) &&
    _sameKeys(m, x.arguments, y.arguments);

bool _sameObjects(Meter m, List<Object> a, List<Object> b) {
  if (a.length != b.length || !m.take(a.length)) return false;
  for (int i = 0; i < a.length; i += 1) {
    if (!identical(a[i], b[i])) return false;
  }
  return true;
}

bool _sameKeys(Meter m, Map<String, Object?> a, Map<String, Object?> b) {
  if (a.length != b.length || !m.take(a.length)) return false;
  final Iterator<String> other = b.keys.iterator;
  for (final String key in a.keys) {
    if (!other.moveNext()) return false;
    final String current = other.current;
    if (!identical(current, key) &&
        (!m.take(key.length >> 4) || current != key)) {
      return false;
    }
  }
  return true;
}

/// Whether [a] and [b], values or what template arguments hold, are the
/// same for every use: equal values with the same canonical form (an
/// integer is not the same as a double, map entries come in the same
/// order), handlers that fire the same way, the same failures. Widget calls
/// and builders are never the same, unless identical.
bool _same(Meter m, Object? a, Object? b) {
  if (identical(a, b)) return true;
  if (!m.take()) return false;
  switch (a) {
    case String():
      return b is String && m.take(a.length >> 4) && a == b;
    case bool():
      return a == b;
    case num():
      return b is num &&
          (a is int) == (b is int) &&
          a == b &&
          a.isNegative == b.isNegative;
    case Missing():
      return b is Missing;
    case List<Object?>():
      if (b is! List<Object?> || a.length != b.length || !m.take(a.length)) {
        return false;
      }
      for (int i = 0; i < a.length; i += 1) {
        if (!_same(m, a[i], b[i])) return false;
      }
      return true;
    case Map<String, Object?>():
      if (b is! Map<String, Object?> || !_sameKeys(m, a, b)) return false;
      // The keys are the same, in the same order: no lookup hashes them.
      final Iterator<Object?> other = b.values.iterator;
      for (final Object? value in a.values) {
        if (!other.moveNext() || !_same(m, value, other.current)) return false;
      }
      return true;
    case HostHandler() || HostWidget():
      return a == b;
    case EventValue():
      return b is EventValue &&
          a.name == b.name &&
          _same(m, a.arguments, b.arguments);
    case SetStateValue():
      return b is SetStateValue &&
          identical(a.owner, b.owner) &&
          _same(m, a.parts, b.parts) &&
          _same(m, a.value, b.value);
    case HandlerCallValue():
      return b is HandlerCallValue &&
          _same(m, a.handler, b.handler) &&
          _same(m, a.arguments, b.arguments);
    case FireTimeValue():
      return b is FireTimeValue &&
          _sameDeferred(m, a.closure as Deferred, b.closure as Deferred);
    case Failure():
      return b is Failure &&
          a.kind == b.kind &&
          a.message == b.message &&
          a.template == b.template &&
          identical(a.source, b.source);
    default:
      return false;
  }
}

/// Whether firing [b] evaluates to what firing [a] does: the same payload
/// at the same depth in the same scope, reading the same arguments, data
/// and media.
bool _sameDeferred(Meter m, Deferred a, Deferred b) {
  final Env x = a.env;
  final Env y = b.env;
  if (!identical(a.payload, b.payload) ||
      a.depth != b.depth ||
      x.library != y.library ||
      x.declaration != y.declaration ||
      !_sameObjects(m, x.chain, y.chain) ||
      !_sameScope(m, x, y)) {
    return false;
  }
  for (final Reference reference in a.references) {
    if (!m.take()) return false;
    final bool same = switch (reference) {
      ArgsReference(:final List<Object> parts) => everyWithHash(
        x.arguments,
        (String key, Argument argument, int hash) =>
            m.take() &&
            ((parts.isNotEmpty &&
                    (partHashes(parts)[0] != hash || parts.first != key)) ||
                _same(
                  m,
                  argument.outcome,
                  lookupWithHash(y.arguments, key, hash)!.outcome,
                )),
      ),
      DataReference(:final List<Object> parts) => _same(
        m,
        Pass.readPath(a.data, parts),
        Pass.readPath(b.data, parts),
      ),
      MediaReference(:final List<Object> parts) => _same(
        m,
        readMedia(a.media, parts),
        readMedia(b.media, parts),
      ),
      _ => true,
    };
    if (!same) return false;
  }
  return true;
}
