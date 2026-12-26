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

import 'dart:io';
import 'dart:ui' as ui;

import 'package:a2ui_core/a2ui_core.dart';
import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:a2ui_craft_building_blocks/a2ui_craft_building_blocks.dart';
import 'package:a2ui_craft_flutter/a2ui_craft_flutter.dart';
import 'package:a2ui_craft_renderer_flutter/a2ui_craft_renderer_flutter.dart';
import 'package:a2ui_flutter/a2ui_flutter.dart';
import 'package:a2ui_flutter/basic_catalog.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../check/diagnostic.dart';
import '../check/project.dart';
import '../check/state_checks.dart';
import '../check/workspace.dart';
import 'cell_result.dart';

/// The space around a cell's component, in logical pixels: a frame of width
/// `w` gives the component `w - 2 * framePadding`.
const double framePadding = 16;

const ValueKey<String> _shotKey = ValueKey<String>('craft-studio-shot');
const ValueKey<String> _contentKey = ValueKey<String>('craft-studio-content');
const String _surfaceId = 'preview';

/// Loads Roboto and Material Icons from the Flutter SDK, so that renders use
/// real fonts instead of the test font's boxes.
Future<void> loadFonts() async {
  final String? fonts = _materialFontsDir();
  if (fonts == null) return;
  Future<void> load(String family, Iterable<String> files) async {
    final FontLoader loader = FontLoader(family);
    for (final String f in files) {
      final File file = File('$fonts/$f');
      if (file.existsSync()) {
        loader.addFont(
          Future<ByteData>.value(ByteData.sublistView(file.readAsBytesSync())),
        );
      }
    }
    await loader.load();
  }

  await load('Roboto', <String>[
    for (final String w in <String>[
      'Thin',
      'Light',
      'Regular',
      'Medium',
      'Bold',
      'Black',
    ]) ...<String>['Roboto-$w.ttf', 'Roboto-${w}Italic.ttf'],
    'Roboto-Italic.ttf',
  ]);
  await load('MaterialIcons', <String>['MaterialIcons-Regular.otf']);
}

/// The Flutter SDK's `material_fonts` directory, found from `FLUTTER_ROOT`
/// or from the test runner's own location in the SDK.
String? _materialFontsDir() {
  final List<String> candidates = <String>[
    if (Platform.environment['FLUTTER_ROOT'] case final String root)
      '$root/bin/cache/artifacts/material_fonts',
    // .../bin/cache/artifacts/engine/<platform>/flutter_tester
    '${File(Platform.resolvedExecutable).parent.parent.parent.path}'
        '/material_fonts',
  ];
  for (final String c in candidates) {
    if (Directory(c).existsSync()) return c;
  }
  return null;
}

