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

// A differential test of firing: a small model of how handlers fire and
// what each firing costs (the `craft_runtime` blueprint, requirements 9, 10
// and 14, and `craft_limits`, requirement 9), written from the blueprints,
// against the runtime. Each seed writes random templates (stateful ones
// whose instances share their initial state, setters on nested maps and
// lists, events, handler applications and host handlers, payloads left for
// firing) and fires random handlers, of the latest expansion and of earlier
// ones, with random event arguments, under limits close to what the
// firings need. After each firing the errors, the events and the state of
// every instance must be those of the model.

import 'dart:math';

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:test/test.dart';

import 'fuzz_support.dart';

// A value as a template writes it.
sealed class _V {
  bool get leftForFiring;
  String get source;
}

final class _Int extends _V {
  _Int(this.value);
  final int value;
  @override
  bool get leftForFiring => false;
  @override
  String get source => '$value';
}

final class _Data extends _V {
  _Data(this.key);
  final String key;
  @override
  bool get leftForFiring => false;
  @override
  String get source => 'data.$key';
}

final class _Event extends _V {
  _Event(this.key);
  final String key;
  @override
  bool get leftForFiring => true;
  @override
  String get source => 'event.$key';
}

final class _State extends _V {
  _State(this.key);
  final String key;
  @override
  bool get leftForFiring => false;
  @override
  String get source => 'state.$key';
}

final class _ListV extends _V {
  _ListV(this.elements);
  final List<_V> elements;
  @override
  bool get leftForFiring => elements.any((_V e) => e.leftForFiring);
  @override
  String get source => '[${elements.map((_V e) => e.source).join(', ')}]';
}

bool _mapLeftForFiring(Map<String, _V> map) =>
    map.values.any((_V v) => v.leftForFiring);

String _mapSource(Map<String, _V> map) =>
    '{${map.entries.map((MapEntry<String, _V> e) => '${e.key}: ${e.value.source}').join(', ')}}';

// A handler as a template writes it.
sealed class _H {
  String get source;
}

final class _Set extends _H {
  _Set(this.parts, this.value);
  final List<Object> parts;
  final _V value;
  @override
  String get source => 'set state.${parts.join('.')} = ${value.source}';
}

final class _Emit extends _H {
  _Emit(this.name, this.arguments);
  final String name;
  final Map<String, _V> arguments;
  @override
  String get source => 'event "$name" ${_mapSource(arguments)}';
}

final class _Apply extends _H {
  _Apply(this.handler, this.arguments);
  final _H handler;
  final Map<String, _V> arguments;
  @override
  String get source => 'call ${handler.source} ${_mapSource(arguments)}';
}

// `args.hh`: the host handler that the root is given and passes on.
final class _Host extends _H {
  @override
  String get source => 'args.hh';
}

// `args.h`: the handler that the template is given.
final class _Given extends _H {
  @override
  String get source => 'args.h';
}

final class _HList extends _H {
  _HList(this.handlers);
  final List<_H> handlers;
  @override
  String get source => '[${handlers.map((_H h) => h.source).join(', ')}]';
}

// The templates of one seed:
//   root = Column(children: [...for i in data.items: S(h: <rootHandler>, hh: args.hh)]);
//   S {<sState>} = Column(children: [Button(onPressed: <sHandler>), T(h: <sToT>, hh: args.hh)]);
//   T {<tState>} = Button(onPressed: [args.h, <tHandler>]);
// T is left out when [hasT] is false.
final class _Templates {
  _Templates(this.random, this.maxDepth) {
    final int maxDepthOfState = 2 + random.nextInt(8);
    sState = <String, Object>{
      for (int i = 0; i < 1 + random.nextInt(4); i += 1)
        's$i': randomValue(random, maxDepthOfState),
    };
    if (random.nextInt(8) == 0) {
      // A deep chain, so that setters reach maxDepth.
      Object deep = 0;
      for (int i = 0; i < maxDepth - 6 + random.nextInt(4); i += 1) {
        deep = random.nextBool()
            ? <Object>[deep]
            : <String, Object>{'k0': deep};
      }
      sState['s${sState.length}'] = deep;
    }
    tState = <String, Object>{
      for (int i = 0; i < 1 + random.nextInt(2); i += 1)
        's$i': randomValue(random, 3),
    };
    hasT = random.nextInt(3) == 0;
    rootHandler = _handler(_Scope.root, 2);
    sHandler = _handler(_Scope.s, 3);
    sToT = _handler(_Scope.s, 2);
    tHandler = _handler(_Scope.t, 2);
  }

