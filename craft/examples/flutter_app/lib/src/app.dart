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

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:a2ui_craft_renderer_flutter/a2ui_craft_renderer_flutter.dart';
import 'package:a2ui_flutter/a2ui_flutter.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'craft_host.dart';
import 'fake_agent.dart';
import 'template_server.dart';

/// The app's theme in [brightness]: the templates' text follows it.
ThemeData exampleTheme(Brightness brightness) =>
    ThemeData(colorSchemeSeed: const Color(0xFF1A73E8), brightness: brightness);

/// The example app: three screens, each an A2UI surface that the
/// [FakeAgent] fills with a Craft template component.
class CraftExampleApp extends StatefulWidget {
  const CraftExampleApp({
    super.key,
    this.bundle,
    this.download,
    this.agentLatency = const Duration(milliseconds: 300),
    this.onError,
  });

  /// Where the template sources are; by default the app's asset bundle.
  final AssetBundle? bundle;

  /// Where downloaded libraries come from; by default a [FakeTemplateServer]
  /// over [bundle].
  final DownloadLibrary? download;

  final Duration agentLatency;

  /// Receives the errors of the template components on screen; by default
  /// they are printed.
  final TemplateErrorCallback? onError;

  @override
  State<CraftExampleApp> createState() => _CraftExampleAppState();
}

class _CraftExampleAppState extends State<CraftExampleApp> {
  late final Future<(CraftHost, FakeAgent)> _session = _start();

  Future<(CraftHost, FakeAgent)> _start() async {
    final AssetBundle bundle = widget.bundle ?? rootBundle;
    final CraftHost host = await CraftHost.load(
      bundle: bundle,
      download: widget.download ?? FakeTemplateServer(bundle).download,
      onError: widget.onError ?? _printError,
    );
    final FakeAgent agent = FakeAgent(
      host.processor,
      latency: widget.agentLatency,
    )..start();
    return (host, agent);
  }

  static void _printError(String componentId, Object error) =>
      debugPrint('Template $componentId failed: $error');

  @override
  void dispose() {
    _session.then(
      ((CraftHost, FakeAgent) s) => s.$1.dispose(),
      onError: (_) {},
    );
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => MaterialApp(
    title: 'Craft example',
    theme: exampleTheme(Brightness.light),
    darkTheme: exampleTheme(Brightness.dark),
    home: FutureBuilder<(CraftHost, FakeAgent)>(
      future: _session,
      builder:
          (
            BuildContext context,
            AsyncSnapshot<(CraftHost, FakeAgent)> snapshot,
          ) => switch (snapshot) {
            AsyncSnapshot(hasData: true, :final (CraftHost, FakeAgent) data) =>
              ExampleScreens(host: data.$1),
            AsyncSnapshot(hasError: true, :final Object error) => _LoadError(
              error,
            ),
            _ => const Scaffold(
              body: Center(child: CircularProgressIndicator()),
            ),
          },
    ),
  );
}

/// The app's screens over [host], whose surfaces the agent has created,
/// starting with the screen at [initialIndex] in [screens].
class ExampleScreens extends StatefulWidget {
  const ExampleScreens({super.key, required this.host, this.initialIndex = 0});

  final CraftHost host;
  final int initialIndex;

  /// Each screen's surface, title and icon.
  static const List<(String, String, IconData)> screens =
      <(String, String, IconData)>[
        (Surfaces.flight, 'Flight', Icons.flight),
        (Surfaces.settings, 'Settings', Icons.settings),
        (Surfaces.form, 'Request', Icons.assignment),
      ];

  @override
  State<ExampleScreens> createState() => _ExampleScreensState();
}

class _ExampleScreensState extends State<ExampleScreens> {
  late int _index = widget.initialIndex;

  @override
  Widget build(BuildContext context) {
    final (String surfaceId, String title, _) = ExampleScreens.screens[_index];
    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: SingleChildScrollView(
        key: PageStorageKey<String>(surfaceId),
        padding: const EdgeInsets.all(16),
        child: A2uiSurface(
          key: ValueKey<String>(surfaceId),
          surface: widget.host.processor.model.getSurface(surfaceId)!,
        ),
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _index,
        onDestinationSelected: (int i) => setState(() => _index = i),
        destinations: <Widget>[
          for (final (_, String label, IconData icon) in ExampleScreens.screens)
            NavigationDestination(icon: Icon(icon), label: label),
        ],
      ),
    );
  }
}

/// What the app shows when a template library fails to load.
class _LoadError extends StatelessWidget {
  const _LoadError(this.error);

  final Object error;

  @override
  Widget build(BuildContext context) => Scaffold(
    body: Padding(
      padding: const EdgeInsets.all(24),
      child: Center(
        child: Text(
          'The templates could not be loaded.\n\n${describeLoadError(error)}',
        ),
      ),
    ),
  );
}

/// A message for an error that loading or registering a library throws.
String describeLoadError(Object error) => switch (error) {
  ParserException(:final CraftLimit limit) ||
  BlobFormatException(:final CraftLimit limit) ||
  CraftLimitException(
    :final CraftLimit limit,
  ) => 'The library exceeds the ${limit.name} limit',
  ParserException(:final String message, :final int line, :final int column) =>
    'Syntax error at line $line, column $column: $message',
  BlobFormatException(:final BlobErrorKind kind, :final int? offset) =>
    'Corrupt library (${kind.name}) at byte $offset',
  _ => '$error',
};
