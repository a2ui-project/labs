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

// A property of the limits (the `craft_limits` blueprint): at the default
// limits, whatever a template does, loading it, expanding it and firing its
// handlers each either completes within a bounded time or stops with a limit
// error, and an expansion never counts more steps or nodes than its limits
// allow, except for the count that stopped it. The templates are random,
// within the default limits, and lean towards what multiplies work: nested
// loops over large data, templates that pass lists on doubled, functions on
// long strings and lists, regex patterns with nested and large quantifiers,
// many setters, state that grows at each firing, lists that share what they
// are given (which reusing must not walk), data given again, handlers that
// fan out events with large event arguments, exported templates that call
// each other in a cycle (for the catalog), and names and reference paths up
// to the limits and just beyond them.

import 'dart:math';

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:test/test.dart';

import 'fuzz_support.dart';

/// Writes a random library of templates T0 (the root) to T(n-1); each calls
/// only later ones. Some templates bind a `let` chain that doubles at each
/// binding, so that their source stands for many more nodes; sometimes the
/// library has hundreds of such templates, which T0 all calls. Sometimes
/// instead every template is exported and calls the next one, the last
/// calling T0, one to three times each. Sometimes names (argument names,
/// keys, event names) are up to maxStringBytes long and references have up
/// to maxDepth parts, now and then one more, which parsing must reject
/// quickly.
final class _Generator {
  _Generator(this.random)
    : many = random.nextInt(16) == 0,
      cycle = random.nextInt(12) == 0,
      long = random.nextInt(8) == 0,
      templates = 1 + random.nextInt(6) {
    if (many) templates = 400 + random.nextInt(600);
    if (cycle && !many) {
      templates = random.nextInt(4) == 0
          ? 400 + random.nextInt(600)
          : 2 + random.nextInt(40);
    }
  }

  final Random random;
  final bool many;
  final bool cycle;
  final bool long;
  int templates;

  /// How many more long names or paths the library may hold, so that it
  /// stays within maxSourceBytes.
  int _longOnes = 6;
  final List<bool> stateful = <bool>[];

  /// The loop variables in scope.
  final List<String> _loops = <String>[];

  /// The last binding of the template's `let` chain, if it has one.
  String? _let;
  int _template = 0;

  String library() {
    final StringBuffer out = StringBuffer('import core;\n');
    for (int i = 0; i < templates; i += 1) {
      stateful.add(many || random.nextInt(3) == 0);
    }
    for (_template = 0; _template < templates; _template += 1) {
      final String state = stateful[_template]
          ? ' {s: ${sourceOf(randomValue(random, 3))}, l: [], n: 0} '
          : ' ';
      final String export =
          cycle || _template > 0 && (many || random.nextBool())
          ? 'export '
          : '';
      final String let = _letChain();
      final String root = many
          ? (_template == 0 ? _callEveryTemplate() : _leaf())
          : cycle
          ? _callNext()
          : _widget(4);
      out.writeln('${export}widget T$_template$state= $let$root;');
    }
    return out.toString();
  }

  /// `let b0 = [...], b1 = [b0, b0], ... in `, or nothing.
  String _letChain() {
    _let = null;
    if (!many && random.nextInt(3) > 0) return '';
    // In a library of many templates, a chain whose last binding comes
    // close to maxNodes (65,535 nodes).
    final int length = many ? 15 : 1 + random.nextInt(16);
    final List<String> bindings = <String>[
      many ? 'b0 = [1, 1]' : 'b0 = [${_value(1)}, ${_value(1)}]',
      for (int i = 1; i < length; i += 1) 'b$i = [b${i - 1}, b${i - 1}]',
    ];
    _let = 'b${length - 1}';
    return 'let ${bindings.join(', ')} in ';
  }

  /// Calls the next template (T0 after the last) one to three times, with
  /// arguments that pass this one's on. Beyond a few templates, the calls
  /// after the first are under `...if false`, which the catalog reads and
  /// an expansion skips, so that expanding does not fan out until it runs
  /// out of steps.
  String _callNext() {
    final int next = (_template + 1) % templates;
    String call(int i) =>
        'T$next(a: ${i == 0 ? 'args.a' : _value(1)}, l: args.l, h: args.h)';
    final String more = templates <= 8 ? '' : '...if false: ';
    return 'Column(children: [${<String>[for (int i = 0; i <= random.nextInt(3); i += 1) i == 0 ? call(i) : '$more${call(i)}'].join(', ')}, ${_widget(templates > 100 ? 1 : 2)}])';
  }

