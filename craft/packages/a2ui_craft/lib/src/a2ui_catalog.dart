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
import 'name_map.dart';
import 'name_resolution.dart';
import 'rfw/model.dart';
import 'template_registry.dart';

/// How a template uses one of its arguments, which decides the shape of the
/// matching property in its A2UI catalog schema (see the
/// `craft_a2ui_integration` blueprint, requirement 2).
enum ArgKind {
  /// Fired as a handler: an A2UI `Action`.
  action,

  /// Placed as a list of widgets: an A2UI `ChildList`.
  children,

  /// Placed as a widget: an A2UI `Child`.
  child,

  /// A string value: an A2UI `DynamicString`.
  string,

  /// A number value: an A2UI `DynamicNumber`.
  number,

  /// A boolean value: an A2UI `DynamicBoolean`.
  boolean,

  /// Any other value: an A2UI `DynamicValue`.
  value;

  /// Whether a property of this kind is a dynamic value, which A2UI can bind
  /// to a data path.
  bool get isValue => index >= ArgKind.string.index;

  /// The A2UI common type of a property of this kind.
  String get commonType => switch (this) {
    ArgKind.action => 'Action',
    ArgKind.children => 'ChildList',
    ArgKind.child => 'Child',
    ArgKind.string => 'DynamicString',
    ArgKind.number => 'DynamicNumber',
    ArgKind.boolean => 'DynamicBoolean',
    ArgKind.value => 'DynamicValue',
  };
}

/// The arguments that A2UI supplies from a component's check results.
const Set<String> checkResultArgs = <String>{'isValid', 'validationErrors'};

/// Arguments that are never A2UI properties: envelope keys, and check
/// results that are no values.
const Set<String> reservedArgs = <String>{
  'id',
  'component',
  'validationResults',
};

/// The two-way setter that A2UI supplies next to a path-bound [arg]: `set`
/// followed by [arg] with its first letter in upper case (`value` →
/// `setValue`). An argument read from a binary blob may be named `''`.
String setterName(String arg) => arg.isEmpty
    ? 'set'
    : 'set${arg.substring(0, 1).toUpperCase()}${arg.substring(1)}';

/// What an A2UI renderer offers a template as a catalog component: the
/// properties it takes and whether it takes `@checks`.
class TemplateInterface {
  /// Creates an interface.
  const TemplateInterface(this.properties, {required this.checkable});

  /// The properties by name.
  final Map<String, ArgKind> properties;

  /// Whether the template reads a check result ([checkResultArgs]).
  final bool checkable;

  /// The component schema of [component] in A2UI v1.0 catalog form.
  Map<String, Object?> schema(String component) => <String, Object?>{
    'type': 'object',
    'allOf': <Object?>[
      if (checkable) _commonType('Checkable'),
      <String, Object?>{
        'type': 'object',
        'properties': NameMap<String, Object?>()
          ..['component'] = <String, Object?>{'const': component}
          ..addAll(
            NameMap.mapped<String, ArgKind, Object?>(
              properties,
              (ArgKind kind) => _commonType(kind.commonType),
            ),
          ),
        'required': <Object?>['component'],
      },
    ],
  };

  static Map<String, Object?> _commonType(String name) => <String, Object?>{
    r'$ref': 'common_types.json#/\$defs/$name',
  };
}

/// Why a template catalog has no components (see the
/// `craft_a2ui_integration` blueprint, requirement 1).
enum EmptyCatalogReason {
  /// No template library is registered at all.
  noTemplateLibraries,

  /// The catalog's library is not a registered template library.
  notATemplateLibrary,

  /// The catalog's library exports no declaration.
  noExportedComponents,

  /// None of the catalog's library's components is available.
  noAvailableComponents,
}

/// Why the template catalog for [library] has no components, or null when
/// it has some.
EmptyCatalogReason? emptyCatalogReason(
  TemplateRegistry registry,
  LibraryName library,
) {
  final RemoteWidgetLibrary? templates = registry.templateLibrary(library);
  if (templates == null) {
    return registry.templateLibraryNames.isEmpty
        ? EmptyCatalogReason.noTemplateLibraries
        : EmptyCatalogReason.notATemplateLibrary;
  }
  if (!templates.widgets.any((WidgetDeclaration d) => d.exported)) {
    return EmptyCatalogReason.noExportedComponents;
  }
  if (registry.offeredComponents(library).isEmpty) {
    return EmptyCatalogReason.noAvailableComponents;
  }
  return null;
}

