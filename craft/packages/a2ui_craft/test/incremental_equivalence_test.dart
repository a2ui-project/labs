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

// Checks that incremental expansion gives what a full expansion gives (see
// the `craft_runtime` blueprint, requirement 15): two runtimes, one that
// reuses unchanged subtrees and one that expands everything, go through the
// same random updates (data, arguments, firing, media, registrations,
// builder outputs), and their expansions, firings and builder outputs must
// be the same after every step. They start from every case of the runtime,
// media and limits suites, and from random templates under random limits.
//
// CRAFT_EQUIVALENCE_ROUNDS (default 1) multiplies the number of runs.

import 'dart:convert';
import 'dart:math';

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:test/test.dart';

import 'conformance/conformance_harness.dart';
import 'conformance/harness_io.dart';
import 'conformance/runtime_engine.dart';

final int _rounds =
    int.tryParse(environment('CRAFT_EQUIVALENCE_ROUNDS') ?? '') ?? 1;

void main() {
  for (final String suite in <String>[
    'craft/craft_runtime.yaml',
    'craft/craft_media_context.yaml',
    'craft/craft_limits.yaml',
  ]) {
    group(suite, () {
      for (final ConformanceTestCase c in loadConformanceSuite(suite)) {
        if (c['action'] != 'expand_template') continue;
        final String name = c['name']! as String;
        test(name, () {
          for (int run = 0; run < 2 * _rounds; run += 1) {
            _Twins(c).run(Random(Object.hash(name, run)), steps: 12);
          }
        });
      }
    });
  }
  group('random templates', () {
    for (int seed = 0; seed < 150 * _rounds; seed += 1) {
      test('seed $seed', () {
        final Random random = Random(seed);
        final _Twins twins = _randomTwins(random);
        twins.run(random, steps: 25);
      });
    }
  });
}

/// A runtime that reuses and one that does not, set up from one case.
class _Twins {
  _Twins(this.c, {this.variant})
    : reusing = RuntimeEngine(c),
      full = RuntimeEngine(c, incremental: false),
      libraries = <String, Object?>{
        ...?c['libraries'] as Map<String, Object?>?,
      };

  final ConformanceTestCase c;

  /// The sources registered, by library name.
  final Map<String, Object?> libraries;

  /// Writes another source for one of [libraries], or null.
  final (String, String) Function(Random random)? variant;

  /// The library objects each runtime last registered, by name.
  final List<Map<String, RemoteWidgetLibrary>> _kept =
      <Map<String, RemoteWidgetLibrary>>[
        <String, RemoteWidgetLibrary>{},
        <String, RemoteWidgetLibrary>{},
      ];
  final RuntimeEngine reusing;
  final RuntimeEngine full;
  final List<String> log = <String>[];
  final List<Object?> _dataPool = <Object?>[];
  final List<Map<String, Object?>> _argsPool = <Map<String, Object?>>[];
  Expansion? _a, _b, _previousA, _previousB;

  Iterable<RuntimeEngine> get _both => <RuntimeEngine>[reusing, full];

  void run(Random random, {required int steps}) {
    for (final Object? step in c['steps'] as List<Object?>? ?? <Object?>[]) {
      final Map<String, Object?> s = step! as Map<String, Object?>;
      if (s['data'] case final Object data) _dataPool.add(caseData(data));
      if (s.containsKey('args')) {
        _argsPool.add(
          caseArgs(s['args'], s['host_handlers'], s['host_widgets']),
        );
      }
    }
    _expand('initial');
    for (int i = 0; i < steps; i += 1) {
      _step(random, 'step ${i + 1}');
    }
  }

  void _expand(String label) {
    _previousA = _a;
    _previousB = _b;
    _a = reusing.runtime.expand();
    _b = full.runtime.expand();
    _expectSame(_a!, _b!, label);
  }

  void _expectSame(Expansion a, Expansion b, String label) {
    expect(
      _describe(a),
      _describe(b),
      reason: '$label after ${log.join(', ')} of\n${_source()}',
    );
  }

