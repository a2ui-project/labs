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

import 'dart:async';

import 'package:a2ui_core/a2ui_core.dart';
import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:a2ui_craft/names.dart';
import 'package:a2ui_craft_flutter/a2ui_craft_flutter.dart';
import 'package:a2ui_flutter/a2ui_flutter.dart';
import 'package:flutter/widgets.dart';
import 'package:json_schema_builder/json_schema_builder.dart';

/// Receives an error of the template component [componentId]: an
/// `ExpansionError`, a `FireError`, a `MissingPrimitiveWidget` or a
/// `PrimitiveArgumentError`.
typedef TemplateErrorCallback = void Function(String componentId, Object error);

/// A template catalog made with no components, so that every component an
/// agent names in it is rejected: usually the catalog was made before its
/// library was registered, or for another name.
class EmptyTemplateCatalog {
  /// Describes the catalog [catalogId] for [library], empty for [reason];
  /// [registered] are the names of the registered template libraries.
  const EmptyTemplateCatalog({
    required this.catalogId,
    required this.library,
    required this.reason,
    required this.registered,
  });

  /// The catalog's id.
  final String catalogId;

  /// The catalog's template library.
  final LibraryName library;

  /// Why the catalog has no components.
  final EmptyCatalogReason reason;

  /// The names of the template libraries registered when the catalog was
  /// made.
  final List<LibraryName> registered;

  /// What happened, and what to check.
  String get message {
    final String why = switch (reason) {
      EmptyCatalogReason.noTemplateLibraries =>
        'no template library is registered yet: register "$library" with '
            'TemplateRegistry.setTemplateLibrary before making the catalog',
      EmptyCatalogReason.notATemplateLibrary =>
        '"$library" is not a registered template library (registered: '
            '${registered.map((LibraryName n) => '"$n"').join(', ')})',
      EmptyCatalogReason.noExportedComponents =>
        '"$library" exports no declaration: only `export widget` '
            'declarations are components',
      EmptyCatalogReason.noAvailableComponents =>
        'none of the components of "$library" is available: see '
            'TemplateRegistry.availability for what the host lacks',
    };
    return 'The template catalog "$catalogId" has no components, because '
        '$why. A catalog keeps the components it has when it is made.';
  }

  @override
  String toString() => 'EmptyTemplateCatalog: $message';
}

/// An A2UI v1.0 catalog [id] whose components are the components that
/// [registry] offers for the template library [library] (see the
/// `craft_a2ui_integration` blueprint), with schemas derived from the
/// templates.
///
/// Each component expands its template with the Flutter widgets of
/// [primitives], in a [CraftView] that takes its media context from [media]
/// and builds the placeholder of a failed widget with [errorBuilder] (by
/// default a small error box). [functions] are what dynamic values and
/// `@checks` on these components may call.
///
/// The catalog's components and schemas are made from the registrations as
/// they are now. A catalog with no components is almost always a mistake, so
/// it is reported: to [onEmpty] when given; otherwise to
/// [FlutterError.reportError], and in debug builds it also fails an
/// assertion. Components on screen follow later registrations: when
/// [registry] notifies a change, they render again, and a template whose
/// library was registered again starts from its initial state. This holds
/// while a component's property interface is unchanged: a property that a
/// later registration adds reaches the template once the catalog is made again.
CatalogImplementation templateCatalog({
  required String id,
  required TemplateRegistry registry,
  required LibraryName library,
  required Map<LibraryName, PrimitiveWidgetLibrary> primitives,
  List<FunctionImplementation> functions = const <FunctionImplementation>[],
  TemplateErrorCallback? onError,
  MediaSource media = MediaSource.layout,
  Widget Function(BuildContext context, ErrorNode node)? errorBuilder,
  void Function(EmptyTemplateCatalog empty)? onEmpty,
}) {
  if (emptyCatalogReason(registry, library) case final EmptyCatalogReason r) {
    final EmptyTemplateCatalog empty = EmptyTemplateCatalog(
      catalogId: id,
      library: library,
      reason: r,
      registered: <LibraryName>[...registry.templateLibraryNames],
    );
    if (onEmpty != null) {
      onEmpty(empty);
    } else {
      FlutterError.reportError(
        FlutterErrorDetails(
          exception: empty,
          library: 'a2ui_craft_renderer_flutter',
          context: ErrorDescription('while making a template catalog'),
        ),
      );
      assert(false, empty.message);
    }
  }
  return _templateCatalog(
    id: id,
    registry: registry,
    library: library,
    primitives: primitives,
    functions: functions,
    onError: onError,
    media: media,
    errorBuilder: errorBuilder,
  );
}

