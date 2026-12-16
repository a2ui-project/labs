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

import 'dart:collection';

import 'rfw/model.dart';

/// A deep copy of [library] that can't be changed: its lists and maps are
/// unmodifiable, and its nodes are new objects with the same source ranges.
///
/// The registry keeps such a copy (see the `craft_template_registry`
/// blueprint, requirement 1), so a host changing the library it registered
/// changes nothing derived from it.
RemoteWidgetLibrary frozenLibraryCopy(RemoteWidgetLibrary library) =>
    RemoteWidgetLibrary(
      library.imports.isEmpty
          ? const <Import>[]
          : UnmodifiableListView<Import>(
              List<Import>.generate(
                library.imports.length,
                (int i) {
                  final Import import = library.imports[i];
                  return Import(import.name)..propagateSource(import);
                },
                growable: false,
              ),
            ),
      library.widgets.isEmpty
          ? const <WidgetDeclaration>[]
          : UnmodifiableListView<WidgetDeclaration>(
              List<WidgetDeclaration>.generate(
                library.widgets.length,
                (int i) {
                  final WidgetDeclaration d = library.widgets[i];
                  return WidgetDeclaration(
                    d.name,
                    d.initialState == null ? null : _map(d.initialState!),
                    _node(d.root),
                    exported: d.exported,
                  )..propagateSource(d);
                },
                growable: false,
              ),
            ),
    );

Map<String, Object?> _map(Map<String, Object?> map) {
  if (map.isEmpty) return const <String, Object?>{};
  return UnmodifiableMapView<String, Object?>(<String, Object?>{
    for (final MapEntry<String, Object?> e in map.entries)
      e.key: _value(e.value),
  });
}

List<Object> _parts(List<Object> parts) =>
    parts.isEmpty ? const <Object>[] : List<Object>.unmodifiable(parts);

Object? _value(Object? value) => switch (value) {
  final BlobNode node => _node(node),
  final List<Object?> list =>
    list.isEmpty
        ? const <Object?>[]
        : UnmodifiableListView<Object?>(
            List<Object?>.generate(
              list.length,
              (int i) => _value(list[i]),
              growable: false,
            ),
          ),
  final Map<String, Object?> map => _map(map),
  _ => value,
};

T _node<T extends BlobNode>(T node) {
  final BlobNode copy = switch (node) {
    Missing() => node,
    Loop() => Loop(_value(node.input)!, _value(node.output)!),
    Switch() => Switch(
      _value(node.input)!,
      node.outputs.isEmpty
          ? const <Object?, Object>{}
          : UnmodifiableMapView<Object?, Object>(<Object?, Object>{
              for (final MapEntry<Object?, Object> e in node.outputs.entries)
                _value(e.key): _value(e.value)!,
            }),
    ),
    ConstructorCall() => ConstructorCall(node.name, _map(node.arguments)),
    WidgetBuilderDeclaration() => WidgetBuilderDeclaration(
      node.argumentName,
      _node(node.widget),
    ),
    ArgsReference() => ArgsReference(_parts(node.parts)),
    BoundArgsReference() => BoundArgsReference(
      _value(node.arguments)!,
      _parts(node.parts),
    ),
    DataReference() => DataReference(_parts(node.parts)),
    ThemeReference() => ThemeReference(_parts(node.parts)),
    MediaReference() => MediaReference(_parts(node.parts)),
    EventArgReference() => EventArgReference(_parts(node.parts)),
    SymbolReference() => SymbolReference(node.symbol, _parts(node.parts)),
    WidgetBuilderArgReference() => WidgetBuilderArgReference(
      node.argumentName,
      _parts(node.parts),
    ),
    LoopReference() => LoopReference(node.loop, _parts(node.parts)),
    BoundLoopReference() => BoundLoopReference(
      _value(node.value)!,
      _parts(node.parts),
    ),
    StateReference() => StateReference(_parts(node.parts)),
    BoundStateReference() => BoundStateReference(
      node.depth,
      _parts(node.parts),
    ),
    EventHandler() => EventHandler(node.eventName, _map(node.eventArguments)),
    SetStateHandler() => SetStateHandler(
      _node(node.stateReference),
      _value(node.value)!,
    ),
    Import() => Import(node.name),
    _ => throw ArgumentError.value(node, 'node', 'is not a library node'),
  };
  return (copy..propagateSource(node)) as T;
}