/// The A2UI component schemas of the components that [registry] offers for
/// [library] (see `TemplateRegistry.offeredComponents`), by name, in order.
/// Empty when [library] is not a registered template library.
Map<String, Map<String, Object?>> templateCatalogSchemas(
  TemplateRegistry registry,
  LibraryName library,
) => <String, Map<String, Object?>>{
  for (final MapEntry<String, TemplateInterface> c in templateInterfaces(
    registry,
    library,
  ).entries)
    c.key: c.value.schema(c.key),
};

/// The interfaces of the components that [registry] offers for [library],
/// by name, in order. Empty when [library] is not a registered template
/// library.
Map<String, TemplateInterface> templateInterfaces(
  TemplateRegistry registry,
  LibraryName library,
) {
  final _ArgUses uses = _ArgUses(registry);
  final Map<String, ResolvedName> components = <String, ResolvedName>{
    for (final String name in registry.offeredComponents(library))
      if (registry.resolver.resolveCatalogComponent(library, name)
          case final ResolvedName resolved when !resolved.isPrimitive)
        name: resolved,
  };
  components.values.forEach(uses.add);
  uses.solve();
  return <String, TemplateInterface>{
    for (final MapEntry<String, ResolvedName> c in components.entries)
      c.key: _interface(uses.kinds(c.value)),
  };
}

TemplateInterface _interface(Map<String, ArgKind> kinds) {
  // Built once, so that the interface takes time in proportion to the
  // arguments (see the `craft_limits` blueprint, requirement 10).
  final NameMap<String, bool> setters = NameMap<String, bool>();
  for (final MapEntry<String, ArgKind> p in kinds.entries) {
    if (p.value.isValue && !_excluded(p.key)) setters[setterName(p.key)] = true;
  }
  bool isSetter(String arg) =>
      kinds[arg] == ArgKind.action && setters.containsKey(arg);
  final NameMap<String, ArgKind> properties = NameMap<String, ArgKind>();
  eachWithHash(kinds, (String arg, ArgKind kind, int hash) {
    if (!_excluded(arg) && !isSetter(arg)) {
      properties.putWithHash(arg, hash, kind);
    }
  });
  return TemplateInterface(
    properties,
    checkable: kinds.keys.any(checkResultArgs.contains),
  );
}

bool _excluded(String arg) =>
    reservedArgs.contains(arg) || checkResultArgs.contains(arg);

/// The uses of the arguments that template declarations read: each
/// declaration is walked once into a graph whose nodes hold sets of uses
/// (bit `k` for the [ArgKind] of index `k`, [ArgKind.value] being no use)
/// and whose edges say which sets include which others; the least sets
/// that satisfy the edges are found by propagation, so call cycles cost no
/// more than other calls.
class _ArgUses {
  _ArgUses(this.registry);

  final TemplateRegistry registry;

  /// The arguments each walked declaration reads, in the order of their
  /// first use, with the node holding the uses of each.
  final Map<FullyQualifiedWidgetName, Map<String, int>> _read =
      <FullyQualifiedWidgetName, Map<String, int>>{};

  /// The node holding the uses of each argument of each template.
  final Map<FullyQualifiedWidgetName, Map<String, int>> _argNodes =
      <FullyQualifiedWidgetName, Map<String, int>>{};

  final List<ResolvedName> _toWalk = <ResolvedName>[];
  final List<int> _uses = <int>[];
  final List<List<(int, _Transform)>> _edges = <List<(int, _Transform)>>[];
  final Map<int, int> _seeds = <int, int>{};

  /// A node whose uses are always [mask].
  int seed(int mask) => _seeds[mask] ??= newNode(mask);

  int newNode([int mask = 0]) {
    _uses.add(mask);
    _edges.add(<(int, _Transform)>[]);
    return _uses.length - 1;
  }

  /// The uses of [to] include those of [from] passed through [transform].
  void include(int to, int from, _Transform transform) =>
      _edges[from].add((to, transform));

  /// The node of the uses of [arg] of [template], which is walked too.
  int argNode(ResolvedName template, String arg) {
    add(template);
    return (_argNodes[template.fullName] ??= NameMap<String, int>())[arg] ??=
        newNode();
  }

  /// Walks [template] (once).
  void add(ResolvedName template) {
    if (_read.containsKey(template.fullName)) return;
    _read[template.fullName] = NameMap<String, int>();
    _toWalk.add(template);
  }