CatalogImplementation _templateCatalog({
  required String id,
  required TemplateRegistry registry,
  required LibraryName library,
  required Map<LibraryName, PrimitiveWidgetLibrary> primitives,
  required List<FunctionImplementation> functions,
  required TemplateErrorCallback? onError,
  required MediaSource media,
  required Widget Function(BuildContext context, ErrorNode node)? errorBuilder,
}) => CatalogImplementation(
  id: id,
  protocolVersion: A2uiProtocolVersion.v1_0,
  functions: functions,
  components: <ComponentImplementation>[
    for (final MapEntry<String, TemplateInterface> c in templateInterfaces(
      registry,
      library,
    ).entries)
      ComponentImplementation(
        name: c.key,
        schema: Schema.fromMap(c.value.schema(c.key)),
        builder:
            (
              BuildContext context,
              ComponentNode<ComponentImplementation> node,
              ComponentProps props,
              ChildWidgetBuilder buildChild,
            ) => _TemplateComponent(
              // A node whose component becomes another template, or whose
              // catalog has another registry or library, gets a new runtime.
              key: ValueKey<(TemplateRegistry, LibraryName, String)>((
                registry,
                library,
                c.key,
              )),
              template: _Template(
                registry,
                library,
                c.key,
                c.value,
                primitives,
                onError,
                media,
                errorBuilder,
              ),
              node: node,
              props: props,
              buildChild: buildChild,
            ),
      ),
  ],
);

/// What every node of one template component shares.
class _Template {
  const _Template(
    this.registry,
    this.library,
    this.name,
    this.interface,
    this.primitives,
    this.onError,
    this.media,
    this.errorBuilder,
  );

  final TemplateRegistry registry;
  final LibraryName library;
  final String name;
  final TemplateInterface interface;
  final Map<LibraryName, PrimitiveWidgetLibrary> primitives;
  final TemplateErrorCallback? onError;
  final MediaSource media;
  final Widget Function(BuildContext context, ErrorNode node)? errorBuilder;

  /// The arguments that [props] give (requirement 5).
  TemplateArgs args(ComponentProps props) {
    // Keyed by the template's argument names, with their hashes (see
    // NameMap): names a template chooses cannot make it collide.
    final NameMap<String, Object?> given = NameMap<String, Object?>();
    eachWithHash(interface.properties, (String name, ArgKind _, int hash) {
      if (_prop(props[name]) case final A2uiProp prop) {
        given.putWithHash(name, hash, prop);
      }
    });
    if (interface.checkable) {
      given['isValid'] = props['isValid'];
      given['validationErrors'] = props['validationErrors'];
    }
    return TemplateArgs.from(interface, given, limits: registry.limits);
  }

  static A2uiProp? _prop(Object? value) => switch (value) {
    final WritableBinding<Object?> b => BoundValue(
      b.value,
      path: b.path,
      host: b,
    ),
    final ResolvedBinding<Object?> b => BoundValue(b.value),
    final NodeAction action => ActionProp(action),
    final ComponentNode<ComponentImplementation> node => ChildProp(node),
    final List<Object?> list
        when list.every((Object? e) => e is ComponentNode) =>
      ChildListProp(<Object>[...list.cast<Object>()]),
    _ => null,
  };
}

/// One node of a template component: a runtime kept as long as the node,
/// rendered with [CraftView].
class _TemplateComponent extends StatefulWidget {
  const _TemplateComponent({
    super.key,
    required this.template,
    required this.node,
    required this.props,
    required this.buildChild,
  });