/// Renders [state] of [workspace] at [width] logical pixels in light or
/// [dark] mode with the core building blocks, and writes a PNG at [scale]
/// to [png]. Returns the frame's size and what went wrong.
Future<CellResult> renderCell(
  WidgetTester tester, {
  required Workspace workspace,
  required SampleState state,
  required double width,
  required bool dark,
  required String png,
  String? cell,
  double scale = 2,
}) async {
  final List<Diagnostic> found = <Diagnostic>[];
  void report(Severity severity, String code, String message, {Object? at}) {
    final SourceLocation? start = at is SourceRange ? at.start : null;
    final String key = '$code|$message|${start?.line}';
    if (found.any(
      (Diagnostic d) => '${d.code}|${d.message}|${d.line}' == key,
    )) {
      return;
    }
    found.add(
      Diagnostic(
        severity: severity,
        code: code,
        message: message,
        file: start?.source is String ? start!.source as String : null,
        line: start?.line,
        column: start?.column,
        state: state.name,
        cell: cell,
      ),
    );
  }

  final PrimitiveWidgetLibrary blocks = craftBuildingBlocks();
  final TemplateRegistry probe = workspace.registry(blocks);
  final (:LibraryName? library, :Diagnostic? problem) = workspace
      .componentLibrary(probe, state);
  if (library == null) return CellResult(diagnostics: <Diagnostic>[problem!]);
  final TemplateRegistry registry = workspace.registry(
    blocks,
    state: state,
    root: library,
  );
  final String catalogId = 'craft-studio:$library';
  final MessageProcessor<ComponentImplementation> processor =
      MessageProcessor<ComponentImplementation>(
        catalogs: <CatalogImplementation>[
          templateCatalog(
            id: catalogId,
            registry: registry,
            library: library,
            primitives: <LibraryName, PrimitiveWidgetLibrary>{
              coreLibrary: blocks,
            },
            functions: basicCatalog().functions.values.toList(),
            onError: (String id, Object error) => switch (error) {
              ExpansionError() => report(
                Severity.error,
                'render-error',
                expansionMessage(error),
                at: error.source,
              ),
              _ => report(Severity.error, 'render-error', '$error'),
            },
          ),
          basicCatalog(),
        ],
      );
  try {
    processor.processMessages(<Map<String, Object?>>[
      <String, Object?>{
        'version': '1.0',
        'createSurface': <String, Object?>{
          'surfaceId': _surfaceId,
          'catalogId': catalogId,
          'dataModel': state.data ?? <String, Object?>{},
        },
      },
      <String, Object?>{
        'version': '1.0',
        'updateComponents': <String, Object?>{
          'surfaceId': _surfaceId,
          'components': <Object?>[
            <String, Object?>{
              ...state.properties,
              'id': 'root',
              'component': state.component,
            },
            ...state.components,
          ],
        },
      },
    ]);
  } on Object catch (e) {
    processor.model.dispose();
    return CellResult(
      diagnostics: <Diagnostic>[
        Diagnostic(
          severity: Severity.error,
          code: 'render-error',
          message: 'The A2UI messages of this state fail: $e'.split('\n').first,
          file: testsFile,
          line: state.line,
          state: state.name,
          cell: cell,
        ),
      ],
    );
  }

  final FlutterExceptionHandler? previous = FlutterError.onError;
  FlutterError.onError = (FlutterErrorDetails d) => report(
    Severity.error,
    d.exceptionAsString().contains('overflowed')
        ? 'geometry-overflow'
        : 'render-error',
    d.exceptionAsString().split('\n').first,
  );
  try {
    tester.view
      ..devicePixelRatio = scale
      ..physicalSize = Size(width, 4000) * scale;
    final ThemeData theme = ThemeData(
      brightness: dark ? Brightness.dark : Brightness.light,
      fontFamily: 'Roboto',
    );
    Widget app(Key key) => MaterialApp(
      key: key,
      debugShowCheckedModeBanner: false,
      theme: theme,
      home: Scaffold(
        backgroundColor: theme.colorScheme.surface,
        body: SingleChildScrollView(
          child: Align(
            alignment: Alignment.topLeft,
            child: RepaintBoundary(
              key: _shotKey,
              child: ColoredBox(
                color: theme.colorScheme.surface,
                child: Padding(
                  padding: const EdgeInsets.all(framePadding),
                  child: SizedBox(
                    key: _contentKey,
                    width: width - 2 * framePadding,
                    child: A2uiSurface(
                      surface: processor.model.getSurface(_surfaceId)!,
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pumpWidget(app(UniqueKey()));
    await tester.pump();
    if (await _loadImages(tester)) await tester.pumpWidget(app(UniqueKey()));
    for (int i = 0; i < 10 && tester.binding.hasScheduledFrame; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
    final RenderRepaintBoundary boundary = tester
        .renderObject<RenderRepaintBoundary>(find.byKey(_shotKey));
    _measure(
      tester.renderObject<RenderBox>(find.byKey(_contentKey)),
      width - 2 * framePadding,
      report,
    );
    await tester.runAsync(() async {
      final ui.Image image = await boundary.toImage(pixelRatio: scale);
      final ByteData bytes = (await image.toByteData(
        format: ui.ImageByteFormat.png,
      ))!;
      File(png).writeAsBytesSync(bytes.buffer.asUint8List());
    });
    return CellResult(
      file: png.split(Platform.pathSeparator).last,
      width: boundary.size.width,
      height: boundary.size.height,
      diagnostics: found,
    );
  } finally {
    FlutterError.onError = previous;
    await tester.pumpWidget(const SizedBox.shrink());
    processor.model.dispose();
  }
}

/// Reports what a look at the layout of [content], [width] wide, shows:
/// boxes outside it and text cut off at its `maxLines`.
void _measure(
  RenderBox content,
  double width,
  void Function(Severity, String, String) report,
) {
  void visit(RenderObject node) {
    if (node is RenderBox && node.hasSize) {
      final Rect r = MatrixUtils.transformRect(
        node.getTransformTo(content),
        Offset.zero & node.size,
      );
      if (r.right > width + 0.5 || r.left < -0.5) {
        report(
          Severity.warning,
          'geometry-outside-frame',
          '${_describe(node)} reaches past the edge of the frame '
              '(x ${r.left.toStringAsFixed(0)} to ${r.right.toStringAsFixed(0)}'
              ' of ${width.toStringAsFixed(0)}).',
        );
        return;
      }
      if (node is RenderParagraph && node.didExceedMaxLines) {
        report(
          Severity.warning,
          'geometry-text-truncated',
          '${_describe(node)} is cut off at its maxLines.',
        );
      }
    }
    node.visitChildren(visit);
  }

  content.visitChildren(visit);
}

String _describe(RenderObject node) => switch (node) {
  RenderParagraph() => 'The text "${_short(node.text.toPlainText())}"',
  _ => 'A ${node.runtimeType}',
};

String _short(String s) => s.length <= 40 ? s : '${s.substring(0, 37)}...';

/// Loads every image on screen: loads that start during a pump run on the
/// fake clock and never finish, so precache them outside it, for at most 5
/// seconds. Returns whether there were images.
Future<bool> _loadImages(WidgetTester tester) async {
  final List<Element> images = find.byType(Image).evaluate().toList();
  if (images.isEmpty) return false;
  imageCache
    ..clear()
    ..clearLiveImages();
  await tester.runAsync(
    () => Future.wait(<Future<void>>[
      for (final Element e in images)
        precacheImage((e.widget as Image).image, e, onError: (_, _) {}),
    ]).timeout(const Duration(seconds: 5), onTimeout: () => <void>[]),
  );
  return true;
}