  /// Walks every declaration added or called, then propagates the uses.
  void solve() {
    while (_toWalk.isNotEmpty) {
      final ResolvedName template = _toWalk.removeLast();
      _Walk(this, template).visit(
        template.declaration!.root,
        _position(seed(1 << ArgKind.child.index), _Transform.identity),
      );
    }
    final List<int> work = <int>[
      for (int n = 0; n < _uses.length; n += 1)
        if (_uses[n] != 0) n,
    ];
    while (work.isNotEmpty) {
      final int from = work.removeLast();
      for (final (int to, _Transform t) in _edges[from]) {
        final int joined = _uses[to] | t.apply(_uses[from]);
        if (joined != _uses[to]) {
          _uses[to] = joined;
          work.add(to);
        }
      }
    }
  }

  /// The kind of each argument that [template] reads, in the order of its
  /// first use; [solve] must have run.
  Map<String, ArgKind> kinds(ResolvedName template) {
    final Map<String, int> nodes =
        _argNodes[template.fullName] ?? const <String, int>{};
    final NameMap<String, ArgKind> kinds = NameMap<String, ArgKind>();
    eachWithHash(_read[template.fullName]!, (String arg, int _, int hash) {
      kinds.putWithHash(
        arg,
        hash,
        _join(_uses[lookupWithHash(nodes, arg, hash)!]),
      );
    });
    return kinds;
  }

  /// The kind that the metadata of [primitive] gives [arg] under `args`.
  ArgKind primitiveArg(ResolvedName primitive, String arg) =>
      switch (registry.primitiveMeta(primitive.fullName)?['args']) {
        // The type test first: dart2wasm 3.14 traps when string constants
        // are matched against a value of another type, such as `false`.
        final Map<String, Object> args => switch (args[arg]) {
          final String kind => switch (kind) {
            'widget' => ArgKind.child,
            'widgets' => ArgKind.children,
            'handler' => ArgKind.action,
            'string' => ArgKind.string,
            'number' => ArgKind.number,
            'boolean' => ArgKind.boolean,
            _ => ArgKind.value,
          },
          _ => ArgKind.value,
        },
        _ => ArgKind.value,
      };

  /// The first of action, children and child among [uses]; otherwise the
  /// value kind of the only typed use, or [ArgKind.value].
  static ArgKind _join(int uses) {
    for (final ArgKind k in <ArgKind>[
      ArgKind.action,
      ArgKind.children,
      ArgKind.child,
    ]) {
      if (uses & (1 << k.index) != 0) return k;
    }
    for (final ArgKind k in <ArgKind>[
      ArgKind.string,
      ArgKind.number,
      ArgKind.boolean,
    ]) {
      if (uses == 1 << k.index) return k;
    }
    return ArgKind.value;
  }
}

/// How the kinds of a position become those of a position inside it: the
/// kind each use kind maps to, or null for none.
final class _Transform {
  const _Transform._(this._to);

  final List<ArgKind?> _to;

  static const _Transform identity = _Transform._(<ArgKind?>[
    ArgKind.action,
    ArgKind.children,
    ArgKind.child,
    ArgKind.string,
    ArgKind.number,
    ArgKind.boolean,
  ]);

  /// The elements of a list: of children, a child; of actions, an action.
  static const _Transform _element = _Transform._(<ArgKind?>[
    ArgKind.action,
    ArgKind.child,
    null,
    null,
    null,
    null,
  ]);

  /// A whole list looped over into elements: of a child, children; of an
  /// action, actions.
  static const _Transform _listForm = _Transform._(<ArgKind?>[
    ArgKind.action,
    null,
    ArgKind.children,
    null,
    null,
    null,
  ]);

  static final Map<String, _Transform> _all = <String, _Transform>{
    identity._to.join(','): identity,
  };

  /// This, then [next]; transforms are interned, so they compare by
  /// identity.
  _Transform then(_Transform next) {
    final List<ArgKind?> to = <ArgKind?>[
      for (final ArgKind? k in _to) k == null ? null : next._to[k.index],
    ];
    return _all[to.join(',')] ??= _Transform._(to);
  }

  _Transform get element => then(_element);
  _Transform get listForm => then(_listForm);

  int apply(int uses) {
    int out = 0;
    for (int k = 0; k < _to.length; k += 1) {
      if (uses & (1 << k) != 0 && _to[k] != null) out |= 1 << _to[k]!.index;
    }
    return out;
  }
}