  final _Template template;
  final ComponentNode<ComponentImplementation> node;
  final ComponentProps props;
  final ChildWidgetBuilder buildChild;

  @override
  State<_TemplateComponent> createState() => _TemplateComponentState();
}

class _TemplateComponentState extends State<_TemplateComponent> {
  late TemplateArgs _args;
  late final CraftRuntime _runtime;

  @override
  void initState() {
    super.initState();
    _args = widget.template.args(widget.props);
    _runtime = CraftRuntime(
      widget.template.registry,
      library: widget.template.library,
      widget: widget.template.name,
      args: _args.args,
    );
  }

  @override
  void didUpdateWidget(_TemplateComponent oldWidget) {
    super.didUpdateWidget(oldWidget);
    final TemplateArgs next = widget.template.args(widget.props);
    final bool changed = !_sameTemplateArgs(_args, next);
    _args = next;
    if (changed) _runtime.args = next.args;
  }

  static bool _sameTemplateArgs(TemplateArgs a, TemplateArgs b) {
    if (a.beyondLimits != null || b.beyondLimits != null) {
      return a.beyondLimits?.limit == b.beyondLimits?.limit;
    }
    return _sameValue(a.args, b.args);
  }

  /// Canonical structural equality for A2UI template argument values: matches
  /// `jsonEncode(canonicalExpansionValue(a)) == jsonEncode(canonicalExpansionValue(b))`
  /// without allocating intermediate canonical trees or JSON strings.
  static bool _sameValue(Object? a, Object? b) {
    if (identical(a, b)) return true;
    switch (a) {
      case null:
        return b == null;
      case String() || bool():
        return a == b;
      case num():
        if (b is! num) return false;
        if ((a is int) != (b is int)) return false;
        if (a.isNaN && b.isNaN) return true;
        return a == b && a.isNegative == b.isNegative;
      case Missing():
        return b is Missing;
      case List<Object?>():
        if (b is! List<Object?> || a.length != b.length) return false;
        for (int i = 0; i < a.length; i += 1) {
          if (!_sameValue(a[i], b[i])) return false;
        }
        return true;
      case Map<String, Object?>():
        if (b is! Map<String, Object?> || a.length != b.length) return false;
        final Iterator<MapEntry<String, Object?>> ai = a.entries.iterator;
        final Iterator<MapEntry<String, Object?>> bi = b.entries.iterator;
        while (ai.moveNext()) {
          bi.moveNext();
          final MapEntry<String, Object?> ae = ai.current;
          final MapEntry<String, Object?> be = bi.current;
          if (ae.key != be.key || !_sameValue(ae.value, be.value)) return false;
        }
        return true;
      case HostHandler() || HostWidget():
        return a == b;
      default:
        return a == b;
    }
  }

  void _onEvent(HostEvent event) {
    for (final A2uiEffect effect in _args.effects(event)) {
      switch (effect) {
        case DispatchAction():
          unawaited(
            A2uiSurface.of(
              context,
            ).dispatchAction(effect.payload, widget.node.componentId),
          );
        case RunAction(host: final NodeAction action):
          unawaited(action());
        case WriteData(host: final WritableBinding<Object?> binding):
          binding.set(effect.value);
        default:
      }
    }
  }

  @override
  Widget build(BuildContext context) => CraftView(
    runtime: _runtime,
    libraries: widget.template.primitives,
    onEvent: _onEvent,
    media: widget.template.media,
    errorBuilder: widget.template.errorBuilder,
    onError: switch (widget.template.onError) {
      final TemplateErrorCallback onError => (Object error) => onError(
        widget.node.componentId,
        error,
      ),
      null => null,
    },
    hostWidgetBuilder: _buildHostWidget,
  );

  Widget _buildHostWidget(BuildContext context, HostWidgetNode node) =>
      switch (_args.widgets[node.id]) {
        final ComponentNode<ComponentImplementation> child => widget.buildChild(
          child,
        ),
        _ => const SizedBox.shrink(),
      };
}