  /// A name: short, or when [long], up to maxStringBytes bytes and now and
  /// then one byte more.
  String _name(String short) {
    if (!long || _longOnes == 0 || random.nextInt(3) > 0) return short;
    _longOnes -= 1;
    final int max = CraftLimits.defaults.maxStringBytes;
    final int length = <int>[1000, max - 1, max, max + 1][random.nextInt(4)];
    return '$short${'n' * (length - short.length)}';
  }

  /// The parts of a reference after its first one: a few, or when [long]
  /// up to maxDepth in all and now and then one more.
  String _parts() {
    if (!long || random.nextInt(3) > 0) return '';
    final int max = CraftLimits.defaults.maxDepth;
    final int parts = <int>[10, max - 1, max, max + 1][random.nextInt(4)];
    return List<String>.generate(
      parts - 1,
      (int i) => random.nextBool() ? '.$i' : '.p',
    ).join();
  }

  String _callEveryTemplate() =>
      'Column(children: [${<String>[for (int i = 1; i < templates; i += 1) 'T$i(a: 1, l: data.items, h: event "e" {})'].join(', ')}])';

  /// A template whose binding is only in a payload left for firing, so that
  /// expanding it takes a few steps.
  String _leaf() => 'Button(onPressed: set state.s = [event.v, $_let])';

  T _pick<T>(List<T Function()> choices) =>
      choices[random.nextInt(choices.length)]();

  String _widget(int depth) {
    if (depth <= 0) return 'Text(text: ${_value(1)})';
    return _pick(<String Function()>[
      () => 'Column(children: ${_children(depth - 1)})',
      () => 'Row(children: ${_children(depth - 1)})',
      () => 'Text(text: ${_value(depth - 1)}, ${_name('t')}: ${_value(1)})',
      () => 'Button(onPressed: ${_handler(depth - 1)}, label: ${_value(1)})',
      () => _call(depth - 1),
      () => _call(depth - 1),
      if (random.nextInt(8) == 0) () => _flood(),
      () =>
          'switch ${_value(1)} { 0: ${_widget(depth - 1)}, '
          'default: ${_widget(depth - 1)} }',
    ]);
  }

  /// A map of up to 4,000 template calls under keys of equal length, or of
  /// one hash, whose positions and instances the runtime keeps in hash maps.
  String _flood() {
    if (_template + 1 >= templates) return 'Text(text: 1)';
    final int callee =
        _template + 1 + random.nextInt(templates - _template - 1);
    if (random.nextBool()) {
      // Up to 12,000 names that share one hash in the VM's own string hash.
      final int n = <int>[1000, 12000][random.nextInt(2)];
      return 'Column(m: {${<String>[for (final String key in _equalHashNames.take(n)) '$key: T$callee()'].join(', ')}})';
    }
    final int n = <int>[100, 1000, 4000][random.nextInt(3)];
    return 'Column(m: {${<String>[for (int i = 0; i < n; i += 1) 'k${i.toString().padLeft(6, '0')}: T$callee(a: 1, l: [], h: args.h)'].join(', ')}})';
  }

  String _call(int depth) {
    if (_template + 1 >= templates) return 'Text(text: ${_value(depth)})';
    final int callee =
        _template + 1 + random.nextInt(templates - _template - 1);
    return 'T$callee(a: ${_value(depth)}, l: ${_list(depth)}, '
        'h: ${_handler(depth)})';
  }

  String _children(int depth) {
    final List<String> elements = <String>[
      for (int i = 0; i < random.nextInt(4); i += 1)
        _pick(<String Function()>[
          () => _widget(depth),
          () => _loop(depth, () => _widget(depth - 1)),
          () => _loop(depth, () => _widget(depth - 1)),
          () => '...if ${_value(1)}: ${_widget(depth - 1)}',
        ]),
    ];
    return '[${elements.join(', ')}]';
  }

  String _loop(int depth, String Function() body) {
    final String list = _list(depth - 1);
    final String variable = 'x${_loops.length}';
    _loops.add(variable);
    final String element = body();
    _loops.removeLast();
    return '...for $variable in $list: $element';
  }

