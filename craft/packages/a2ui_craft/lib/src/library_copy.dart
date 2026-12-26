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

import 'name_map.dart';
import 'rfw/model.dart';

/// A deep copy of [library] that can't be changed: its lists and maps are
/// unmodifiable, and its nodes are new objects with the same source ranges.
///
/// The registry keeps such a copy (see the `craft_template_registry`
/// blueprint, requirement 1), so a host changing the library it registered
/// changes nothing derived from it.
///
/// An object that [library] holds at several places (a `let` binding's value
/// at each use) is copied once and shared by the copy too, so that copying
/// takes time and memory in proportion to the library's objects, not to the
/// nodes they stand for.
RemoteWidgetLibrary frozenLibraryCopy(RemoteWidgetLibrary library) =>
    _Copier().library(library);

/// A copy of [name] whose parts can't be changed.
LibraryName frozenLibraryName(LibraryName name) =>
    LibraryName(List<String>.unmodifiable(name.parts));

class _Copier {
  final Map<Object, Object> _copies = Map<Object, Object>.identity();

  RemoteWidgetLibrary library(RemoteWidgetLibrary library) =>
      RemoteWidgetLibrary(
        List<Import>.unmodifiable(<Import>[
          for (final Import import in library.imports)
            _import(import)..propagateSource(import),
        ]),
        List<WidgetDeclaration>.unmodifiable(<WidgetDeclaration>[
          for (final WidgetDeclaration d in library.widgets)
            WidgetDeclaration(
              d.name,
              d.initialState == null ? null : _map(d.initialState!),
              _node(d.root),
              exported: d.exported,
            )..propagateSource(d),
        ]),
      );

  Import _import(Import import) => Import(frozenLibraryName(import.name));

  /// The copy of [original], made by [copy] the first time.
  T _once<T extends Object>(T original, T Function() copy) =>
      _copies[original] as T? ?? (_copies[original] = copy());

  Map<String, Object?> _map(Map<String, Object?> map) => _once(
    map,
    () => NameMap.mapped<String, Object?, Object?>(map, _value).freeze(),
  );

  List<Object> _parts(List<Object> parts) => List<Object>.unmodifiable(parts);

  Object? _value(Object? value) => switch (value) {
    final BlobNode node => _node(node),
    final List<Object?> list => _once(
      list,
      () => List<Object?>.unmodifiable(<Object?>[
        for (final Object? e in list) _value(e),
      ]),
    ),
    final Map<String, Object?> map => _map(map),
    _ => value,
  };

  T _node<T extends BlobNode>(T node) =>
      _once<BlobNode>(node, () => _copy(node)) as T;

  BlobNode _copy(BlobNode node) {
    final BlobNode copy = switch (node) {
      Missing() => node,
      Loop() => Loop(_value(node.input)!, _value(node.output)!),
      Switch() => Switch(
        _value(node.input)!,
        (NameMap<Object?, Object>()..addEntries(<MapEntry<Object?, Object>>[
              for (final MapEntry<Object?, Object> e in node.outputs.entries)
                MapEntry<Object?, Object>(_value(e.key), _value(e.value)!),
            ]))
            .freeze(),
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
      Import() => _import(node),
      _ => throw ArgumentError.value(node, 'node', 'is not a library node'),
    };
    return copy..propagateSource(node);
  }
}