  String _source() => const JsonEncoder.withIndent(
    '  ',
  ).convert(<String, Object?>{'libraries': libraries, 'limits': c['limits']});

  void _step(Random random, String label) {
    switch (random.nextInt(12)) {
      case 0 || 1 || 2 || 3:
        _fire(random, label);
      case 4 || 5:
        final Object? data = _dataPool.isNotEmpty && random.nextInt(4) == 0
            ? _dataPool[random.nextInt(_dataPool.length)]
            : _mutate(reusing.runtime.data, random);
        log.add('data ${_show(data)}');
        for (final RuntimeEngine e in _both) {
          e.runtime.data = data;
        }
      case 6:
        final Map<String, Object?> args =
            _argsPool.isNotEmpty && random.nextInt(4) == 0
            ? _argsPool[random.nextInt(_argsPool.length)]
            : _mutate(reusing.runtime.args, random)! as Map<String, Object?>;
        log.add('args ${_show(args)}');
        for (final RuntimeEngine e in _both) {
          e.runtime.args = args;
        }
      case 7:
        final MediaContext? media = _media[random.nextInt(_media.length)];
        log.add('media $media');
        for (final RuntimeEngine e in _both) {
          e.runtime.media = media;
        }
      case 8:
        _register(random);
      case 9 || 10:
        _build(random, label);
        return;
      default:
        log.add('nothing');
    }
    _expand(label);
  }

  void _fire(Random random, String label) {
    final bool stale = _previousA != null && random.nextInt(4) == 0;
    final List<List<Object>> paths = _handlers((stale ? _previousA : _a)!.root);
    if (paths.isEmpty) return;
    final List<Object> path = paths[random.nextInt(paths.length)];
    final Map<String, Object?> arguments = <String, Object?>{
      'value': _scalar(random),
      if (random.nextBool()) 'step': random.nextInt(3),
    };
    log.add('fire${stale ? ' stale' : ''} $path ${_show(arguments)}');
    final FireResult a = reusing.runtime.fire(
      _at((stale ? _previousA : _a)!.root, path),
      arguments,
    );
    final FireResult b = full.runtime.fire(
      _at((stale ? _previousB : _b)!.root, path),
      arguments,
    );
    expect(
      _describeFiring(a),
      _describeFiring(b),
      reason: '$label: firing after ${log.join(', ')} of\n${_source()}',
    );
  }

  void _register(Random random) {
    // A host may expand before it tells the runtimes (see refresh).
    final bool refresh = random.nextInt(4) != 0;
    switch (random.nextInt(6)) {
      case 0 || 1 when libraries.isNotEmpty:
        final (String name, String source) = switch (variant) {
          final (String, String) Function(Random) variant
              when random.nextBool() =>
            variant(random),
          _ => _pickLibrary(random),
        };
        libraries[name] = source;
        log.add('register $name');
        for (final (int i, RuntimeEngine e) in _both.indexed) {
          _setLibrary(
            e,
            i,
            name,
            parseLibraryFile(source, sourceIdentifier: name),
          );
        }
      case 2 when libraries.isNotEmpty:
        final (String name, String source) = _pickLibrary(random);
        log.add('register $name again as the same object');
        for (final (int i, RuntimeEngine e) in _both.indexed) {
          _setLibrary(
            e,
            i,
            name,
            _kept[i][name] ?? parseLibraryFile(source, sourceIdentifier: name),
          );
        }
      case 3:
        final bool described = random.nextBool();
        log.add('primitives ${described ? 'with' : 'without'} metadata');
        for (final RuntimeEngine e in _both) {
          for (final MapEntry<String, Object?> p
              in (c['primitives'] as Map<String, Object?>? ?? _corePrimitives)
                  .entries) {
            e.registry.setPrimitiveLibrary(
              LibraryName(p.key.split('.')),
              _Primitives(<String>[
                ...(p.value as Map<String, Object?>? ?? <String, Object?>{})
                    .keys,
              ], described: described),
            );
          }
        }
      case 4:
        log.add('host functions');
        for (final RuntimeEngine e in _both) {
          e.registry.setHostFunctions(
            const LibraryName(<String>['fmt']),
            <String, LocalFunction>{
              'fail': LocalFunction(
                arguments: const <String, FunctionArgType>{},
                implementation: (DynamicMap arguments) =>
                    throw StateError('fmt::fail always fails'),
              ),
            },
          );
        }
      default:
        final String version = 'v${random.nextInt(3)}';
        log.add('appVersion $version');
        for (final RuntimeEngine e in _both) {
          e.registry.appVersion = version;
        }
    }
    if (!refresh) {
      log.add('no refresh');
      return;
    }
    for (final RuntimeEngine e in _both) {
      e.runtime.refresh();
    }
  }

