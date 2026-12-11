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

// Checks what registration doesn't: that every call in a library names a
// widget or a function, and that every argument of a building block is one
// the block takes. The runtime checks neither (an unknown name renders as an
// error placeholder, an unknown argument is ignored), so a test catches them
// before a user does.

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:a2ui_craft/model.dart';

/// The problems in [library], registered in [registry] as [name].
List<String> lintLibrary(
  TemplateRegistry registry,
  LibraryName name,
  RemoteWidgetLibrary library,
) {
  final List<String> problems = <String>[];
  for (final WidgetDeclaration declaration in library.widgets) {
    void visit(Object? node) {
      switch (node) {
        case ConstructorCall(
          name: final String call,
          :final DynamicMap arguments,
        ):
          final String where = '$name::${declaration.name}: $call';
          switch (registry.classify(
            call,
            library: name,
            declaration: declaration.name,
          )) {
            case UnknownCall():
              problems.add('$where is neither a widget nor a function');
            case WidgetCall(:final ResolvedName widget) when widget.isPrimitive:
              final Object? params = registry.primitiveMeta(
                widget.fullName,
              )?['args'];
              for (final String arg in arguments.keys) {
                if (params is! Map || !params.containsKey(arg)) {
                  problems.add('$where takes no argument $arg');
                }
              }
            default:
          }
          arguments.values.forEach(visit);
        case Switch(:final Object input, :final Map<Object?, Object> outputs):
          visit(input);
          outputs.values.forEach(visit);
        case Loop(:final Object input, :final Object output):
          visit(input);
          visit(output);
        case EventHandler(:final DynamicMap eventArguments):
          eventArguments.values.forEach(visit);
        case SetStateHandler(:final Object value):
          visit(value);
        case WidgetBuilderDeclaration(:final BlobNode widget):
          visit(widget);
        case final List<Object?> list:
          list.forEach(visit);
        case final Map<String, Object?> map:
          map.values.forEach(visit);
      }
    }

    visit(declaration.root);
  }
  return problems;
}
