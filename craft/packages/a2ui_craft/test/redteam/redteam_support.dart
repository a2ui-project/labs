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

// Shared by the red-team reproducers: a registry with permissive primitives
// at the default limits, a runtime over it, and a timing bound.
import 'package:a2ui_craft/a2ui_craft.dart' hide coreLibrary;
import 'package:test/test.dart';

const LibraryName mainLibrary = LibraryName(<String>['main']);
const LibraryName coreLibrary = LibraryName(<String>['core']);

/// Compiled to JavaScript or WebAssembly, tests run several times slower.
const bool onTheWeb =
    identical(1, 1.0) || bool.fromEnvironment('dart.tool.dart2wasm');

class Primitives extends PrimitiveLibrary {
  const Primitives();
  static const List<String> names = <String>['Column', 'Row', 'Button', 'Text'];
  @override
  Iterable<String> get widgetNames => names;
  @override
  Map<String, Map<String, Object?>> get widgetMeta =>
      <String, Map<String, Object?>>{
        for (final String n in names) n: const <String, Object?>{},
      };
}

TemplateRegistry registryOf(String source) => TemplateRegistry()
  ..setPrimitiveLibrary(coreLibrary, const Primitives())
  ..setTemplateLibrary(mainLibrary, parseLibraryFile(source));

CraftRuntime runtimeOf(String source, {Object? data}) => CraftRuntime(
  registryOf(source),
  library: mainLibrary,
  widget: 'Root',
  data: data,
);

/// Runs [body], which must finish within [milliseconds] (x5 on the web).
T within<T>(int milliseconds, T Function() body) {
  final Stopwatch watch = Stopwatch()..start();
  final T result = body();
  expect(
    watch.elapsedMilliseconds,
    lessThan(onTheWeb ? milliseconds * 5 : milliseconds),
    reason: 'took ${watch.elapsed}',
  );
  return result;
}

/// The runnable handlers placed in [node].
List<Object> handlersIn(Object? node) {
  final List<Object> found = <Object>[];
  void visit(Object? node) {
    switch (node) {
      case WidgetNode():
        for (final Object v in node.arguments.values) {
          isRunnableHandler(v) ? found.add(v) : visit(v);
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

/// A list of [n] one-character strings, made with few steps (n/16).
String itemsOf(int n) => 'split(value: "${'a' * n}", separator: "")';