  (String, String) _pickLibrary(Random random) {
    final String name = libraries.keys.elementAt(
      random.nextInt(libraries.length),
    );
    return (name, libraries[name]! as String);
  }

  void _setLibrary(
    RuntimeEngine engine,
    int index,
    String name,
    RemoteWidgetLibrary library,
  ) {
    engine.registry.setTemplateLibrary(LibraryName(name.split('.')), library);
    _kept[index][name] = library;
  }

  /// Expands a builder's output in both runtimes and compares them, then
  /// fires a handler of it.
  void _build(Random random, String label) {
    final List<List<Object>> paths = _builders(_a!.root);
    if (paths.isEmpty) return;
    final List<Object> path = paths[random.nextInt(paths.length)];
    if (random.nextInt(4) == 0) {
      final List<Object> keys = <Object>[
        for (final Object k in <Object>[0, 1, 2, 'k'])
          if (random.nextBool()) k,
      ];
      log.add('keep $path $keys');
      reusing.runtime.keepBuilderKeys(_at(_a!.root, path) as BuilderNode, keys);
      full.runtime.keepBuilderKeys(_at(_b!.root, path) as BuilderNode, keys);
    }
    final Object key = random.nextBool() ? random.nextInt(3) : 'k';
    final Object? argument = _mutate(_scalar(random), random);
    log.add('build $path $key ${_show(argument)}');
    final Expansion a = reusing.runtime.expandBuilder(
      _at(_a!.root, path) as BuilderNode,
      key,
      argument,
    );
    final Expansion b = full.runtime.expandBuilder(
      _at(_b!.root, path) as BuilderNode,
      key,
      argument,
    );
    _expectSame(a, b, '$label: builder output');
    final List<List<Object>> handlers = _handlers(a.root);
    if (handlers.isEmpty) return;
    final List<Object> handler = handlers[random.nextInt(handlers.length)];
    log.add('fire output $handler');
    expect(
      _describeFiring(reusing.runtime.fire(_at(a.root, handler))),
      _describeFiring(full.runtime.fire(_at(b.root, handler))),
      reason: '$label: output firing after ${log.join(', ')} of\n${_source()}',
    );
    _expand('$label: after the output firing');
  }
}

const Map<String, Object?> _corePrimitives = <String, Object?>{
  'core': <String, Object?>{
    'Column': null,
    'Row': null,
    'Text': null,
    'Button': null,
    'Box': null,
    'List': null,
  },
};

class _Primitives extends PrimitiveLibrary {
  _Primitives(List<String> names, {required bool described})
    : widgetMeta = <String, Map<String, Object?>>{
        for (final String name in names)
          name: described
              ? <String, Object?>{
                  'args': <String, Object?>{'text': true},
                }
              : const <String, Object?>{},
      };

  @override
  final Map<String, Map<String, Object?>> widgetMeta;

  @override
  Iterable<String> get widgetNames => widgetMeta.keys;
}