  final Random random;

  /// The limit the state is made to come close to.
  final int maxDepth;
  late final Map<String, Object> sState;
  late final Map<String, Object> tState;
  late final bool hasT;
  late final _H rootHandler;
  late final _H sHandler;
  late final _H sToT;
  late final _H tHandler;

  static const int dataKeys = 4;

  String get source =>
      'import core;\n'
      'widget root = Column(children: [...for i in data.items: '
      'S(h: ${rootHandler.source}, hh: args.hh)]);\n'
      'widget S ${sourceOf(sState)} = Column(children: ['
      'Button(onPressed: ${sHandler.source})'
      '${hasT ? ', T(h: ${sToT.source}, hh: args.hh)' : ''}]);\n'
      'widget T ${sourceOf(tState)} = '
      'Button(onPressed: [args.h, ${tHandler.source}]);\n';

  Map<String, Object> _state(_Scope scope) =>
      scope == _Scope.t ? tState : sState;

  _H _handler(_Scope scope, int depth) {
    final int kind = random.nextInt(depth <= 0 ? 4 : 7);
    switch (kind) {
      case 0 when scope != _Scope.root:
      case 1 when scope != _Scope.root:
        return _Set(_parts(_state(scope)), _value(scope, 2, bare: true));
      case 0 || 1 || 2:
        // e2 is a long name, which an event counts per 16 code units.
        return _Emit(
          <String>['e0', 'e1', 'e2' * 20][random.nextInt(3)],
          _arguments(scope),
        );
      case 3:
        return scope == _Scope.root || random.nextBool() ? _Host() : _Given();
      case 4 || 5:
        return _Apply(_handler(scope, depth - 1), _arguments(scope));
      default:
        return _HList(<_H>[
          for (int i = 0; i < random.nextInt(4); i += 1)
            _handler(scope, depth - 1),
        ]);
    }
  }

  /// Parts that name existing state, mostly, or that name none.
  List<Object> _parts(Map<String, Object> state) {
    final List<List<Object>> existing = <List<Object>>[];
    void walk(Object value, List<Object> at) {
      if (at.isNotEmpty) existing.add(at);
      if (value is List<Object>) {
        for (int i = 0; i < value.length; i += 1) {
          walk(value[i], <Object>[...at, i]);
        }
      } else if (value is Map<String, Object>) {
        for (final MapEntry<String, Object> e in value.entries) {
          walk(e.value, <Object>[...at, e.key]);
        }
      }
    }

    walk(state, const <Object>[]);
    if (random.nextInt(6) == 0) {
      return <Object>[
        's${random.nextInt(state.length + 1)}',
        if (random.nextBool()) random.nextInt(3),
        if (random.nextBool()) 'k${random.nextInt(3)}',
      ];
    }
    return existing[random.nextInt(existing.length)];
  }

  Map<String, _V> _arguments(_Scope scope) => <String, _V>{
    for (int i = 0; i < random.nextInt(4); i += 1)
      'v${random.nextInt(4)}': _value(scope, 2),
  };

  /// A value; only a [bare] one (a setter's whole value) reads data or
  /// event arguments that may be absent.
  _V _value(_Scope scope, int depth, {bool bare = false}) {
    final int absentToo = bare ? 1 : 0;
    switch (random.nextInt(depth <= 0 ? 4 : 5)) {
      case 0:
        return _Int(random.nextInt(9));
      case 1:
        return _Data('v${random.nextInt(dataKeys + absentToo)}');
      case 2:
        return _Event('v${random.nextInt(bare ? 4 : 2)}');
      case 3:
        return scope == _Scope.root
            ? _Int(random.nextInt(9))
            : _State('s${random.nextInt(_state(scope).length)}');
      default:
        return _ListV(<_V>[
          for (int i = 0; i < random.nextInt(3); i += 1)
            _value(scope, depth - 1),
        ]);
    }
  }
}