  String _list(int depth) => _pick(<String Function()>[
    () => 'data.items',
    () => 'data.items',
    () => 'data.big',
    () => 'args.l',
    () => 'args.l',
    if (stateful[_template]) () => 'state.l',
    if (_loops.isNotEmpty) () => _loops[random.nextInt(_loops.length)],
    if (_let case final String binding) () => binding,
    if (depth > 0) ...<String Function()>[
      () => '[${_loop(depth, () => _value(depth - 1))}]',
      // Doubles what it is given.
      () => '[...for y in args.l: y, ...for y in args.l: y]',
      // Doubles what it is given without copying: a list that shares it,
      // which reusing a frame must not walk at each level.
      () => '[args.l, args.l]',
      () => 'listWith(list: ${_list(depth - 1)}, value: ${_value(1)})',
      () => 'split(value: data.text, separator: ${_string()})',
    ],
  ]);

  String _string() =>
      <String>['""', '","', '"a"', 'data.text'][random.nextInt(4)];

  String _value(int depth) => _pick(<String Function()>[
    () => '${random.nextInt(3)}',
    _string,
    () => 'data.k${_parts()}',
    () => 'args.a${_parts()}',
    if (stateful[_template]) () => 'state.s',
    if (stateful[_template]) () => 'state.n',
    if (_loops.isNotEmpty) () => _loops[random.nextInt(_loops.length)],
    if (_let case final String binding) () => binding,
    if (depth > 0) ...<String Function()>[
      () => 'concat(a: ${_value(depth - 1)}, b: ${_value(depth - 1)})',
      () => 'add(a: ${_value(depth - 1)}, b: 1)',
      () => 'length(value: ${_list(depth - 1)})',
      () => 'join(list: ${_list(depth - 1)}, separator: ${_string()})',
      () => 'equals(a: ${_list(depth - 1)}, b: ${_list(depth - 1)})',
      () => 'replace(value: data.text, search: "a", replacement: data.text)',
      () => 'regex(value: data.text, pattern: "(a|aa)*b")',
      () => 'regex(value: data.text, pattern: "${_pattern(3)}")',
      () => 'regexCapture(value: data.text, pattern: "${_nestedPattern()}")',
      () =>
          'regexReplace(value: data.text, pattern: "${_pattern(2)}", '
          'replacement: data.text)',
      () => _list(depth - 1),
      () => '{${_name('k')}: ${_value(depth - 1)}}',
      () => 'switch ${_value(depth - 1)} { 0: 1, default: ${_value(1)} }',
    ],
  ]);

  /// A regex pattern, as a string literal's content, that leans towards
  /// large sizes: quantifiers nested up to [depth] deep with large counts,
  /// often beyond the largest size and sometimes beyond 64-bit integers.
  String _pattern(int depth) {
    final List<String> terms = <String>[
      for (int i = 0; i < 1 + random.nextInt(2); i += 1)
        depth > 0 && random.nextBool()
            ? '(?:${_pattern(depth - 1)})${_quantifier()}'
            : <String>['a', '.', r'\\d', '[ab]', '(a|b)'][random.nextInt(5)] +
                  _quantifier(),
    ];
    return terms.join(random.nextInt(4) == 0 ? '|' : '');
  }

  /// An atom in up to 5 nested quantifiers with counts up to the parser's:
  /// from 4 deep, the product of the counts overflows 64-bit integers.
  String _nestedPattern() {
    String pattern = _pattern(0);
    for (int i = random.nextInt(6); i > 0; i -= 1) {
      final int n = 55109 + random.nextInt(99999 - 55109);
      pattern =
          '(?:$pattern)${<String>['{$n}', '{$n,}', '{1,$n}'][random.nextInt(3)]}';
    }
    return pattern;
  }

  String _quantifier() {
    final int n = <int>[0, 1, 2, 9, 99, 999, 55109, 99999][random.nextInt(8)];
    return <String>[
      '',
      '*',
      '+',
      '?',
      '{$n}',
      '{$n,}',
      '{0,$n}',
      '{1,$n}?',
    ][random.nextInt(8)];
  }

