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

// Starts the example's host and agent in a widget test and shows one of its
// screens, at a chosen width.

import 'package:a2ui_core/a2ui_core.dart';
import 'package:a2ui_flutter/a2ui_flutter.dart';
import 'package:craft_example/src/app.dart';
import 'package:craft_example/src/craft_host.dart';
import 'package:craft_example/src/fake_agent.dart';
import 'package:craft_example/src/template_server.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

class ExampleHarness {
  ExampleHarness._(this.tester, this.host, this.agent);

  /// Loads the libraries as the app does, starts the agent (answering
  /// without delay) and shows the screen of [surfaceId], [width] logical
  /// pixels wide, in the app's theme of [brightness].
  static Future<ExampleHarness> show(
    WidgetTester tester,
    String surfaceId, {
    double width = 400,
    Brightness brightness = Brightness.light,
  }) async {
    final List<Object> errors = <Object>[];
    final CraftHost host = (await tester.runAsync(
      () => CraftHost.load(
        bundle: rootBundle,
        download: FakeTemplateServer(rootBundle).download,
        onError: (String componentId, Object error) => errors.add(error),
      ),
    ))!;
    addTearDown(host.dispose);
    final FakeAgent agent = FakeAgent(host.processor, latency: Duration.zero)
      ..start();
    final ExampleHarness harness = ExampleHarness._(tester, host, agent)
      .._errors = errors;
    tester.view
      ..physicalSize = Size(width, 1600)
      ..devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final int index = ExampleScreens.screens.indexWhere(
      ((String, String, IconData) s) => s.$1 == surfaceId,
    );
    await tester.pumpWidget(
      MaterialApp(
        theme: exampleTheme(brightness),
        home: ExampleScreens(host: host, initialIndex: index),
      ),
    );
    await tester.pumpAndSettle();
    harness.surfaceId = surfaceId;
    return harness;
  }

  final WidgetTester tester;
  final CraftHost host;
  final FakeAgent agent;
  late final String surfaceId;
  late final List<Object> _errors;

  /// The errors the host reported: template errors and load errors.
  List<Object> get errors => _errors;

  SurfaceModel<ComponentImplementation> get surface =>
      host.processor.model.getSurface(surfaceId)!;

  /// The value at [path] in the surface's data model.
  Object? data(String path) => surface.dataModel.get(path);

  /// Sets [path] in the data model, as the agent does.
  Future<void> agentWrites(String path, Object? value) async {
    host.processor.processMessages(<Map<String, Object?>>[
      <String, Object?>{
        'version': '1.0',
        'updateDataModel': <String, Object?>{
          'surfaceId': surfaceId,
          'path': path,
          'value': value,
        },
      },
    ]);
    await tester.pumpAndSettle();
  }

  /// The actions the agent received, as `[name, context]` pairs.
  List<Object?> get actions => <Object?>[
    for (final A2uiRendererAction a in agent.received)
      <Object?>[a.name, a.context],
  ];
}