final List<MediaContext?> _media = <MediaContext?>[
  null,
  MediaContext.fromSize(300, 600),
  MediaContext.fromSize(800, 600),
  MediaContext.fromSize(1300, 900, platform: HostPlatform.web),
];

/// Everything observable about an expansion: its canonical form, the steps
/// and nodes it counted, and each error's template, position and message.
String _describe(Expansion expansion) => jsonEncode(<String, Object?>{
  ...expansion.toJson(),
  'steps': expansion.steps,
  'nodes': expansion.nodes,
  'details': <Object?>[
    for (final ExpansionError e in expansion.errors)
      <Object?>[
        e.template?.toString(),
        e.source?.start.line,
        e.source?.start.column,
        e.node.message,
      ],
  ],
});

String _describeFiring(FireResult result) => jsonEncode(<String, Object?>{
  'events': <Object?>[
    for (final HostEvent e in result.events)
      <Object?>[
        switch (e) {
          TemplateEvent(:final String name) => 'event $name',
          HostHandlerEvent(:final HostHandler handler) => 'host ${handler.id}',
        },
        canonicalValue(e.arguments),
      ],
  ],
  'errors': <Object?>[
    for (final FireError e in result.errors) <Object?>[e.kind.name, e.message],
  ],
  'stateChanged': result.stateChanged,
});

/// The paths of the handlers in [node], and of the lists holding some.
List<List<Object>> _handlers(Object node) {
  final List<List<Object>> paths = <List<Object>>[];
  bool walk(Object value, List<Object> path) {
    switch (value) {
      case WidgetNode():
        for (final MapEntry<String, Object> a in value.arguments.entries) {
          walk(a.value, <Object>[...path, a.key]);
        }
        return false;
      case HandlerValue():
        paths.add(path);
        return true;
      case List<Object>():
        bool any = false;
        for (int i = 0; i < value.length; i += 1) {
          any = walk(value[i], <Object>[...path, i]) || any;
        }
        if (any) paths.add(path);
        return any;
      case Map<String, Object>():
        for (final MapEntry<String, Object> e in value.entries) {
          walk(e.value, <Object>[...path, e.key]);
        }
        return false;
      default:
        return false;
    }
  }

  walk(node, <Object>[]);
  return paths;
}

/// The paths of the builder nodes in [node].
List<List<Object>> _builders(Object node) {
  final List<List<Object>> paths = <List<Object>>[];
  void walk(Object value, List<Object> path) {
    switch (value) {
      case BuilderNode():
        paths.add(path);
      case WidgetNode():
        for (final MapEntry<String, Object> a in value.arguments.entries) {
          walk(a.value, <Object>[...path, a.key]);
        }
      case List<Object>():
        for (int i = 0; i < value.length; i += 1) {
          walk(value[i], <Object>[...path, i]);
        }
      case Map<String, Object>():
        for (final MapEntry<String, Object> e in value.entries) {
          walk(e.value, <Object>[...path, e.key]);
        }
    }
  }

  walk(node, <Object>[]);
  return paths;
}

Object _at(Object root, List<Object> path) {
  Object current = root;
  for (final Object step in path) {
    current = switch (current) {
      WidgetNode() => current.arguments[step]!,
      List<Object>() => current[step as int],
      Map<String, Object>() => current[step]!,
      _ => throw StateError('Nothing at $path'),
    };
  }
  return current;
}

String _show(Object? value) {
  try {
    return jsonEncode(value, toEncodable: (Object? v) => v.toString());
  } on Object {
    return value.toString();
  }
}

Object? _scalar(Random random) => switch (random.nextInt(12)) {
  0 => 0,
  1 => 1,
  2 => 2,
  3 => 1.0,
  4 => 2.5,
  5 => 'a',
  6 => 'b',
  7 => '',
  8 => true,
  9 => false,
  10 => null,
  _ => <Object?>[1, 'a'],
};