/// A position: the use kinds of [node], passed through [transform]. Null
/// stands for a value position, which gives no use.
typedef _Position = ({int node, _Transform transform});

_Position _position(int node, _Transform transform) =>
    (node: node, transform: transform);

/// One walk over a declaration's root, recording each argument reference
/// as an edge from the node of its position to the node of the argument.
class _Walk {
  _Walk(this.uses, this.template) : read = uses._read[template.fullName]!;

  final _ArgUses uses;
  final ResolvedName template;
  final Map<String, int> read;

  void _record(String arg, _Position? position, [_Transform? then]) {
    final int node = read[arg] ??= uses.argNode(template, arg);
    if (position == null) return;
    final _Transform t = then == null
        ? position.transform
        : position.transform.then(then);
    uses.include(node, position.node, t);
  }

  /// The lists, maps and nodes visited at each transform of a node of
  /// their own, which holds the uses of every position they are placed
  /// in, and those visited in value positions. A `let` binding's value can
  /// be at many places, so each is visited once per transform.
  final Map<Object, Map<_Transform, int>> _placed =
      Map<Object, Map<_Transform, int>>.identity();
  final Set<Object> _inValues = Set<Object>.identity();

  void visit(Object? node, _Position? position) {
    if (node is List || node is Map || node is BlobNode) {
      if (position == null) {
        if (!_inValues.add(node!)) return;
      } else {
        final Map<_Transform, int> placed = _placed[node!] ??=
            Map<_Transform, int>.identity();
        final int? at = placed[position.transform];
        final int here = at ?? (placed[position.transform] = uses.newNode());
        uses.include(here, position.node, _Transform.identity);
        if (at != null) return;
        position = _position(here, position.transform);
      }
    }
    switch (node) {
      case ArgsReference(parts: [final String arg, ...final List<Object> rest]):
        _record(arg, rest.isEmpty ? position : null);
      case List<Object?>():
        final _Position? element = position == null
            ? null
            : _position(position.node, position.transform.element);
        for (final Object? e in node) {
          if (e is Loop) {
            _loop(e, element);
          } else {
            visit(e, element);
          }
        }
      case Map<String, Object?>():
        for (final Object? v in node.values) {
          visit(v, null);
        }
      case ConstructorCall():
        _call(node);
      case Switch():
        visit(node.input, null);
        for (final MapEntry<Object?, Object> c in node.outputs.entries) {
          visit(c.key, null);
          visit(c.value, position);
        }
      case Loop():
        visit(node.input, null);
        visit(node.output, null);
      case WidgetBuilderDeclaration():
        visit(node.widget, _constant(ArgKind.child));
      case EventHandler():
        visit(node.eventArguments, null);
      case SetStateHandler():
        visit(node.value, null);
    }
  }

  /// A position of [kind]; null for [ArgKind.value].
  _Position? _constant(ArgKind kind) => kind == ArgKind.value
      ? null
      : _position(uses.seed(1 << kind.index), _Transform.identity);

  /// A loop that is a list element at [element]: `...for x in args.a: x`
  /// gives `a` the list form of [element]; anything else is visited, and an
  /// output that is a loop is an element at [element] too.
  void _loop(Loop loop, _Position? element) {
    if ((loop.input, loop.output) case (
      ArgsReference(parts: [final String arg]),
      LoopReference(loop: 0, parts: []),
    )) {
      _record(arg, element, _Transform._listForm);
      return;
    }
    visit(loop.input, null);
    if (loop.output case final Loop inner) {
      _loop(inner, element);
    } else {
      visit(loop.output, element);
    }
  }

  void _call(ConstructorCall call) {
    final CallKind kind = uses.registry.classify(
      call.name,
      library: template.library,
      declaration: template.declaration!.name,
    );
    for (final MapEntry<String, Object?> a in call.arguments.entries) {
      visit(a.value, switch (kind) {
        WidgetCall(widget: final ResolvedName w) when w.isPrimitive =>
          _constant(uses.primitiveArg(w, a.key)),
        WidgetCall(widget: final ResolvedName w) => _position(
          uses.argNode(w, a.key),
          _Transform.identity,
        ),
        HandlerApplication() when a.key == 'handler' => _constant(
          ArgKind.action,
        ),
        _ => null,
      });
    }
  }
}
