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

import 'package:a2ui_craft/names.dart';
import 'package:a2ui_craft_flutter/a2ui_craft_flutter.dart';
import 'package:flutter/widgets.dart';

/// The arguments of one building block, as its build function reads them.
///
/// The build functions know nothing else about where the arguments come
/// from: [CraftBlockArgs] reads them from a Craft expansion, and another
/// adapter (such as an A2UI component's properties) can implement this
/// interface to reuse them.
abstract interface class BlockArgs {
  /// The value of the argument [name]: a boolean, a number, a string, a list
  /// or a map; null when it is absent or is no value.
  Object? operator [](String name);

  /// The widget of the argument [name], or null when it is no widget.
  Widget? child(String name);

  /// The widgets of the list in the argument [name], skipping elements that
  /// are no widget.
  List<Widget> children(String name);

  /// A callback that fires the handler [name] with no event arguments, or
  /// null when firing it would do nothing.
  VoidCallback? handler(String name);

  /// A callback that fires the handler [name] with the event arguments
  /// `{value: v}`, or null when firing it would do nothing.
  ValueChanged<Object>? valueHandler(String name);

  /// A function that builds the widget builder [name] for an item's key and
  /// the item (null for absent), or null when the argument is no builder.
  Widget Function(Object key, Object? item)? builder(String name);

  /// Tells the host that the widget builder [name] has only the items of
  /// [keys], so that the state of the items with other keys is dropped.
  void keepBuilderKeys(String name, Iterable<Object> keys);

  /// Reports a problem with the arguments to the host.
  void reportError(String message);
}

/// [BlockArgs] read from the expanded arguments of a primitive.
class CraftBlockArgs implements BlockArgs {
  /// Reads [arguments].
  const CraftBlockArgs(this.arguments);

  /// The primitive's arguments.
  final PrimitiveArguments arguments;

  @override
  Object? operator [](String name) => _value(arguments[name]);

  static Object? _value(Object? value) => switch (value) {
    bool() || num() || String() => value,
    final List<Object?> list => <Object?>[
      for (final Object? e in list) _value(e),
    ],
    // Keeps the hashes of the engine's map (see NameMap): its keys are
    // names that a template chooses.
    final Map<String, Object?> map => NameMap.mapped<String, Object?, Object?>(
      map,
      _value,
    ),
    _ => null,
  };

  @override
  Widget? child(String name) => arguments.child(name);

  @override
  List<Widget> children(String name) => arguments.children(name);

  @override
  VoidCallback? handler(String name) => arguments.handler(name);

  @override
  ValueChanged<Object>? valueHandler(String name) =>
      arguments.valueHandler(name);

  @override
  Widget Function(Object key, Object? item)? builder(String name) =>
      arguments.builder(name);

  @override
  void keepBuilderKeys(String name, Iterable<Object> keys) =>
      arguments.keepBuilderKeys(name, keys);

  @override
  void reportError(String message) => arguments.reportError(message);
}