enum _Scope { root, s, t }

/// An instance of S or T: its template, its element of `data.items`, and
/// how many times an instance at that place was created before.
typedef _Key = (String template, int index, int generation);

/// What the model knows of one expansion: its data, and the state of each
/// instance it expanded, as it read them.
final class _Snapshot {
  _Snapshot(this.data, this.states, this.items, this.generations);
  final Map<String, Object> data;
  final Map<_Key, Map<String, Object>> states;
  final int items;
  final List<int> generations;
}

/// A handler as an expansion gives it: what it is, and the scope and
/// expansion it was evaluated in.
final class _Closure {
  _Closure(this.handler, this.scope, this.owner, this.snapshot, this.given);
  final _H handler;
  final _Scope scope;
  final _Key? owner;
  final _Snapshot snapshot;

  /// What `args.h` stands for in [scope].
  final _Closure? given;
}

/// The model of the runtime: each instance's state, and the generation of
/// the instances at each element.
final class _Model {
  _Model(this.templates, this.limits);

  final _Templates templates;
  final CraftLimits limits;
  final Map<_Key, Map<String, Object>> states = <_Key, Map<String, Object>>{};
  List<int> generations = <int>[];
  int items = 0;

  /// The model of an expansion with [data] that completes: the instances it
  /// keeps, creates and drops.
  _Snapshot expand(Map<String, Object> data) {
    final int n = (data['items']! as List<Object>).length;
    for (int i = 0; i < generations.length; i += 1) {
      if (i >= n) generations[i] += 1;
    }
    while (generations.length < n) {
      generations.add(0);
    }
    items = n;
    final Map<_Key, Map<String, Object>> expanded =
        <_Key, Map<String, Object>>{};
    for (int i = 0; i < n; i += 1) {
      for (final String t in <String>['S', if (templates.hasT) 'T']) {
        final _Key key = (t, i, generations[i]);
        expanded[key] = states[key] ??= t == 'S'
            ? templates.sState
            : templates.tState;
      }
    }
    return _Snapshot(data, expanded, n, List<int>.of(generations));
  }

  bool isExpanded(_Key key) =>
      key.$2 < items && generations[key.$2] == key.$3 && states[key] != null;

  /// The handler of a button of element [index] of [snapshot]: S's, or T's.
  _Closure button(_Snapshot snapshot, int index, {required bool ofT}) {
    final int g = snapshot.generations[index];
    final _Closure root = _Closure(
      templates.rootHandler,
      _Scope.root,
      null,
      snapshot,
      null,
    );
    final _Key s = ('S', index, g);
    if (!ofT) {
      return _Closure(templates.sHandler, _Scope.s, s, snapshot, root);
    }
    final _Closure given = _Closure(
      templates.sToT,
      _Scope.s,
      s,
      snapshot,
      root,
    );
    return _Closure(
      _HList(<_H>[_Given(), templates.tHandler]),
      _Scope.t,
      ('T', index, g),
      snapshot,
      given,
    );
  }
}

/// The model of one firing.
final class _Firing {
  _Firing(this.model, this.arguments);

  final _Model model;
  final Map<String, Object> arguments;
  final List<String> errors = <String>[];
  final List<String> events = <String>[];
  final Map<_Key, Map<String, Object>> staged = <_Key, Map<String, Object>>{};
  int steps = 0;

  CraftLimits get limits => model.limits;