  /// A handler; payloads read `event.v`, which may be large.
  String _handler(int depth) => _pick(<String Function()>[
    () => 'event "${_name('e')}" {${_name('k')}: ${_value(1)}}',
    () => 'event "f" {k: event.v, l: ${_list(0)}}',
    () => 'args.h',
    if (stateful[_template]) ...<String Function()>[
      () => 'set state.s${_parts()} = ${_value(depth)}',
      () => 'set state.n = add(a: state.n, b: 1)',
      // State that grows at each firing.
      () => 'set state.l = [...for y in state.l: y, event.v, state.s]',
      () => 'set state.s = [state.s, state.s]',
      () => 'set state.l = ${_list(depth)}',
    ],
    if (depth > 0) ...<String Function()>[
      () => 'call ${_handler(depth - 1)} {v: ${_value(1)}}',
      () => '[${_handler(depth - 1)}, ${_handler(depth - 1)}]',
      () => '[...for z in ${_list(0)}: ${_handler(depth - 1)}]',
    ],
  ]);
}

/// Data within the default limits, sometimes large.
Map<String, Object?> _data(Random random) {
  final int n = <int>[0, 3, 30, 300, 3000, 30000][random.nextInt(6)];
  return <String, Object?>{
    'items': <Object>[
      for (int i = 0; i < n; i += 1)
        random.nextInt(8) == 0 ? <Object>[i, i] : i,
    ],
    'big': <Object>[for (int i = 0; i < random.nextInt(2000); i += 1) i],
    'text': 'a' * <int>[0, 10, 1000, 30000][random.nextInt(4)],
    'k': randomValue(random, 3),
  };
}

/// The runnable handlers placed in [node], at most [limit].
List<Object> _handlers(Object? node, int limit) {
  final List<Object> found = <Object>[];
  void visit(Object? node) {
    if (found.length >= limit) return;
    switch (node) {
      case WidgetNode():
        for (final Object value in node.arguments.values) {
          if (isRunnableHandler(value)) {
            found.add(value);
          } else {
            visit(value);
          }
        }
      case List<Object>():
        node.forEach(visit);
      case Map<String, Object>():
        node.values.forEach(visit);
    }
  }

  visit(node);
  return found;
}

/// The size of a JSON value: a node per value, and one per 16 code units of
/// each string and key.
int _size(Object? value) => switch (value) {
  String() => 1 + value.length ~/ 16,
  List<Object?>() => value.fold(1, (int n, Object? e) => n + _size(e)),
  Map<String, Object?>() => value.entries.fold(
    1,
    (int n, MapEntry<String, Object?> e) =>
        n + e.key.length ~/ 16 + _size(e.value),
  ),
  _ => 1,
};

/// The checks of each expansion: within its limits, unless one stopped it.
void _checkExpansion(Expansion e, CraftLimits limits, String reason) {
  final Set<ExpansionErrorKind> stops = <ExpansionErrorKind>{
    ExpansionErrorKind.stepsExceeded,
    ExpansionErrorKind.nodesExceeded,
  };
  final bool stopped =
      e.errors.length == 1 && stops.contains(e.errors.single.kind);
  if (!stopped) {
    expect(
      e.errors.where((ExpansionError x) => stops.contains(x.kind)),
      isEmpty,
      reason: reason,
    );
    expect(e.steps, lessThanOrEqualTo(limits.maxSteps), reason: reason);
    expect(e.nodes, lessThanOrEqualTo(limits.maxNodes), reason: reason);
  } else if (e.errors.single.kind == ExpansionErrorKind.stepsExceeded) {
    // Steps are counted before the work they stand for, so the count that
    // stopped the expansion is beyond the limit.
    expect(e.steps, greaterThan(limits.maxSteps), reason: reason);
    expect(e.nodes, lessThanOrEqualTo(limits.maxNodes), reason: reason);
  } else {
    expect(e.nodes, limits.maxNodes + 1, reason: reason);
    expect(e.steps, lessThanOrEqualTo(limits.maxSteps), reason: reason);
  }
}

/// 16,384 names that share one hash in the VM's string hash, made once.
final List<String> _equalHashNames = equalHashNames(14);

/// The longest each kind of operation took, for the log.
final Map<String, Duration> _slowest = <String, Duration>{};

/// Times [body], which must take less than the bound of one operation.
T _bounded<T>(
  String what,
  String reason,
  T Function() body, {
  int bound = 2000,
}) {
  final Stopwatch watch = Stopwatch()..start();
  final T result = body();
  if (watch.elapsed > (_slowest[what] ?? Duration.zero)) {
    _slowest[what] = watch.elapsed;
  }
  expect(
    watch.elapsed,
    lessThan(operationBound(bound)),
    reason: '$what took ${watch.elapsed}\n$reason',
  );
  return result;
}