/// [value] (host input or a value) with one random change, or unchanged.
Object? _mutate(Object? value, Random random, [int depth = 0]) {
  if (random.nextInt(8) == 0) return value;
  if (depth > 0 && random.nextInt(4) == 0) return _scalar(random);
  switch (value) {
    case List<Object?>() when value.isNotEmpty && random.nextInt(4) != 0:
      final List<Object?> copy = List<Object?>.of(value);
      final int i = random.nextInt(copy.length);
      switch (random.nextInt(4)) {
        case 0:
          copy.removeAt(i);
        case 1:
          copy.insert(i, copy[random.nextInt(copy.length)]);
        default:
          copy[i] = _mutate(copy[i], random, depth + 1);
      }
      return copy;
    case List<Object?>():
      return <Object?>[...value, _scalar(random)];
    case Map<Object?, Object?>() when value.isNotEmpty:
      final Map<String, Object?> copy = <String, Object?>{
        for (final MapEntry<Object?, Object?> e in value.entries)
          e.key! as String: e.value,
      };
      final String key = copy.keys.elementAt(random.nextInt(copy.length));
      switch (random.nextInt(6)) {
        case 0:
          copy.remove(key);
        case 1:
          copy['k${random.nextInt(3)}'] = _scalar(random);
        case 2:
          final Object? moved = copy.remove(key);
          copy[key] = moved;
        default:
          copy[key] = _mutate(copy[key], random, depth + 1);
      }
      return copy;
    case Map<Object?, Object?>():
      return <String, Object?>{'k': _scalar(random)};
    default:
      return _scalar(random);
  }
}

/// Twins over random templates, data, arguments and limits.
_Twins _randomTwins(Random random) {
  while (true) {
    final _Program program = _Program(random);
    final String main = program.source();
    final String ext = program.extSource();
    final ConformanceTestCase c = <String, Object?>{
      'libraries': <String, Object?>{'main': main, 'ext': ext},
      'limits': <String, Object?>{
        'maxSteps': <int>[100000, 3000, 400, 150][random.nextInt(4)],
        'maxNodes': <int>[100000, 400, 120][random.nextInt(3)],
        if (random.nextBool()) 'maxDepth': <int>[30, 18][random.nextInt(2)],
      },
      'data_json': <String, Object?>{
        'x': 1,
        'flag': true,
        'list': <Object?>[1, 2, 3],
        'm': <String, Object?>{'k': 'v'},
        'items': <Object?>[
          <String, Object?>{
            'k': 1,
            'list': <Object?>[1],
          },
          <String, Object?>{'k': 2, 'list': <Object?>[]},
        ],
      },
    };
    final _Twins twins;
    try {
      twins = _Twins(
        c,
        variant: (Random random) => ('ext', _Program(random).extSource()),
      );
    } on CraftLimitException {
      continue;
    } on ParserException catch (e) {
      throw StateError('$e in\n$main\n$ext');
    }
    final Map<String, Object?> args = <String, Object?>{
      'a': 1,
      'b': 's',
      'items': <Object?>[1, 2],
      'h': const HostHandler('h'),
      'w': const HostWidget('w'),
    };
    for (final RuntimeEngine e in twins._both) {
      e.runtime.args = args;
    }
    return twins;
  }
}

/// A random library `main` (templates `T0`... and `root`) and a library
/// `ext` (templates `E0`, `E1`) that `main` calls qualified, with arguments,
/// state, loops, switches, builders, handlers that read the event, widgets
/// passed in arguments and placed twice, calls that fail, recursion through
/// templates, symbol references and introspection.
class _Program {
  _Program(this.random);

  final Random random;
  static const int _templates = 4;
  static const int _extTemplates = 2;
  int _names = 0;

  String source() {
    final StringBuffer out = StringBuffer(
      'import core;\nimport fmt;\nimport ext;\n',
    );
    for (int i = 0; i < _templates; i += 1) {
      final bool stateful = random.nextInt(3) == 0;
      final String state = stateful ? _state : '';
      out.writeln(
        'widget T$i$state = '
        '${_widget(_Scope(i, stateful: stateful), 3, call: true)};',
      );
    }
    out
      ..writeln(
        'widget root$_state = '
        '${_widget(_Scope(-1, stateful: true), 4, call: true)};',
      )
      ..writeln('widget Relay = Button(onPressed: args.h);');
    return out.toString();
  }