  /// Evaluates [v] as the expansion would, or as firing does when
  /// [firing], counting the steps of evaluating it in that case.
  Object _evaluate(
    _V v,
    _Closure c,
    Map<String, Object> event, {
    required bool firing,
  }) {
    if (firing) steps += 1;
    switch (v) {
      case _Int(:final int value):
        return value;
      case _Data(:final String key):
        return c.snapshot.data[key] ?? missing;
      case _Event(:final String key):
        return event[key] ?? missing;
      case _State(:final String key):
        // Firing reads the state as the firing began; an expansion, as it was
        // then.
        return (firing
            ? model.states[c.owner]
            : c.snapshot.states[c.owner])![key]!;
      case _ListV(:final List<_V> elements):
        return <Object>[
          for (final _V e in elements) _evaluate(e, c, event, firing: firing),
        ];
    }
  }

  /// A setter's value: computed at expansion, or evaluated now and checked.
  Object _payloadValue(_V v, _Closure c, Map<String, Object> event) {
    if (!v.leftForFiring) return _evaluate(v, c, event, firing: false);
    final Object value = _evaluate(v, c, event, firing: true);
    steps += nodesOf(value);
    return value;
  }

  /// An event's or a call's arguments: computed at expansion, or evaluated
  /// now and checked as one map. A call's map is a node of its own, which
  /// takes a step to evaluate; an event's arguments are none (`craft_limits`,
  /// requirement 2).
  Map<String, Object> _payloadMap(
    Map<String, _V> map,
    _Closure c,
    Map<String, Object> event, {
    required bool isNode,
  }) {
    final bool now = _mapLeftForFiring(map);
    if (now && isNode) steps += 1;
    final Map<String, Object> value = <String, Object>{
      for (final MapEntry<String, _V> e in map.entries)
        e.key: _evaluate(e.value, c, event, firing: now),
    };
    if (now) steps += nodesOf(value);
    return value;
  }

  /// The size of event arguments (`craft_limits`, requirement 9): a node per
  /// value and element, and a step per 16 code units of each string.
  static int sizeOf(Map<String, Object> event) => event.entries.fold(
    0,
    (int n, MapEntry<String, Object> e) =>
        n + e.key.length ~/ 16 + _sizeOfValue(e.value),
  );

  static int _sizeOfValue(Object value) => switch (value) {
    String() => 1 + value.length ~/ 16,
    List<Object>() => value.fold(1, (int n, Object e) => n + _sizeOfValue(e)),
    Map<String, Object>() => sizeOf(value) + 1,
    _ => 1,
  };

  void run(_H h, _Closure c, Map<String, Object> event) {
    switch (h) {
      case _Given():
        // args.h is the value it was given, not a value of its own.
        final _Closure given = c.given!;
        return run(given.handler, given, event);
      case _Host():
        steps += 1 + sizeOf(event);
        events.add('host hh ${canonical(event)}');
      case _HList(:final List<_H> handlers):
        steps += 1;
        for (final _H e in handlers) {
          run(e, c, event);
        }
      case _Emit(:final String name, arguments: final Map<String, _V> args):
        steps += 1;
        final Map<String, Object> own = _payloadMap(
          args,
          c,
          event,
          isNode: false,
        );
        steps += name.length ~/ 16 + sizeOf(own) + sizeOf(event);
        events.add(
          'event $name ${canonical(<String, Object>{...own, ...event})}',
        );
      case _Apply(:final _H handler, arguments: final Map<String, _V> args):
        steps += 1;
        final Map<String, Object> own = _payloadMap(
          args,
          c,
          event,
          isNode: true,
        );
        steps += sizeOf(event) + sizeOf(own);
        run(handler, c, <String, Object>{...event, ...own});
      case _Set(:final List<Object> parts, :final _V value):
        steps += 1;
        _set(c.owner!, parts, value, c, event);
    }
  }