void main() {
  test('loads, expansions and firings are bounded at the default limits', () {
    final CraftLimits limits = CraftLimits.defaults;
    final int iterations = fuzzIterations(onTheWeb ? 60 : 300);
    final Map<String, int> tally = <String, int>{};
    void count(String what) => tally[what] = (tally[what] ?? 0) + 1;
    final Stopwatch watch = Stopwatch()..start();
    for (int seed = fuzzSeed; seed < fuzzSeed + iterations; seed += 1) {
      final Random random = Random(seed);
      final _Generator generator = _Generator(random);
      final String source = generator.library();
      if (generator.many) count('many templates');
      final Map<String, Object?> data = _data(random);
      if (generator.cycle) count('call cycle');
      if (generator.long) count('long names');
      final String reason = source.length > 20000
          ? 'seed $seed (${source.length} bytes)'
          : 'seed $seed\n$source';
      final TemplateRegistry registry;
      try {
        final RemoteWidgetLibrary library = _bounded(
          'parsing',
          reason,
          () => parseLibraryFile(source),
        );
        // Registering takes time in proportion to the library's source,
        // however many nodes its `let` bindings stand for, so it is quicker
        // than parsing.
        registry = _bounded('registering', reason, bound: 500, () {
          final TemplateRegistry registry = fuzzRegistry(library);
          templateCatalogSchemas(registry, mainLibrary);
          return registry;
        });
      } on ParserException catch (error) {
        expect(error.limit, isNotNull, reason: '$error\n$reason');
        count('load stopped');
        continue;
      } on CraftLimitException {
        count('load stopped');
        continue;
      }
      final CraftRuntime runtime = CraftRuntime(
        registry,
        library: mainLibrary,
        widget: 'T0',
        data: data,
      );
      for (int round = 0; round < 3; round += 1) {
        if (round > 0) {
          // The host gives the data again: equal, as a new object, or
          // changed, so that reusing compares what the frames read.
          switch (random.nextInt(3)) {
            case 0:
              runtime.data = _data(random);
            case 1:
              runtime.data = <String, Object?>{...data};
          }
        }
        // A library of many templates expands in a few thousand steps
        // however many nodes its `let` bindings stand for (`craft_limits`,
        // requirement 10), so it has the bound of registering.
        final Expansion e = generator.many
            ? _bounded('expanding many', reason, bound: 500, runtime.expand)
            : _bounded('expanding', reason, runtime.expand);
        _checkExpansion(e, limits, reason);
        count(e.errors.isEmpty ? 'expanded' : e.errors.first.kind.name);
        for (final Object handler in _handlers(
          e.root,
          generator.many ? 1 : 8,
        )) {
          final Map<String, Object?> arguments = <String, Object?>{
            'v': random.nextBool()
                ? <Object>[for (int i = 0; i < random.nextInt(5000); i += 1) i]
                : randomValue(random, 4),
            // Every event and host handler gives the host these, so a handler
            // that fans out events must count them.
            if (random.nextInt(4) == 0) 's': 'v' * random.nextInt(65536),
          };
          for (int tap = 0; tap < 1 + random.nextInt(4); tap += 1) {
            // Firing, and converting the events for the agent as the A2UI
            // integration does, are bounded together.
            final FireResult result = _bounded('firing', reason, () {
              final FireResult result = runtime.fire(handler, arguments);
              int size = 0;
              for (final HostEvent event in result.events) {
                size += _size(a2uiJson(event.arguments));
                if (event is TemplateEvent) size += event.name.length ~/ 16;
              }
              // An event counts the size of what it gives (`craft_limits`,
              // requirement 9): a node per value and 16 code units per step.
              expect(size, lessThanOrEqualTo(limits.maxSteps * 16));
              return result;
            });
            count(
              result.errors.isEmpty
                  ? 'fired'
                  : 'fired with ${result.errors.first.kind.name}',
            );
          }
        }
      }
    }
    print(
      'work bound: $iterations seeds in ${watch.elapsed}, $tally, '
      'slowest $_slowest',
    );
    expect(tally['expanded'] ?? 0, greaterThan(iterations ~/ 4));
    expect(tally['stepsExceeded'] ?? 0, greaterThan(0));
    expect(tally['fired'] ?? 0, greaterThan(0));
    expect(tally['many templates'] ?? 0, greaterThan(0));
    expect(tally['call cycle'] ?? 0, greaterThan(0));
    expect(tally['long names'] ?? 0, greaterThan(0));
  }, timeout: const Timeout(Duration(minutes: 30)));
}