  String extSource() {
    final StringBuffer out = StringBuffer('import core;\nimport fmt;\n');
    for (int i = 0; i < _extTemplates; i += 1) {
      final bool stateful = random.nextInt(3) == 0;
      out.writeln(
        'export widget E$i${stateful ? _state : ''} = '
        '${_widget(_Scope(i, stateful: stateful, ext: true), 2, call: true)};',
      );
    }
    return out.toString();
  }

  static const String _state = ' { n: 0, s: "a", list: [1, 2], on: false }';

  int _pick(int n) => random.nextInt(n);

  /// A call of another template: in `ext` one after it, in `main` mostly
  /// one after it, sometimes any other (which may recurse) or one of `ext`.
  String _template(_Scope s, int depth) {
    final List<String> names = <String>[
      if (s.ext)
        for (int t = s.template + 1; t < _extTemplates; t += 1) 'E$t'
      else ...<String>[
        for (int t = s.template + 1; t < _templates; t += 1) 'T$t',
        if (_pick(4) == 0)
          for (int t = 0; t < _templates; t += 1)
            if (t != s.template) 'T$t',
        for (int t = 0; t < _extTemplates; t += 1) 'ext::E$t',
      ],
    ];
    if (names.isEmpty) return 'Text(text: ${_value(s, depth)})';
    return '${names[_pick(names.length)]}(${<String>[if (_pick(3) != 0) 'a: ${_value(s, depth)}', if (_pick(2) == 0) 'b: ${_value(s, depth)}', if (_pick(2) == 0) 'items: ${_list(s, depth)}', if (_pick(2) == 0) 'w: ${_widget(s, depth)}', if (_pick(2) == 0) 'h: ${_handler(s, depth)}'].join(', ')})';
  }

  /// A widget; a call or a switch when [call] is true, as the root of a
  /// declaration or a builder's output must be.
  String _widget(_Scope s, int depth, {bool call = false}) {
    if (depth <= 0) return 'Text(text: ${_value(s, 1)})';
    final int d = depth - 1;
    switch (_pick(15)) {
      case 13 || 14 when !s.ext:
        // A payload left for firing that a template only passes on.
        return 'Relay(h: event "r" { v: ${_leaf(s, event: false)}, '
            'e: event.value })';
      case 0:
        return 'Text(text: ${_value(s, d)})';
      case 1:
        return 'Box(child: ${_widget(s, d)}, tag: ${_value(s, d)})';
      case 2:
        final String x = 'x${_names++}';
        return 'Column(children: [${_widget(s, d)}, '
            '...for $x in ${_list(s, d)}: ${_widget(s.withLoop(x), d)}, '
            '...if ${_value(s, d)}: ${_widget(s, d)}])';
      case 3:
        return 'Button(onPressed: ${_handler(s, d)}, child: ${_widget(s, d)})';
      case 4 || 5:
        return _template(s, d);
      case 6:
        return call
            ? 'switch data.flag { true: args.w, default: Text(text: 0) }'
            : 'args.w';
      case 7:
        return 'Box(a: args.w, b: args.w, c: ${_widget(s, d)})';
      case 8:
        return 'switch ${_value(s, d)} { 1: ${_widget(s, d)}, "a": '
            '${_widget(s, d)}, default: ${_widget(s, d)} }';
      case 9:
        final String b = 'b${_names++}';
        return 'List(item: ($b) => '
            '${_widget(s.withBuilder(b), d, call: true)})';
      case 10:
        return 'Row(children: [${_widget(s, d)}, ${_widget(s, d)}])';
      case 11:
        return _pick(2) == 0 ? 'Nope()' : 'Text(text: fmt::fail())';
      default:
        return 'Row(children: [Text(text: ${_value(s, d)}), '
            '${_widget(s, d)}], on: ${_handler(s, d)})';
    }
  }