  void _set(
    _Key owner,
    List<Object> parts,
    _V v,
    _Closure c,
    Map<String, Object> event,
  ) {
    if (!model.isExpanded(owner)) {
      errors.add('unknownState');
      return;
    }
    final Object value = _payloadValue(v, c, event);
    if (value is Missing) {
      errors.add('absentValue');
      return;
    }
    final Map<String, Object> old = staged[owner] ?? model.states[owner]!;
    int cost = 0;
    Object? replace(Object current, int i) {
      if (i == parts.length) {
        cost += nodesOf(current) + nodesOf(value);
        return value;
      }
      final Object part = parts[i];
      if (current is Map<String, Object> &&
          part is String &&
          current.containsKey(part)) {
        final Object? e = replace(current[part]!, i + 1);
        if (e == null) return null;
        cost += current.length;
        return <String, Object>{...current, part: e};
      }
      if (current is List<Object> && part is int && part < current.length) {
        final Object? e = replace(current[part], i + 1);
        if (e == null) return null;
        cost += current.length;
        return List<Object>.of(current)..[part] = e;
      }
      return null;
    }

    final Object? state = replace(old, 0);
    if (state == null) {
      errors.add('unknownState');
      return;
    }
    steps += cost;
    if (nodesOf(state) > limits.maxNodes) {
      errors.add('nodesExceeded');
    } else if (depthOf(state) > limits.maxDepth) {
      errors.add('depthExceeded');
    } else {
      staged[owner] = state as Map<String, Object>;
    }
  }
}

/// Finds the handler of a button in an expansion: S's at [index], or T's.
Object _handlerIn(Expansion e, int index, {required bool ofT}) {
  final WidgetNode root = e.root as WidgetNode;
  final WidgetNode s =
      (root.arguments['children']! as List<Object>)[index] as WidgetNode;
  final List<Object> children = s.arguments['children']! as List<Object>;
  return (children[ofT ? 1 : 0] as WidgetNode).arguments['onPressed']!;
}

/// The state of each instance of [e], as the model names it.
Map<_Key, String> _statesOf(Expansion e, _Snapshot snapshot) => <_Key, String>{
  for (final ExpandedState s in e.states)
    _keyOf(s.instance, snapshot): canonical(s.value),
};

_Key _keyOf(StateInstance instance, _Snapshot snapshot) {
  final String template = instance.widget.widget;
  // The instance's path starts with the root's children and the element.
  final int index = instance.path.whereType<int>().first;
  return (template, index, snapshot.generations[index]);
}

/// Event arguments for a firing: v0 and v1 always, which the generated
/// payloads in lists and maps read, sometimes more or many more, sometimes
/// lists of about [gap] nodes, and sometimes beyond the limits.
Map<String, Object> _eventArguments(
  Random random,
  CraftLimits limits,
  int gap,
) {
  final Map<String, Object> arguments = <String, Object>{
    for (int i = 0; i < 2 + random.nextInt(3); i += 1)
      'v$i': random.nextInt(3) == 0
          // About as many nodes as the state can still take, so that
          // setters of event.v<i> meet maxNodes exactly.
          ? <Object>[
              for (int j = max(0, gap - 4) + random.nextInt(6); j > 0; j -= 1)
                j,
            ]
          : randomValue(random, 1 + random.nextInt(4)),
  };
  if (random.nextInt(3) == 0) {
    // Many entries, which every event, call and host handler merges, so that
    // firings come close to maxSteps.
    for (int i = 0; i < random.nextInt(1 + limits.maxSteps ~/ 4); i += 1) {
      arguments['x$i'] = i;
    }
  }
  switch (random.nextInt(30)) {
    case 0:
      Object deep = 1;
      for (int i = 0; i < limits.maxDepth; i += 1) {
        deep = <Object>[deep];
      }
      arguments['v0'] = deep;
    case 1:
      arguments['v1'] = 'x' * (limits.maxStringBytes + 1);
    case 2 || 3 || 4 || 5:
      // A string up to maxStringBytes long, whose size every event, call and
      // host handler counts.
      // Its length comes from a generator of its own, so that the rest of
      // the seed's choices stay as they were.
      arguments['s'] = 'y' * Random(gap).nextInt(limits.maxStringBytes + 1);
    case 6 || 7:
      // A long key, which every merge counts per 16 code units, and which
      // can be longer than maxStringBytes.
      arguments['k' * (1 + Random(gap).nextInt(100))] = <String, Object>{
        'n' * Random(gap + 1).nextInt(100): 1,
      };
  }
  return arguments;
}

