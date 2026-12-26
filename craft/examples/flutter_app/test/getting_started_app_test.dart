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

// Builds the app of craft/docs/getting-started.md from the doc alone, in a
// new package outside this repository: its pubspec.yaml from the doc's
// snippets, with this repository's HEAD as the git dependency (a file:// URL
// and the full commit hash in place of `<commit>`), the template and the
// agent's messages as assets, and lib/main.dart from the `dart main.dart`
// snippets. It then resolves the dependencies, analyzes, checks the format
// and runs a widget test of the app, also under Flutter's own MaterialApp
// with the doc's localizations (the `dart mixed.dart` snippet).
//
// It needs git and network access for pub; without a git checkout it is
// skipped.

import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:yaml/yaml.dart';

import 'support/snippets.dart';

const String _doc = '../../docs/getting-started.md';

String? _git(List<String> args) {
  try {
    final ProcessResult r = Process.runSync('git', args);
    return r.exitCode == 0 ? (r.stdout as String).trim() : null;
  } on ProcessException {
    return null;
  }
}

final String _flutter = '${Platform.environment['FLUTTER_ROOT']}/bin/flutter';

/// Runs [executable] in [dir], and fails with its output if it fails or
/// takes longer than [limit] (then it is killed).
Future<bool> _run(
  String dir,
  String executable,
  List<String> args, {
  Duration limit = const Duration(minutes: 2),
  bool failOnError = true,
}) async {
  final Process process = await Process.start(
    executable,
    args,
    workingDirectory: dir,
  );
  final Future<String> out = process.stdout
      .transform(const SystemEncoding().decoder)
      .join();
  final Future<String> err = process.stderr
      .transform(const SystemEncoding().decoder)
      .join();
  final int code = await process.exitCode.timeout(
    limit,
    onTimeout: () {
      process.kill(ProcessSignal.sigkill);
      return -1;
    },
  );
  if (code != 0 && failOnError) {
    fail(
      '$executable ${args.join(' ')} '
      '${code == -1 ? 'timed out' : 'failed'}:\n${await out}\n${await err}',
    );
  }
  return code == 0;
}

/// The doc's pubspec, with [root] at [commit] as the repository.
String _pubspec(String root, String commit) {
  final String dependencies = snippetWith(_doc, 'yaml', 'dependencies:').code;
  expect(
    RegExp(r'ref: (.*)').allMatches(dependencies).map((Match m) => m[1]),
    everyElement('<commit>'),
  );
  final YamlMap git = loadYaml(dependencies)['dependencies'] as YamlMap;
  expect(
    <Object?>{
      for (final MapEntry<Object?, Object?> d in git.entries)
        if (d.value case {'git': _}) d.key,
    },
    <String>{
      for (final FileSystemEntity p in Directory(
        '$root/craft/packages',
      ).listSync())
        if (File('${p.path}/pubspec.yaml').existsSync())
          p.uri.pathSegments.lastWhere((String s) => s.isNotEmpty),
    },
    reason: 'the doc lists every Craft package',
  );
  final String assets = snippetWith(_doc, 'yaml', 'assets:').code;
  return <String>[
    'name: gs_app',
    'publish_to: none',
    dependencies
        .replaceAll('https://github.com/a2ui-project/labs.git', 'file://$root')
        .replaceAll('<commit>', commit),
    'dev_dependencies:',
    '  flutter_test:',
    '    sdk: flutter',
    assets,
  ].join('\n');
}

const String _appTest = r'''
import 'package:a2ui_flutter/a2ui_flutter.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:gs_app/main.dart' as app;
import 'package:gs_app/mixed.dart';
import 'package:material_ui/material_ui.dart' as mui;

Future<void> check(WidgetTester tester, Type field) async {
  expect(find.text('Hello, Ada!'), findsOneWidget);
  await tester.enterText(find.byType(field), 'Grace');
  await tester.pump();
  await tester.pump();
  expect(find.text('Hello, Grace!'), findsOneWidget);
  await tester.tap(find.text('Wave'));
  await tester.pump();
  expect(find.text('1 waves'), findsOneWidget);
  expect(tester.takeException(), isNull);
}

void main() {
  testWidgets('the app of the guide', (WidgetTester tester) async {
    await tester.runAsync(app.main);
    await tester.pump();
    await check(tester, mui.TextField);
  });

  testWidgets('under Flutter\'s MaterialApp with the localizations', (
    WidgetTester tester,
  ) async {
    final processor = await tester.runAsync(() async => app.createProcessor(
      await rootBundle.loadString('assets/templates/greetings.craft'),
    ));
    processor!.processMessages((await tester.runAsync(app.messagesFromAgent))!);
    await tester.pumpWidget(appWithFlutterMaterial(
      mui.Scaffold(
        body: A2uiSurface(surface: processor.model.getSurface('greeting')!),
      ),
    ));
    await check(tester, mui.TextField);
  });
}
''';

void main() {
  final String? root = _git(<String>['rev-parse', '--show-toplevel']);
  final String? commit = _git(<String>['rev-parse', 'HEAD']);

  test(
    'the app of the guide resolves, analyzes and runs',
    () async {
      final Directory dir = Directory.systemTemp.createTempSync('gs_app');
      addTearDown(() => dir.deleteSync(recursive: true));
      String code(String tag) => <String>[
        for (final Snippet s in snippetsOf(_doc))
          if (s.language == 'dart' && s.tags.contains(tag)) s.code,
      ].join('\n\n');
      final Map<String, String> files = <String, String>{
        'pubspec.yaml': _pubspec(root!, commit!),
        'assets/templates/greetings.craft': snippetWith(
          _doc,
          'craft',
          'export widget Greeting',
        ).code,
        'assets/agent/greeting.json': snippetWith(
          _doc,
          'json',
          'createSurface',
        ).code,
        'lib/main.dart': '${code('main.dart')}\n',
        'lib/mixed.dart': '${code('mixed.dart')}\n',
        'test/app_test.dart': _appTest,
      };
      files.forEach((String path, String content) {
        File('${dir.path}/$path')
          ..createSync(recursive: true)
          ..writeAsStringSync(content);
      });
      loadYaml(files['pubspec.yaml']!);
      // Offline first, from the pub cache; online when something is missing.
      if (!await _run(dir.path, _flutter, <String>[
        'pub',
        'get',
        '--offline',
      ], failOnError: false)) {
        await _run(dir.path, _flutter, <String>['pub', 'get']);
      }
      await _run(dir.path, _flutter, <String>[
        'analyze',
        '--no-fatal-infos',
        'lib',
      ]);
      await _run(
        dir.path,
        _flutter.replaceFirst(RegExp(r'flutter$'), 'dart'),
        <String>[
          'format',
          '--language-version=3.10',
          '--output=none',
          '--set-exit-if-changed',
          'lib',
        ],
      );
      await _run(dir.path, _flutter, <String>['test', '--timeout=60s']);
    },
    skip: root == null || commit == null ? 'not a git checkout' : false,
    timeout: const Timeout(Duration(minutes: 8)),
  );
}