  String _list(_Scope s, int depth) => switch (_pick(7)) {
    0 => 'data.list',
    1 => 'data.items',
    2 => 'args.items',
    3 when s.stateful => 'state.list',
    4 when s.loops.isNotEmpty => '${s.loops.last}.list',
    5 => '[${_value(s, depth - 1)}, ${_value(s, depth - 1)}]',
    _ => 'data.list',
  };

  String _value(_Scope s, int depth, {bool event = false}) {
    if (depth <= 0 || _pick(3) == 0) return _leaf(s, event: event);
    final int d = depth - 1;
    String v() => _value(s, d, event: event);
    return switch (_pick(11)) {
      0 => 'add(a: ${v()}, b: ${v()})',
      1 => 'concat(a: ${v()}, b: ${v()})',
      2 => 'equals(a: ${v()}, b: ${v()})',
      3 => 'not(value: ${v()})',
      4 => 'orElse(value: ${v()}, otherwise: ${v()})',
      5 => 'isSet(value: ${v()})',
      6 => 'switch ${v()} { 1: ${v()}, "a": ${v()}, default: ${v()} }',
      7 => '[${v()}, ${v()}]',
      8 => '{ k: ${v()}, list: ${v()} }',
      9 => 'length(value: ${v()})',
      _ => _leaf(s, event: event),
    };
  }

  String _leaf(_Scope s, {required bool event}) {
    final List<String> leaves = <String>[
      '1',
      '2',
      '1.5',
      '"a"',
      'true',
      'absent()',
      'args.a',
      'args.b',
      'args.items.0',
      'args.a.k',
      'args.k0',
      'data.x',
      'data.flag',
      'data.m.k',
      'data.items.1.k',
      'media.width',
      'Text.args.text',
      'appVersion()',
      if (_pick(20) == 0) 'fmt::fail()',
      if (s.stateful) ...<String>['state.n', 'state.s', 'state.on'],
      for (final String x in s.loops) ...<String>[x, '$x.k'],
      for (final String b in s.builders) ...<String>['$b.k', '$b.0'],
      if (event) ...<String>['event.value', 'event.step', 'event.value'],
    ];
    return leaves[_pick(leaves.length)];
  }

  String _handler(_Scope s, int depth) {
    final int d = depth < 1 ? 0 : depth - 1;
    String payload() => _value(s, d, event: _pick(2) == 0);
    return switch (_pick(10)) {
      0 => 'event "e" { v: ${payload()} }',
      9 => 'event "f" { v: ${_leaf(s, event: false)}, e: event.value }',
      1 => 'set state.n = add(a: state.n, b: 1)',
      2 => 'set state.s = ${payload()}',
      3 => 'set state.list.0 = ${payload()}',
      4 => 'call args.h { v: ${payload()} }',
      5 => '[${_handler(s, d)}, ${_handler(s, d)}]',
      6 => 'args.h',
      7 => 'set state.on = not(value: state.on)',
      _ => 'call ${_handler(s, d)} { w: ${payload()} }',
    };
  }
}

class _Scope {
  _Scope(
    this.template, {
    required this.stateful,
    this.ext = false,
    this.loops = const <String>[],
    this.builders = const <String>[],
  });

  /// The index of the template being written, -1 for the root.
  final int template;
  final bool stateful;

  /// Whether the template is in `ext`.
  final bool ext;
  final List<String> loops;
  final List<String> builders;

  _Scope withLoop(String x) => _Scope(
    template,
    stateful: stateful,
    ext: ext,
    loops: <String>[...loops, x],
    builders: builders,
  );

  _Scope withBuilder(String b) => _Scope(
    template,
    stateful: stateful,
    ext: ext,
    loops: loops,
    builders: <String>[...builders, b],
  );
}