Map<String, Object> _data(Random random, int items) => <String, Object>{
  'items': <Object>[for (int i = 0; i < items; i += 1) i],
  for (int i = 0; i < _Templates.dataKeys; i += 1)
    'v$i': random.nextInt(4) == 0
        ? <Object>[for (int j = 0; j < random.nextInt(30); j += 1) j]
        : randomValue(random, 1 + random.nextInt(5)),
};

/// Runs one seed; returns the firings it checked.
int _runSeed(int seed, Map<String, int> tally) {
  final Random random = Random(seed);
  // Deep enough for every payload the templates write, which this model
  // does not measure: payloads beyond maxDepth are left to the conformance
  // cases.
  final int maxDepth = 30 + random.nextInt(6);
  final _Templates templates = _Templates(random, maxDepth);
  final String source = templates.source;
  final bool manyInstances = random.nextInt(4) == 0;
  int items = manyInstances ? 10 + random.nextInt(30) : 1 + random.nextInt(3);
  Map<String, Object> data = _data(random, items);

  const int maxStringBytes = 64;
  CraftRuntime build(CraftLimits limits) => CraftRuntime(
    fuzzRegistry(parseLibraryFile(source, limits: limits), limits: limits),
    library: mainLibrary,
    widget: 'root',
    args: const <String, Object?>{'hh': HostHandler('hh')},
    data: data,
  );

  // What the first expansion takes, which the limits are then set close to,
  // so that firings often meet them.
  final Expansion first = build(
    CraftLimits(maxDepth: maxDepth, maxStringBytes: maxStringBytes),
  ).expand();
  expect(first.errors, isEmpty, reason: 'seed $seed\n$source');
  int maxSteps = first.steps + random.nextInt(manyInstances ? 200 : 60);
  int maxNodes = max(
    first.nodes,
    nodesOf(templates.sState) + random.nextInt(40),
  );
  CraftRuntime? runtime;
  late Expansion expansion;
  CraftLimits limits = CraftLimits.defaults;
  while (runtime == null) {
    limits = CraftLimits(
      maxNodes: maxNodes,
      maxSteps: maxSteps,
      maxDepth: maxDepth,
      maxStringBytes: maxStringBytes,
    );
    try {
      runtime = build(limits);
      expansion = runtime.expand();
      expect(expansion.errors, isEmpty, reason: 'seed $seed $limits\n$source');
    } on ParserException catch (error) {
      // The declarations, which hold more than the state, are beyond maxNodes.
      expect(error.limit, CraftLimit.maxNodes, reason: '$error');
      maxNodes += 1 + random.nextInt(8);
    }
  }

  final _Model model = _Model(templates, limits);
  _Snapshot snapshot = model.expand(data);
  // The expansions so far, with their snapshots, for firing old handlers.
  final List<(Expansion, _Snapshot)> earlier = <(Expansion, _Snapshot)>[];
  int firings = 0;
  for (int tap = 0; tap < 8; tap += 1) {
    expect(_statesOf(expansion, snapshot), <_Key, String>{
      for (final MapEntry<_Key, Map<String, Object>> e
          in snapshot.states.entries)
        e.key: canonical(e.value),
    }, reason: 'seed $seed tap $tap: the states before firing\n$source');
    earlier.add((expansion, snapshot));

    // Fire a button of this expansion, or sometimes of an earlier one.
    final (Expansion from, _Snapshot fromSnapshot) = random.nextInt(4) == 0
        ? earlier[random.nextInt(earlier.length)]
        : (expansion, snapshot);
    final int index = random.nextInt(fromSnapshot.items);
    final bool ofT = templates.hasT && random.nextBool();
    final _Key owner = model.button(fromSnapshot, index, ofT: ofT).owner!;
    final Map<String, Object> arguments = _eventArguments(
      random,
      limits,
      limits.maxNodes - nodesOf(model.states[owner]!),
    );
    final FireResult result = runtime.fire(
      _handlerIn(from, index, ofT: ofT),
      arguments,
    );
    firings += 1;

    final _Firing firing = _Firing(model, arguments);
    final String want;
    if (depthOf(arguments) > limits.maxDepth) {
      want = 'errors [depthExceeded] events [] changed false';
      tally['event arguments'] = tally['event arguments']! + 1;
    } else if (holdsLongString(arguments, limits.maxStringBytes)) {
      want = 'errors [stringTooLong] events [] changed false';
      tally['event arguments'] = tally['event arguments']! + 1;
    } else {
      final _Closure closure = model.button(fromSnapshot, index, ofT: ofT);
      firing.run(closure.handler, closure, arguments);
      if (firing.steps > limits.maxSteps) {
        want = 'errors [stepsExceeded] events [] changed false';
        tally['stepsExceeded'] = tally['stepsExceeded']! + 1;
      } else {
        want =
            'errors ${firing.errors} events ${firing.events} '
            'changed ${firing.staged.isNotEmpty}';
        model.states.addAll(firing.staged);
        for (final String error in firing.errors) {
          tally[error] = (tally[error] ?? 0) + 1;
        }
        tally['setters applied'] =
            tally['setters applied']! + firing.staged.length;
      }
    }
    final String got =
        'errors ${result.errors.map((FireError e) => e.kind.name).toList()} '
        'events ${result.events.map(_describe).toList()} '
        'changed ${result.stateChanged}';
    expect(
      got,
      want,
      reason:
          'seed $seed tap $tap: firing ${ofT ? 'T' : 'S'} $index '
          '(model steps ${firing.steps}, $limits)\n'
          'event arguments ${canonical(arguments)}\n$source',
    );

    // The next expansion: sometimes with other data, and another number of
    // elements, which drops instances or creates new ones.
    if (random.nextInt(3) == 0) {
      items = max(1, items + random.nextInt(5) - 3);
      data = _data(random, items);
      runtime.data = data;
    }
    final Expansion next = runtime.expand();
    if (next.errors.isNotEmpty) {
      // Out of the expansion's budget with the new data: an expansion that
      // stops keeps every instance, and this seed stops here.
      expect(next.errors.single.kind.name, endsWith('Exceeded'));
      break;
    }
    expansion = next;
    snapshot = model.expand(data);
  }
  return firings;
}

String _describe(HostEvent event) => switch (event) {
  TemplateEvent(:final String name) =>
    'event $name ${canonical(event.arguments)}',
  HostHandlerEvent(:final HostHandler handler) =>
    'host ${handler.id} ${canonical(event.arguments)}',
};

void main() {
  test('firings match the model of the blueprints', () {
    final Map<String, int> tally = <String, int>{
      'event arguments': 0,
      'stepsExceeded': 0,
      'setters applied': 0,
    };
    int firings = 0;
    final int seeds = fuzzIterations(onTheWeb ? 1200 : 1500);
    for (int seed = fuzzSeed; seed < fuzzSeed + seeds; seed += 1) {
      firings += _runSeed(seed, tally);
    }
    print('firing oracle: $seeds seeds, $firings firings, $tally');
    // The generator must reach every outcome, or the test checks less than
    // it claims.
    expect(firings, greaterThan(seeds * 4));
    for (final String outcome in <String>[
      'stepsExceeded',
      'setters applied',
      'event arguments',
      'unknownState',
      'absentValue',
      'nodesExceeded',
      'depthExceeded',
    ]) {
      expect(tally[outcome] ?? 0, greaterThan(0), reason: outcome);
    }
  }, timeout: const Timeout(Duration(minutes: 30)));
}

/// Whether [value] holds a string or a map key longer than [max] (ASCII, so
/// code units are bytes; `craft_limits`, requirement 6).
bool holdsLongString(Object? value, int max) => switch (value) {
  final String s => s.length > max,
  final List<Object?> l => l.any((Object? e) => holdsLongString(e, max)),
  final Map<Object?, Object?> m => m.entries.any(
    (MapEntry<Object?, Object?> e) =>
        holdsLongString(e.key, max) || holdsLongString(e.value, max),
  ),
  _ => false,
};
